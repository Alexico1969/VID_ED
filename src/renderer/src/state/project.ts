import { create } from 'zustand';
import type { LoadedProject } from '@shared/ipc';
import type { MediaInfo } from '@shared/media';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  projectName,
  type ProjectFile,
  type SavedMedia,
} from '@shared/project';
import { emptyTimeline, type Timeline } from '@shared/timeline';
import { errorMessage, fileName } from '../lib/format';
import { useMediaStore, type MediaItem } from './media';
import { usePlaybackStore } from './playback';
import { useTimelineStore } from './timeline';

/** Delay after the last change before an autosave is written. */
export const AUTOSAVE_DELAY_MS = 3000;
/** Longest a change waits for an autosave while edits keep coming. */
export const AUTOSAVE_MAX_WAIT_MS = 15_000;
/** Duration differences above this mean the file on disk is not the one that was edited. */
const DURATION_TOLERANCE_US = 50_000;

// --- Pure helpers (tested) ------------------------------------------------------

/** What the project stores for each bin item. Items still loading or unreadable are left out. */
export function savedMedia(items: readonly MediaItem[]): SavedMedia[] {
  const out: SavedMedia[] = [];
  for (const it of items) {
    const marks = {
      ...(it.markIn !== undefined ? { markIn: it.markIn } : {}),
      ...(it.markOut !== undefined ? { markOut: it.markOut } : {}),
    };
    if (it.status === 'ready' && it.info) {
      const { id, path, name, kind, durationUs, sizeBytes } = it.info;
      out.push({ id, path, name, kind, durationUs, sizeBytes, ...marks });
    } else if (it.status === 'missing' && it.saved) {
      const { relativePath: _r, markIn: _i, markOut: _o, ...rest } = it.saved;
      void _r;
      void _i;
      void _o;
      out.push({ ...rest, ...marks });
    }
  }
  return out;
}

export function buildProject(
  timeline: Timeline,
  items: readonly MediaItem[],
  playheadUs: number,
): ProjectFile {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    timeline,
    media: savedMedia(items),
    ui: { playheadUs },
  };
}

/** Everything that counts as an unsaved change (not the playhead, selection or save time). */
export function contentKey(timeline: Timeline, items: readonly MediaItem[]): string {
  return JSON.stringify({ timeline, media: savedMedia(items) });
}

export interface LoadMatch {
  /** Saved media id → id of the file as probed now. */
  idMap: Map<string, string>;
  /** Saved media that couldn't be found or read. */
  missing: SavedMedia[];
  /** Human-readable warnings (files that changed since saving). */
  notices: string[];
}

/** Matches saved media to what was found and probed now. */
export function matchLoaded(
  saved: readonly SavedMedia[],
  resolved: LoadedProject['resolved'],
  probed: ReadonlyMap<string, MediaInfo | undefined>,
): LoadMatch {
  const where = new Map(resolved.map((r) => [r.id, r.path]));
  const idMap = new Map<string, string>();
  const missing: SavedMedia[] = [];
  const notices: string[] = [];
  for (const m of saved) {
    const path = where.get(m.id) ?? null;
    const info = path ? probed.get(path) : undefined;
    if (!path || !info) {
      missing.push(m);
      continue;
    }
    if (info.kind !== m.kind) {
      notices.push(`${m.name} is now ${info.kind}, not ${m.kind}; relink it to the right file.`);
      missing.push(m);
      continue;
    }
    if (
      m.durationUs !== null &&
      info.durationUs !== null &&
      Math.abs(info.durationUs - m.durationUs) > DURATION_TOLERANCE_US
    ) {
      notices.push(`${m.name} has changed since the project was saved (different length).`);
    }
    if (path !== m.path) notices.push(`Found ${m.name} in its new location next to the project.`);
    idMap.set(m.id, info.id);
  }
  return { idMap, missing, notices };
}

// --- Store ---------------------------------------------------------------------------

interface ProjectState {
  /** Where the project is saved; null until the first save. */
  path: string | null;
  name: string;
  dirty: boolean;
  /** Loading or saving: project actions are disabled. */
  busy: boolean;
  /** Messages for the notice bar (missing media, load errors…). */
  notices: string[];
  /** Autosave from a session that didn't end cleanly, awaiting the user's decision. */
  recovery: (Awaited<ReturnType<typeof window.api.checkRecovery>> & object) | null;

  newProject(): Promise<void>;
  open(path?: string): Promise<void>;
  save(): Promise<boolean>;
  saveAs(): Promise<boolean>;
  checkRecovery(): Promise<void>;
  recover(): Promise<void>;
  discardRecovery(): Promise<void>;
  /** Finds a missing file (asking the user), then relinks others found in the same folder. */
  relink(itemPath: string, pickedPath?: string): Promise<void>;
  dismissNotice(index: number): void;
  addNotice(message: string): void;
}

