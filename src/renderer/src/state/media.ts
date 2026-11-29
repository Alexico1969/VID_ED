import { create } from 'zustand';
import { hasAudio } from '@shared/effects';
import type { MediaInfo, Waveform } from '@shared/media';
import { mediaUrl } from '@shared/mediaUrl';
import type { SavedMedia } from '@shared/project';
import { errorMessage, fileName } from '../lib/format';
import type { EffectContext } from '../lib/library';
import { useTimelineStore } from './timeline';

export interface ProxyState {
  status: 'generating' | 'ready' | 'error';
  /** 0–1 while generating. */
  progress: number;
  error?: string;
}

export interface MediaItem {
  /** Absolute path; also the item's key in the bin. */
  path: string;
  name: string;
  /** 'missing': a project referenced this file but it couldn't be found (see `saved`). */
  status: 'probing' | 'ready' | 'error' | 'missing';
  error?: string;
  info?: MediaInfo;
  /** What the project remembered about a missing file (its old id, kind, duration). */
  saved?: SavedMedia;
  /** undefined = still loading, null = none (audio-only or failed). */
  thumbnail?: string | null;
  waveform?: Waveform | null;
  /** Source in/out marks (microseconds), set in the viewer with I and O. */
  markIn?: number;
  markOut?: number;
  /** Preview proxy, when one was needed or requested. */
  proxy?: ProxyState;
}

interface MediaState {
  items: MediaItem[];
  selectedPath: string | null;
  /** Adds new paths to the bin (skipping ones already there) and loads their info and previews. */
  importPaths(paths: string[]): Promise<void>;
  select(path: string | null): void;
  /**
   * Removes an item from the bin. Refused (returns false) while timeline clips use it, since a
   * saved project couldn't resolve those clips any more.
   */
  remove(path: string): boolean;
  /** Empties the bin (new/opened project). */
  reset(): void;
  /** Adds a placeholder for project media that couldn't be found. */
  addMissing(saved: SavedMedia): void;
  /**
   * Points a bin item (usually a missing one) at a different file and loads it. Resolves with
   * the new media info, or rejects if the file can't be read.
   */
  relinkItem(oldPath: string, newPath: string): Promise<MediaInfo>;
  /** Sets or clears (undefined) marks. An in after the out (or vice versa) drops the other mark. */
  setMarks(path: string, marks: { markIn?: number; markOut?: number }): void;
  /**
   * Starts a proxy for an item (no-op if one exists or is being made). Called automatically for
   * media that can't be previewed directly, and by players when the original fails to decode.
   */
  requestProxy(path: string): Promise<void>;
}

/**
 * What the preview should load for an item: the proxy once it's ready, the original if it plays
 * directly, or null while a needed proxy is still being made (or failed).
 */
export function playbackUrl(item: MediaItem | undefined): string | null {
  const info = item?.info;
  if (!info) return null;
  if (item.proxy?.status === 'ready') return mediaUrl(info.id, { proxy: true });
  if (info.proxyReason || item.proxy) return null;
  return mediaUrl(info.id);
}

