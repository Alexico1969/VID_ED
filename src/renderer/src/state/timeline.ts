import { create } from 'zustand';
import type { MediaInfo } from '@shared/media';
import {
  emptyTimeline,
  type Timeline,
  type TitleStyle,
  type TrackKind,
  type Us,
} from '@shared/timeline';
import {
  addMarker,
  addMedia,
  removeMarker,
  rippleDelete,
  updateMarker,
  addTitle,
  setSpeed,
  updateClip,
  type ClipPatch,
  addTrack,
  appendMedia,
  deleteClips,
  quantize,
  randomId,
  splitAt,
  type IdFactory,
  type MediaSource,
  type SourceRange,
} from '../timeline/ops';

export const HISTORY_LIMIT = 200;

export type EditMode = 'select' | 'ripple' | 'roll';

export function mediaSource(info: MediaInfo): MediaSource {
  return {
    mediaId: info.id,
    name: info.name,
    kind: info.kind,
    durationUs: info.kind === 'image' ? null : info.durationUs,
    fps: info.video?.fps ?? null,
    size: info.video ? { width: info.video.displayWidth, height: info.video.displayHeight } : null,
  };
}

interface TimelineState {
  timeline: Timeline;
  /** Undo stack (oldest first) and redo stack (next redo last). */
  past: Timeline[];
  future: Timeline[];
  selection: string[];
  playheadUs: Us;
  snapping: boolean;
  /** What dragging a clip edge does: plain trim, ripple trim, or roll the cut. */
  editMode: EditMode;
  setEditMode(mode: EditMode): void;
  /** Deletes the selection and closes the gaps on their tracks. */
  rippleDeleteSelection(): void;
  /** Adds a marker at the playhead (no-op if one is there). */
  addMarker(): void;
  updateMarker(id: string, patch: { label?: string; t?: Us }, coalesce?: string): void;
  removeMarker(id: string): void;

  /** Replaces the timeline as one undoable step (no-op if unchanged). */
  commit(next: Timeline, opts?: { coalesce?: string }): void;
  /** Inspector edit; slider drags (same `coalesce` key within a second) become one undo step. */
  updateClip(id: string, patch: ClipPatch, coalesce?: string): void;
  setSpeed(id: string, speed: number): void;
  /** Adds a title (at the playhead unless `start` is given) and selects it. */
  addTitle(opts?: {
    start?: Us;
    trackId?: string;
    style?: Partial<TitleStyle>;
    name?: string;
  }): void;
  undo(): void;
  redo(): void;

  select(ids: string[], mode?: 'replace' | 'toggle'): void;
  setPlayhead(us: Us): void;
  toggleSnapping(): void;

  appendMedia(info: MediaInfo, range?: SourceRange): void;
  dropMedia(info: MediaInfo, trackId: string, start: Us, range?: SourceRange): void;
  splitAtPlayhead(): void;
  deleteSelection(): void;
  addTrack(kind: TrackKind): void;
  selectAll(): void;

  /** Replaces everything (new/opened project): no undo history, nothing selected. */
  load(timeline: Timeline, playheadUs?: Us): void;
  /**
   * Points clips at different media ids (after relinking or re-probing), across the undo
   * history too, so undo can't bring back ids that no longer resolve. Not itself undoable.
   */
  remapMedia(map: ReadonlyMap<string, string>): void;
}

/** Rewrites clip media ids; returns the same object when nothing changes. */
export function remapTimeline(tl: Timeline, map: ReadonlyMap<string, string>): Timeline {
  let changed = false;
  const clips = tl.clips.map((c) => {
    const to = map.get(c.mediaId);
    if (!to || to === c.mediaId) return c;
    changed = true;
    return { ...c, mediaId: to };
  });
  return changed ? { ...tl, clips } : tl;
}

