import type { MediaKind, Rational } from './media';

/** All times are integer microseconds. */
export type Us = number;

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  /** "V1", "A2", ... */
  name: string;
}

export interface Clip {
  id: string;
  trackId: string;
  mediaId: string;
  /** Copied from the media so the timeline is self-contained. */
  name: string;
  kind: MediaKind;
  /** Position on the timeline. */
  start: Us;
  /** Offset into the source where the clip begins. */
  in: Us;
  duration: Us;
  /** Source length, limiting how far the clip can be extended; null for stills (unlimited). */
  sourceDuration: Us | null;
}

export interface Timeline {
  /** Sequence frame rate; clip positions sit on this frame grid. */
  fps: Rational;
  /** Sequence frame size; the first video clip sets it (and the frame rate). */
  width: number;
  height: number;
  /** Display order, top to bottom: highest video track first, then A1, A2, ... */
  tracks: Track[];
  clips: Clip[];
}

export const DEFAULT_FPS: Rational = { num: 30, den: 1 };
export const DEFAULT_SIZE = { width: 1920, height: 1080 } as const;

export function trackKindFor(kind: MediaKind): TrackKind {
  return kind === 'audio' ? 'audio' : 'video';
}

export function emptyTimeline(): Timeline {
  return {
    fps: DEFAULT_FPS,
    ...DEFAULT_SIZE,
    tracks: [
      { id: 'v2', kind: 'video', name: 'V2' },
      { id: 'v1', kind: 'video', name: 'V1' },
      { id: 'a1', kind: 'audio', name: 'A1' },
      { id: 'a2', kind: 'audio', name: 'A2' },
    ],
    clips: [],
  };
}