export const useMediaStore = create<MediaState>()((set, get) => {
  const patch = (path: string, changes: Partial<MediaItem>) =>
    set((s) => ({ items: s.items.map((it) => (it.path === path ? { ...it, ...changes } : it)) }));

  // Subscribe to main-process proxy progress the first time anything is imported.
  let unsubscribe: (() => void) | null = null;
  const listenForProgress = () => {
    unsubscribe ??= window.api.onProxyProgress(({ id, progress }) => {
      set((s) => ({
        items: s.items.map((it) =>
          it.info?.id === id && it.proxy?.status === 'generating' && progress < 1
            ? { ...it, proxy: { ...it.proxy, progress } }
            : it,
        ),
      }));
    });
  };

  /** Probes an item and loads its previews. Resolves with its info, or undefined on failure. */
  async function load(path: string): Promise<MediaInfo | undefined> {
    let info: MediaInfo;
    try {
      info = await window.api.probeMedia(path);
    } catch (err) {
      patch(path, { status: 'error', error: errorMessage(err) });
      return undefined;
    }
    patch(path, { status: 'ready', info });
    // Proxies take a while; don't hold up the import for them.
    if (info.proxyReason) void get().requestProxy(path);

    const thumb = info.video
      ? window.api.mediaThumbnail(info.id).catch((err: unknown) => {
          console.warn(`Thumbnail failed for ${path}:`, errorMessage(err));
          return null;
        })
      : Promise.resolve(null);
    const wave = info.audio
      ? window.api.mediaWaveform(info.id).catch((err: unknown) => {
          console.warn(`Waveform failed for ${path}:`, errorMessage(err));
          return null;
        })
      : Promise.resolve(null);

    await Promise.all([
      thumb.then((thumbnail) => patch(path, { thumbnail })),
      wave.then((waveform) => patch(path, { waveform })),
    ]);
    return info;
  }

  return {
    items: [],
    selectedPath: null,

    async importPaths(paths) {
      const known = new Set(get().items.map((i) => i.path));
      const fresh = [...new Set(paths)].filter((p) => p && !known.has(p));
      if (fresh.length === 0) return;
      listenForProgress();
      set((s) => ({
        items: [
          ...s.items,
          ...fresh.map((path): MediaItem => ({ path, name: fileName(path), status: 'probing' })),
        ],
        selectedPath: s.selectedPath ?? fresh[0]!,
      }));
      await Promise.all(fresh.map(load));
    },

    select: (path) => set({ selectedPath: path }),

    remove(path) {
      const item = get().items.find((i) => i.path === path);
      const id = item?.info?.id ?? item?.saved?.id;
      if (id && useTimelineStore.getState().timeline.clips.some((c) => c.mediaId === id)) {
        return false;
      }
      set((s) => ({
        items: s.items.filter((i) => i.path !== path),
        selectedPath: s.selectedPath === path ? null : s.selectedPath,
      }));
      return true;
    },

    reset: () => set({ items: [], selectedPath: null }),

    addMissing(saved) {
      set((s) => ({
        items: [
          ...s.items.filter((i) => i.path !== saved.path),
          {
            path: saved.path,
            name: saved.name,
            status: 'missing',
            saved,
            markIn: saved.markIn,
            markOut: saved.markOut,
          },
        ],
      }));
    },

    async relinkItem(oldPath, newPath) {
      const old = get().items.find((i) => i.path === oldPath);
      if (!old) throw new Error('That item is no longer in the media bin');
      if (oldPath !== newPath && get().items.some((i) => i.path === newPath)) {
        throw new Error(`${fileName(newPath)} is already in the media bin`);
      }
      listenForProgress();
      const fresh: MediaItem = {
        path: newPath,
        name: fileName(newPath),
        status: 'probing',
        markIn: old.markIn,
        markOut: old.markOut,
      };
      set((s) => ({
        items: s.items.map((i) => (i.path === oldPath ? fresh : i)),
        selectedPath: s.selectedPath === oldPath ? newPath : s.selectedPath,
      }));
      const info = await load(newPath);
      if (!info) {
        const error = get().items.find((i) => i.path === newPath)?.error;
        // Put the missing placeholder back so the user can try another file.
        set((s) => ({ items: s.items.map((i) => (i.path === newPath ? old : i)) }));
        throw new Error(error ?? `${fileName(newPath)} could not be read`);
      }
      return info;
    },

    setMarks: (path, marks) =>
      set((s) => ({
        items: s.items.map((it) => {
          if (it.path !== path) return it;
          let markIn = 'markIn' in marks ? marks.markIn : it.markIn;
          let markOut = 'markOut' in marks ? marks.markOut : it.markOut;
          if (markIn !== undefined && markOut !== undefined && markIn >= markOut) {
            if ('markIn' in marks) markOut = undefined;
            else markIn = undefined;
          }
          return { ...it, markIn, markOut };
        }),
      })),

    async requestProxy(path) {
      const item = get().items.find((i) => i.path === path);
      const info = item?.info;
      if (!info || info.kind === 'image') return;
      if (item.proxy && item.proxy.status !== 'error') return;
      listenForProgress();
      patch(path, { proxy: { status: 'generating', progress: 0 } });
      try {
        await window.api.ensureProxy(info.id);
        patch(path, { proxy: { status: 'ready', progress: 1 } });
      } catch (err) {
        patch(path, { proxy: { status: 'error', progress: 0, error: errorMessage(err) } });
      }
    },
  };
});

/** Looks up a bin item by media id (timeline clips refer to media by id). */
export function itemForMedia(items: readonly MediaItem[], mediaId: string): MediaItem | undefined {
  return items.find((i) => (i.info?.id ?? i.saved?.id) === mediaId);
}

/** What tool-rail effects need to know about clips' media. */
export function effectContext(items: readonly MediaItem[]): EffectContext {
  return { hasAudio: (c) => hasAudio(c, !!itemForMedia(items, c.mediaId)?.info?.audio) };
}
