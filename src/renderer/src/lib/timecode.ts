import type { Rational } from '@shared/media';

/** Tolerance for float error when converting seconds to frame numbers. */
const EPSILON = 1e-6;

export const fpsValue = (fps: Rational) => fps.num / fps.den;

/** Index of the frame shown at `sec`. */
export function frameAt(sec: number, fps: Rational): number {
  return Math.max(0, Math.floor(sec * fpsValue(fps) + EPSILON));
}

/**
 * Seek target that displays frame `n`: the middle of the frame, so float rounding
 * in the decoder can't land on the neighbouring frame.
 */
export function frameTime(n: number, fps: Rational): number {
  return (n + 0.5) / fpsValue(fps);
}

/** Number of whole frames in a clip of `durationSec`. */
export function frameCount(durationSec: number, fps: Rational): number {
  return Math.max(0, Math.round(durationSec * fpsValue(fps)));
}

export function lastFrameIndex(durationSec: number, fps: Rational): number {
  return Math.max(0, frameCount(durationSec, fps) - 1);
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Non-drop-frame timecode HH:MM:SS:FF, counted at the nominal (rounded) rate,
 * so 29.97 fps material counts frames 00–29 like an NLE's NDF display.
 */
export function formatTimecode(frame: number, fps: Rational): string {
  const nominal = Math.max(1, Math.round(fpsValue(fps)));
  const ff = frame % nominal;
  const totalSec = Math.floor(frame / nominal);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(ff)}`;
}

export type ShuttleKey = 'j' | 'k' | 'l';
export const SHUTTLE_MAX = 8;

/**
 * J/K/L shuttle: L plays forward and doubles speed on repeat (1, 2, 4, 8),
 * J does the same in reverse, K stops. Pressing the opposite direction starts at 1×.
 */
export function nextShuttleRate(current: number, key: ShuttleKey): number {
  if (key === 'k') return 0;
  if (key === 'l') return current <= 0 ? 1 : Math.min(current * 2, SHUTTLE_MAX);
  return current >= 0 ? -1 : Math.max(current * 2, -SHUTTLE_MAX);
}