let savedKey = '';

const currentKey = () =>
  contentKey(useTimelineStore.getState().timeline, useMediaStore.getState().items);

const snapshot = () =>
  buildProject(
    useTimelineStore.getState().timeline,
    useMediaStore.getState().items,
    useTimelineStore.getState().playheadUs,
  );

export const useProjectStore = create<ProjectState>()((set, get) => {
  /** Unsaved changes? Asks to save; returns false if the user cancelled. */
  async function confirmLeave(): Promise<boolean> {
    if (!get().dirty) return true;
    const choice = await window.api.confirmDiscard(get().name);
    if (choice === 'cancel') return false;
    if (choice === 'save') return get().save();
    return true;
  }

  async function apply(loaded: LoadedProject, path: string | null, dirty: boolean) {
    const { project, resolved } = loaded;
    usePlaybackStore.getState().pause();
    const media = useMediaStore.getState();
    media.reset();
    useTimelineStore.getState().load(emptyTimeline());

    const found = [...new Set(resolved.map((r) => r.path).filter((p): p is string => !!p))];
    await media.importPaths(found);
    const items = useMediaStore.getState().items;
    const probed = new Map(
      found.map((p) => [p, items.find((i) => i.path === p && i.status === 'ready')?.info]),
    );
    const match = matchLoaded(project.media, resolved, probed);

    // Unreadable files become missing placeholders that can be relinked.
    for (const m of match.missing) {
      const r = resolved.find((x) => x.id === m.id)?.path;
      if (r) useMediaStore.setState((s) => ({ items: s.items.filter((i) => i.path !== r) }));
      useMediaStore.getState().addMissing(m);
    }
    for (const m of project.media) {
      const r = resolved.find((x) => x.id === m.id)?.path;
      if (r && match.idMap.has(m.id)) {
        useMediaStore.getState().setMarks(r, { markIn: m.markIn, markOut: m.markOut });
      }
    }

    const timeline: Timeline = {
      ...project.timeline,
      clips: project.timeline.clips.map((c) => ({
        ...c,
        mediaId: match.idMap.get(c.mediaId) ?? c.mediaId,
      })),
    };
    useTimelineStore.getState().load(timeline, project.ui.playheadUs);

    const notices = [...match.notices];
    if (match.missing.length > 0) {
      const n = match.missing.length;
      notices.unshift(
        `${n} media file${n > 1 ? 's are' : ' is'} missing. Use Relink… in the media bin to find ${n > 1 ? 'them' : 'it'}.`,
      );
    }
    savedKey = dirty ? '' : currentKey();
    set({ path, name: projectName(path), dirty, notices });
  }

  async function write(path: string): Promise<boolean> {
    set({ busy: true });
    try {
      await window.api.writeProject(path, snapshot());
      savedKey = currentKey();
      set({ path, name: projectName(path), dirty: false });
      return true;
    } catch (err) {
      get().addNotice(`Could not save the project: ${errorMessage(err)}`);
      return false;
    } finally {
      set({ busy: false });
    }
  }

  return {
    path: null,
    name: projectName(null),
    dirty: false,
    busy: false,
    notices: [],
    recovery: null,

    async newProject() {
      if (get().busy || !(await confirmLeave())) return;
      usePlaybackStore.getState().pause();
      useMediaStore.getState().reset();
      useTimelineStore.getState().load(emptyTimeline());
      await window.api.discardRecovery();
      savedKey = currentKey();
      set({ path: null, name: projectName(null), dirty: false, notices: [] });
    },

    async open(path) {
      if (get().busy || !(await confirmLeave())) return;
      const target = path ?? (await window.api.openProjectDialog());
      if (!target) return;
      set({ busy: true });
      try {
        await apply(await window.api.readProject(target), target, false);
        await window.api.discardRecovery();
      } catch (err) {
        // A recent project that's gone shouldn't stay on the list.
        const recent = await window.api.recentProjects().catch(() => []);
        if (recent.some((r) => r.path === target && !r.exists)) {
          await window.api.forgetRecent(target);
          get().addNotice(`“${projectName(target)}” was not found, so it was removed from Recent.`);
          return;
        }
        get().addNotice(errorMessage(err));
      } finally {
        set({ busy: false });
      }
    },

    async save() {
      const { path } = get();
      return path ? write(path) : get().saveAs();
    },

    async saveAs() {
      const path = await window.api.saveProjectDialog(get().name);
      return path ? write(path) : false;
    },

    async checkRecovery() {
      const recovery = await window.api.checkRecovery();
      set({ recovery });
    },

    async recover() {
      const r = get().recovery;
      if (!r) return;
      set({ busy: true, recovery: null });
      try {
        // Still unsaved after recovering: the user decides whether to keep it.
        await apply({ project: r.project, resolved: r.resolved }, r.projectPath, true);
      } catch (err) {
        get().addNotice(`Could not recover: ${errorMessage(err)}`);
      } finally {
        set({ busy: false });
      }
    },

    async discardRecovery() {
      set({ recovery: null });
      await window.api.discardRecovery();
    },

    async relink(itemPath, pickedPath) {
      const item = useMediaStore.getState().items.find((i) => i.path === itemPath);
      if (!item?.saved) return;
      const picked = pickedPath ?? (await window.api.pickMediaFile(`Locate ${item.name}`));
      if (!picked) return;

      const relinkOne = async (missing: MediaItem, to: string) => {
        const info = await useMediaStore.getState().relinkItem(missing.path, to);
        if (missing.saved && info.kind !== missing.saved.kind) {
          throw new Error(
            `${fileName(to)} is ${info.kind}, but ${missing.name} was ${missing.saved.kind}`,
          );
        }
        useTimelineStore.getState().remapMedia(new Map([[missing.saved!.id, info.id]]));
      };

      try {
        await relinkOne(item, picked);
      } catch (err) {
        get().addNotice(`Could not relink ${item.name}: ${errorMessage(err)}`);
        return;
      }

      // Look for the other missing files in the same folder.
      const others = useMediaStore.getState().items.filter((i) => i.status === 'missing');
      let relinked = 1;
      if (others.length > 0) {
        const found = await window.api.findSiblings(
          picked,
          others.map((o) => o.name),
        );
        for (const o of others) {
          const to = found[o.name];
          if (!to) continue;
          try {
            await relinkOne(o, to);
            relinked++;
          } catch {
            /* leave it missing */
          }
        }
      }
      const left = useMediaStore.getState().items.filter((i) => i.status === 'missing').length;
      set({
        notices: [
          `Relinked ${relinked} file${relinked > 1 ? 's' : ''}.${left ? ` ${left} still missing.` : ''}`,
          ...get().notices.filter((n) => !n.includes('missing')),
        ],
      });
    },

    dismissNotice: (index) => set((s) => ({ notices: s.notices.filter((_, i) => i !== index) })),
    addNotice: (message) => set((s) => ({ notices: [message, ...s.notices].slice(0, 5) })),
  };
});

