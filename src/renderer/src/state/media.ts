import { create } from 'zustand';
import type { MediaInfo, Waveform } from '@shared/media';
import { errorMessage, fileName } from '../lib/format';

export interface MediaItem {
  /** Absolute path; also the item's key in the bin. */
  path: string;
  name: string;
  status: 'probing' | 'ready' | 'error';
  error?: string;
  info?: MediaInfo;
  /** undefined = still loading, null = none (audio-only or failed). */
  thumbnail?: string | null;
  waveform?: Waveform | null;
  /** Source in/out marks (microseconds), set in the viewer with I and O. */
  markIn?: number;
  markOut?: number;
}

interface MediaState {
  items: MediaItem[];
  selectedPath: string | null;
  /** Adds new paths to the bin (skipping ones already there) and loads their info and previews. */
  importPaths(paths: string[]): Promise<void>;
  select(path: string | null): void;
  remove(path: string): void;
  /** Sets or clears (undefined) marks. An in after the out (or vice versa) drops the other mark. */
  setMarks(path: string, marks: { markIn?: number; markOut?: number }): void;
}

export const useMediaStore = create<MediaState>()((set, get) => {
  const patch = (path: string, changes: Partial<MediaItem>) =>
    set((s) => ({ items: s.items.map((it) => (it.path === path ? { ...it, ...changes } : it)) }));

  async function load(path: string): Promise<void> {
    let info: MediaInfo;
    try {
      info = await window.api.probeMedia(path);
    } catch (err) {
      patch(path, { status: 'error', error: errorMessage(err) });
      return;
    }
    patch(path, { status: 'ready', info });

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
  }

  return {
    items: [],
    selectedPath: null,

    async importPaths(paths) {
      const known = new Set(get().items.map((i) => i.path));
      const fresh = [...new Set(paths)].filter((p) => p && !known.has(p));
      if (fresh.length === 0) return;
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

    remove: (path) =>
      set((s) => ({
        items: s.items.filter((i) => i.path !== path),
        selectedPath: s.selectedPath === path ? null : s.selectedPath,
      })),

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
  };
});
