import type { Clip, Timeline, Us } from '@shared/timeline';
import { clipEnd } from '../timeline/ops';

/** How far ahead clips get a media element and are pre-seeked to their in point. */
export const PREROLL_US = 1_500_000;
/** Upcoming clips start playing (muted, unseen) this early so cuts don't stall on play(). */
export const EARLY_START_US = 200_000;

export interface FramePlan {
  /** Clips under the playhead. */
  active: Clip[];
  /** Clips starting within the preroll window, to preload. */
  upcoming: Clip[];
  /** Active video/still clips in compositing order: bottom track first, top track last. */
  layers: Clip[];
}

export function planAt(tl: Timeline, t: Us, preroll = PREROLL_US): FramePlan {
  const active = tl.clips.filter((c) => c.start <= t && t < clipEnd(c));
  const upcoming = tl.clips.filter((c) => c.start > t && c.start <= t + preroll);
  // Tracks are listed top-first; draw bottom-first so higher tracks cover lower ones.
  const videoTracks = tl.tracks
    .filter((tr) => tr.kind === 'video')
    .map((tr) => tr.id)
    .reverse();
  const layers = videoTracks.flatMap((id) => active.filter((c) => c.trackId === id));
  return { active, upcoming, layers };
}

/** Source time (seconds) a clip should show at timeline time `t`. */
export function sourceSeconds(clip: Clip, t: Us): number {
  return (clip.in + (t - clip.start)) / 1e6;
}

/**
 * For an upcoming clip during playback: the source time to start it at now so that it reaches
 * its in point exactly at the cut, or null if it's too far off (or starts too near the source's
 * head to run early).
 */
export function earlyStartSeconds(clip: Clip, t: Us): number | null {
  const lead = clip.start - t;
  if (lead <= 0 || lead > EARLY_START_US || clip.in < lead) return null;
  return (clip.in - lead) / 1e6;
}

/**
 * Where an upcoming clip's element should wait: exactly where an early start will begin
 * (EARLY_START_US before its in point), or the in point itself if the source has no room.
 */
export function parkSeconds(clip: Clip): number {
  return (clip.in >= EARLY_START_US ? clip.in - EARLY_START_US : clip.in) / 1e6;
}

/** Drift beyond this while playing triggers a hard seek. */
export const HARD_RESYNC_SEC = 0.25;
/** Smoothed drift beyond this is corrected by nudging the playback rate. */
export const SOFT_RESYNC_SEC = 0.03;
/** Largest rate nudge (±6%) — inaudible for speech and music. */
export const MAX_RATE_NUDGE = 0.06;
/**
 * Rates change in steps this coarse: every playbackRate change makes the audio renderer
 * resync, so changing it each frame by tiny amounts makes the element fall further behind.
 */
export const RATE_STEP = 0.02;
/** Paused frames are re-seeked when off by more than this. */
export const PAUSED_TOLERANCE_SEC = 0.01;
/** Weight of each new reading in the smoothed drift (currentTime moves in frame-sized steps). */
export const DRIFT_SMOOTHING = 0.15;

export interface SyncDecision {
  seekTo: number | null;
  rate: number;
}

/**
 * Keeps a media element locked to the timeline clock: seek on big drift, gently speed up or
 * slow down on (smoothed) small drift, leave it alone when close.
 *
 * `smoothedDrift` (seconds, element minus expected) defaults to the raw reading.
 */
export function syncDecision(
  elementSec: number,
  expectedSec: number,
  playing: boolean,
  smoothedDrift?: number,
): SyncDecision {
  const drift = elementSec - expectedSec;
  if (!playing) {
    return { seekTo: Math.abs(drift) > PAUSED_TOLERANCE_SEC ? expectedSec : null, rate: 1 };
  }
  if (Math.abs(drift) > HARD_RESYNC_SEC) return { seekTo: expectedSec, rate: 1 };
  const smooth = smoothedDrift ?? drift;
  if (Math.abs(smooth) > SOFT_RESYNC_SEC) {
    const raw = Math.max(-MAX_RATE_NUDGE, Math.min(MAX_RATE_NUDGE, smooth * 1.5));
    const nudge = Math.round(raw / RATE_STEP) * RATE_STEP;
    return { seekTo: null, rate: Number((1 - nudge).toFixed(2)) };
  }
  return { seekTo: null, rate: 1 };
}

/** Exponential moving average of drift readings. */
export function smoothDrift(previous: number | null, reading: number): number {
  return previous === null ? reading : previous + (reading - previous) * DRIFT_SMOOTHING;
}

/** Fits a source of `sw`×`sh` inside `dw`×`dh`, centred (letter/pillarboxed). */
export function containRect(sw: number, sh: number, dw: number, dh: number) {
  if (sw <= 0 || sh <= 0) return { x: 0, y: 0, w: dw, h: dh };
  const scale = Math.min(dw / sw, dh / sh);
  const w = sw * scale;
  const h = sh * scale;
  return { x: (dw - w) / 2, y: (dh - h) / 2, w, h };
}
