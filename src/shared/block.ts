/**
 * Blocks: solid rectangles that cover part of the picture to hide it. A block is a title clip
 * with a `block`, so it has its own place and length on the timeline.
 *
 * They exist to keep things private, so they are opaque from their first frame to their last:
 * fades and crossfades don't apply (see `segments` in ./effects), and edges round outwards.
 */
import type { BlockRect, BlockStyle, Clip, LogoBrand, TitleStyle } from './timeline';

export const BLOCK_STYLES: Readonly<Record<BlockStyle, { label: string; hint: string }>> = {
  steel: { label: 'Steel plate', hint: 'Riveted black steel with a coloured edge.' },
  hazard: { label: 'Hazard', hint: 'Dark panel framed in warning stripes.' },
  classified: { label: 'Stamped bar', hint: 'Redaction bar with a stamped label.' },
  emblem: { label: 'Emblem', hint: 'The logo over a soft glow.' },
  blackout: { label: 'Blackout', hint: 'Plain black with a thin outline.' },
};

/** The colour a label starts out in. */
export const blockTextColor = (style: BlockStyle, brand: LogoBrand = 'forced-entry') =>
  brand === 'slyce-alliance'
    ? style === 'classified'
      ? '#a3a8ff'
      : '#eef0f6'
    : style === 'classified'
      ? '#ff3b22'
      : '#f3ebdb';

export const isBlockStyle = (v: unknown): v is BlockStyle =>
  typeof v === 'string' && Object.hasOwn(BLOCK_STYLES, v);

export const isBlock = (clip: Pick<Clip, 'kind' | 'title'>): boolean =>
  clip.kind === 'title' && !!clip.title?.block;

export const blockOf = (s: TitleStyle | undefined) => s?.block;

/** Smallest side, as a fraction of the frame. */
export const MIN_BLOCK = 0.01;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Keeps saved numbers short. */
const tidy = (v: number) => Math.round(v * 1e5) / 1e5;

/** The rectangle kept inside the frame at a usable size. */
export function clampRect(r: BlockRect): BlockRect {
  const w = clamp(tidy(r.w), MIN_BLOCK, 1);
  const h = clamp(tidy(r.h), MIN_BLOCK, 1);
  return { x: clamp(tidy(r.x), 0, tidy(1 - w)), y: clamp(tidy(r.y), 0, tidy(1 - h)), w, h };
}

/** Which edges a drag moves: -1 left/top, 1 right/bottom, 0 neither. Both 0 moves the block. */
export interface BlockHandle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

/** One axis of a drag: the new [start, end], snapped to `guides` when within `snap`. */
function dragAxis(a: number, b: number, side: -1 | 0 | 1, d: number, snap: number) {
  const nearest = (edges: number[]) => {
    let best = 0;
    let dist = snap;
    for (const e of edges)
      for (const g of [0, 0.5, 1])
        if (Math.abs(g - e) < dist) {
          dist = Math.abs(g - e);
          best = g - e;
        }
    return best;
  };
  if (side === 0) {
    const size = b - a;
    let start = a + d;
    start += nearest([start, start + size / 2, start + size]);
    start = clamp(start, 0, 1 - size);
    return [start, start + size] as const;
  }
  if (side < 0) {
    const e = a + d;
    return [clamp(e + nearest([e]), 0, b - MIN_BLOCK), b] as const;
  }
  const e = b + d;
  return [a, clamp(e + nearest([e]), a + MIN_BLOCK, 1)] as const;
}

/**
 * The rectangle after dragging `handle` by (dx, dy) from `r`. Everything is a fraction of the
 * frame; `snap` is the reach of the frame's edges and centre lines on each axis.
 */
export function dragRect(
  r: BlockRect,
  handle: BlockHandle,
  dx: number,
  dy: number,
  snap: { x: number; y: number } = { x: 0, y: 0 },
): BlockRect {
  const moving = handle.x === 0 && handle.y === 0;
  const [x0, x1] =
    moving || handle.x ? dragAxis(r.x, r.x + r.w, handle.x, dx, snap.x) : [r.x, r.x + r.w];
  const [y0, y1] =
    moving || handle.y ? dragAxis(r.y, r.y + r.h, handle.y, dy, snap.y) : [r.y, r.y + r.h];
  return clampRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
}

/**
 * The pixels a block covers in a W×H frame. Rounded outwards to even pixels, so nothing shows
 * at its edges and video's half-resolution colour doesn't bleed out from under it.
 */
export function blockPixels(r: BlockRect, W: number, H: number) {
  const down = (v: number) => Math.max(0, Math.floor((v + 1e-6) / 2) * 2);
  const up = (v: number, max: number) => Math.min(max, Math.ceil((v - 1e-6) / 2) * 2);
  const x = down(r.x * W);
  const y = down(r.y * H);
  return { x, y, w: up((r.x + r.w) * W, W) - x, h: up((r.y + r.h) * H, H) - y };
}
