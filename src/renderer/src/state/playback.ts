import { create } from 'zustand';
import { useUiStore } from './ui';

/** Requested timeline playback state; the program monitor's engine follows it. */
interface PlaybackState {
  playing: boolean;
  play(): void;
  pause(): void;
  toggle(): void;
}

export const usePlaybackStore = create<PlaybackState>()((set, get) => ({
  playing: false,
  play() {
    // Playing the timeline always shows it in the viewer.
    useUiStore.getState().setViewerMode('timeline');
    set({ playing: true });
  },
  pause: () => set({ playing: false }),
  toggle() {
    if (get().playing) get().pause();
    else get().play();
  },
}));
