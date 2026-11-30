import { create } from 'zustand';
import { stingerDef, type StingerTable } from '@shared/stinger';
import { errorMessage } from '../lib/format';

interface StingerState {
  /** Stingers ready to play, by id (empty until loaded, or if none shipped). */
  table: StingerTable;
  error: string | null;
  load(): Promise<void>;
}

/** The stinger files that ship with the app, probed once at startup. */
export const useStingerStore = create<StingerState>((set) => ({
  table: {},
  error: null,
  async load() {
    try {
      const paths = await window.api.stingers();
      const table: StingerTable = {};
      for (const [id, path] of Object.entries(paths)) {
        const def = stingerDef(id);
        const info = await window.api.probeMedia(path);
        if (def && info.durationUs) {
          table[id] = { mediaId: info.id, durationUs: info.durationUs, cutUs: def.cutUs };
        }
      }
      set({ table, error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },
}));

/** Whether a media id is one of the stingers (not in the media bin). */
export const isStingerMedia = (mediaId: string) =>
  Object.values(useStingerStore.getState().table).some((s) => s.mediaId === mediaId);
