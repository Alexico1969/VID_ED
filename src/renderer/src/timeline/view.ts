import type { Rational } from '@shared/media';
import type { Clip, Timeline, Track, Us } from '@shared/timeline';
import { clipEnd, frameDuration } from './ops';

export const RULER_HEIGHT = 26;
export const TRACK_HEIGHT = { video: 56, audio: 44 } as const;
/** Pointer distance from a clip edge that grabs the edge for trimming. */
export const EDGE_GRAB_PX = 6;
export const MIN_PX_PER_SEC = 1;
export const MAX_PX_PER_SEC = 4000;

export interface View {
  /** Timeline time at the left edge of the lanes. */
  scrollUs: Us;
  pxPerSec: number;
}

export const timeToX = (us: Us, v: View) => ((us - v.scrollUs) / 1e6) * v.pxPerSec;
export const xToTime = (x: number, v: View): Us => v.scrollUs + (x / v.pxPerSec) * 1e6;
export const pxToUs = (px: number, v: View) => (px / v.pxPerSec) * 1e6;

export interface Row {
  track: Track;
  y: number;
  height: number;
}

export function layoutRows(tracks: readonly Track[]): Row[] {
  let y = RULER_HEIGHT;
  return tracks.map((track) => {
    const row = { track, y, height: TRACK_HEIGHT[track.kind] };
    y += row.height;
    return row;
  });
}

export const contentHeight = (rows: readonly Row[]) =>
  rows.length ? rows.at(-1)!.y + rows.at(-1)!.height : RULER_HEIGHT;

export function rowAt(rows: readonly Row[], y: number): Row | undefined {
  return rows.find((r) => y >= r.y && y < r.y + r.height);
}

export type Hit =
  | { type: 'ruler'; time: Us }
  | { type: 'clip'; clip: Clip; edge: 'start' | 'end' | null; row: Row }
  | { type: 'empty'; time: Us; row: Row }
  | { type: 'none' };

export function hitTest(tl: Timeline, rows: readonly Row[], view: View, x: number, y: number): Hit {
  if (y < RULER_HEIGHT) return { type: 'ruler', time: Math.max(0, xToTime(x, view)) };
  const row = rowAt(rows, y);
  if (!row) return { type: 'none' };

  for (const clip of tl.clips) {
    if (clip.trackId !== row.track.id) continue;
    const x0 = timeToX(clip.start, view);
    const x1 = timeToX(clipEnd(clip), view);
    if (x < x0 - EDGE_GRAB_PX / 2 || x > x1 + EDGE_GRAB_PX / 2) continue;
    // Narrow clips get smaller edge zones so their body stays grabbable.
    const grab = Math.min(EDGE_GRAB_PX, (x1 - x0) / 3);
    const edge = Math.abs(x - x0) <= grab ? 'start' : Math.abs(x - x1) <= grab ? 'end' : null;
    if (edge || (x >= x0 && x <= x1)) return { type: 'clip', clip, edge, row };
  }
  return { type: 'empty', time: Math.max(0, xToTime(x, view)), row };
}

/**
 * Ruler spacing: the smallest "nice" step (in frames, then seconds) whose labels are
 * at least `minLabelPx` apart, plus a minor subdivision.
 */
export function rulerStep(
  pxPerSec: number,
  fps: Rational,
  minLabelPx = 90,
): { majorUs: number; minorUs: number } {
  const frame = frameDuration(fps);
  const candidates = [
    frame,
    2 * frame,
    5 * frame,
    10 * frame,
    ...[1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].map((s) => s * 1e6),
  ];
  const majorUs = candidates.find((c) => (c / 1e6) * pxPerSec >= minLabelPx) ?? candidates.at(-1)!;
  const div = majorUs === frame ? 1 : [2, 5, 10, 15, 30].includes(majorUs / 1e6) ? 5 : 2;
  const fifth = majorUs / (div === 1 ? 1 : div);
  return { majorUs, minorUs: Math.max(frame, fifth) };
}

export const clampZoom = (pxPerSec: number) =>
  Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, pxPerSec));

/** Zooms by `factor`, keeping the time under screen x `anchorX` fixed. */
export function zoomAt(v: View, factor: number, anchorX: number): View {
  const pxPerSec = clampZoom(v.pxPerSec * factor);
  const anchorTime = xToTime(anchorX, v);
  const scrollUs = Math.max(0, anchorTime - (anchorX / pxPerSec) * 1e6);
  return { pxPerSec, scrollUs };
}

/** Zoom level that fits `durationUs` (at least 10 s) into `width` px. */
export function fitView(durationUs: Us, width: number): View {
  const seconds = Math.max(10, durationUs / 1e6);
  return { scrollUs: 0, pxPerSec: clampZoom((width * 0.95) / seconds) };
}