/**
 * Keeps `dirty`, the window title and main's close prompt in sync with the stores, and writes
 * autosaves a few seconds after changes. Call once; returns a stop function.
 */
export function startProjectTracking(): () => void {
  savedKey = currentKey();
  let lastAutosaved = savedKey;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** When the oldest change not yet autosaved happened. */
  let pendingSince = 0;

  const publish = () => {
    const { dirty, name } = useProjectStore.getState();
    document.title = `${dirty ? '• ' : ''}${name} — VideoEd`;
    window.api.setProjectState({ dirty, name });
  };

  const onChange = () => {
    if (useProjectStore.getState().busy) return;
    const key = currentKey();
    const dirty = key !== savedKey;
    if (dirty !== useProjectStore.getState().dirty) useProjectStore.setState({ dirty });
    if (dirty && key !== lastAutosaved) {
      if (timer) {
        // Steady editing would push the save back forever: past the cap, let it fire.
        if (Date.now() - pendingSince >= AUTOSAVE_MAX_WAIT_MS - AUTOSAVE_DELAY_MS) return;
        clearTimeout(timer);
      } else {
        pendingSince = Date.now();
      }
      timer = setTimeout(() => {
        timer = null;
        const k = currentKey();
        if (k === savedKey || useProjectStore.getState().busy) return;
        lastAutosaved = k;
        void window.api.autosave(snapshot(), useProjectStore.getState().path).catch(() => {});
      }, AUTOSAVE_DELAY_MS);
    }
  };

  const unsubs = [
    useTimelineStore.subscribe((s, p) => s.timeline !== p.timeline && onChange()),
    useMediaStore.subscribe((s, p) => s.items !== p.items && onChange()),
    useProjectStore.subscribe((s, p) => {
      if (s.dirty !== p.dirty || s.name !== p.name) publish();
      if (p.busy && !s.busy) onChange();
    }),
    window.api.onSaveAndClose(() => {
      void useProjectStore
        .getState()
        .save()
        .then((ok) => ok && window.api.closeWindowNow());
    }),
  ];
  publish();
  return () => {
    if (timer) clearTimeout(timer);
    unsubs.forEach((u) => u());
  };
}