export function createTimelineStore(newId: IdFactory = randomId) {
  /** The last coalescing edit, so a slider drag becomes one undo step. */
  let lastCoalesce: { key: string; at: number } | null = null;
  return create<TimelineState>()((set, get) => {
    /** Commits and selects `selection` (pruned to clips that still exist). */
    const apply = (next: Timeline, selection?: string[]) => {
      get().commit(next);
      const ids = new Set(get().timeline.clips.map((c) => c.id));
      set((s) => ({ selection: (selection ?? s.selection).filter((id) => ids.has(id)) }));
    };

    return {
      timeline: emptyTimeline(),
      past: [],
      future: [],
      selection: [],
      playheadUs: 0,
      snapping: true,

      load(timeline, playheadUs = 0) {
        set({ timeline, past: [], future: [], selection: [], playheadUs: Math.max(0, playheadUs) });
      },

      remapMedia(map) {
        if (map.size === 0) return;
        const { timeline, past, future } = get();
        set({
          timeline: remapTimeline(timeline, map),
          past: past.map((t) => remapTimeline(t, map)),
          future: future.map((t) => remapTimeline(t, map)),
        });
      },

      commit(next, opts) {
        const { timeline, past } = get();
        if (next === timeline) return;
        const now = Date.now();
        if (opts?.coalesce && lastCoalesce?.key === opts.coalesce && now - lastCoalesce.at < 1000) {
          // Same continuous edit: replace the current state, keep the undo point from its start.
          lastCoalesce.at = now;
          set({ timeline: next, future: [] });
          return;
        }
        lastCoalesce = opts?.coalesce ? { key: opts.coalesce, at: now } : null;
        set({ timeline: next, past: [...past, timeline].slice(-HISTORY_LIMIT), future: [] });
      },

      updateClip(id, patch, coalesce) {
        get().commit(updateClip(get().timeline, id, patch), coalesce ? { coalesce } : undefined);
      },

      setSpeed(id, speed) {
        get().commit(setSpeed(get().timeline, id, speed), { coalesce: `${id}:speed` });
      },

      addTitle(opts = {}) {
        const { start = get().playheadUs, ...rest } = opts;
        const { timeline, clipId } = addTitle(get().timeline, start, newId, rest);
        if (clipId) apply(timeline, [clipId]);
      },

      undo() {
        lastCoalesce = null;
        const { past, future, timeline } = get();
        const prev = past.at(-1);
        if (!prev) return;
        set({ timeline: prev, past: past.slice(0, -1), future: [...future, timeline] });
        pruneSelection();
      },

      redo() {
        lastCoalesce = null;
        const { past, future, timeline } = get();
        const next = future.at(-1);
        if (!next) return;
        set({ timeline: next, future: future.slice(0, -1), past: [...past, timeline] });
        pruneSelection();
      },

      select(ids, mode = 'replace') {
        if (mode === 'replace') return set({ selection: [...new Set(ids)] });
        const current = new Set(get().selection);
        for (const id of ids) {
          if (current.has(id)) current.delete(id);
          else current.add(id);
        }
        set({ selection: [...current] });
      },

      setPlayhead(us) {
        set({ playheadUs: Math.max(0, quantize(us, get().timeline.fps)) });
      },

      toggleSnapping: () => set((s) => ({ snapping: !s.snapping })),

      editMode: 'select',
      setEditMode: (editMode) => set({ editMode }),

      rippleDeleteSelection() {
        const { timeline, selection } = get();
        apply(rippleDelete(timeline, selection), []);
      },

      addMarker() {
        const { timeline } = addMarker(get().timeline, get().playheadUs, newId);
        get().commit(timeline);
      },

      updateMarker(id, patch, coalesce) {
        get().commit(updateMarker(get().timeline, id, patch), coalesce ? { coalesce } : undefined);
      },

      removeMarker(id) {
        get().commit(removeMarker(get().timeline, id));
      },

      appendMedia(info, range) {
        const result = appendMedia(get().timeline, mediaSource(info), range, newId);
        if (result) apply(result.timeline, [result.clipId]);
      },

      dropMedia(info, trackId, start, range) {
        const result = addMedia(get().timeline, mediaSource(info), trackId, start, range, newId);
        apply(result.timeline, [result.clipId]);
      },

      splitAtPlayhead() {
        const { timeline, playheadUs, selection } = get();
        const { timeline: next } = splitAt(timeline, playheadUs, selection, newId);
        apply(next);
      },

      deleteSelection() {
        const { timeline, selection } = get();
        apply(deleteClips(timeline, selection), []);
      },

      addTrack(kind) {
        apply(addTrack(get().timeline, kind, newId));
      },

      selectAll: () => set({ selection: get().timeline.clips.map((c) => c.id) }),
    };

    function pruneSelection() {
      const ids = new Set(get().timeline.clips.map((c) => c.id));
      set((s) => ({ selection: s.selection.filter((id) => ids.has(id)) }));
    }
  });
}

export const useTimelineStore = createTimelineStore();
