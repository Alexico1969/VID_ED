import { describe, expect, it } from 'vitest';
import { blockPixels, clampRect, dragRect, isBlockStyle, MIN_BLOCK } from './block';
import { opacityAt, segments } from './effects';
import { emptyTimeline, type Clip } from './timeline';

const r = { x: 0.2, y: 0.3, w: 0.4, h: 0.2 };

describe('block rectangles', () => {
  it('stretches one edge and leaves the others', () => {
    expect(dragRect(r, { x: 1, y: 0 }, 0.1, 0.5)).toEqual({ ...r, w: 0.5 });
    expect(dragRect(r, { x: -1, y: 0 }, 0.1, 0.5)).toEqual({ ...r, x: 0.3, w: 0.3 });
    expect(dragRect(r, { x: 0, y: -1 }, 0.1, -0.1)).toEqual({ ...r, y: 0.2, h: 0.3 });
    expect(dragRect(r, { x: 1, y: 1 }, 0.1, 0.1)).toEqual({ ...r, w: 0.5, h: 0.3 });
  });

  it('moves without resizing and stays inside the frame', () => {
    expect(dragRect(r, { x: 0, y: 0 }, 0.05, 0.05)).toEqual({ ...r, x: 0.25, y: 0.35 });
    expect(dragRect(r, { x: 0, y: 0 }, 5, -5)).toEqual({ ...r, x: 0.6, y: 0 });
  });

  it('cannot be turned inside out', () => {
    const s = dragRect(r, { x: 1, y: -1 }, -5, 5);
    expect(s.w).toBeCloseTo(MIN_BLOCK);
    expect(s.h).toBeCloseTo(MIN_BLOCK);
    expect(clampRect({ x: 2, y: -1, w: 3, h: 0 })).toEqual({ x: 0, y: 0, w: 1, h: MIN_BLOCK });
  });

  it('snaps to the frame edges and centre', () => {
    const snap = { x: 0.02, y: 0.02 };
    expect(dragRect(r, { x: -1, y: 0 }, -0.19, 0, snap).x).toBe(0);
    expect(dragRect(r, { x: 1, y: 0 }, 0.39, 0, snap)).toEqual({ ...r, w: 0.8 });
    expect(dragRect(r, { x: 0, y: 0 }, 0.09, 0, snap).x).toBeCloseTo(0.3); // centred
  });

  it('covers whole, even pixels and never less than asked', () => {
    for (let i = 0; i < 200; i++) {
      const q = clampRect({ x: (i * 0.0137) % 0.8, y: (i * 0.0071) % 0.8, w: 0.133, h: 0.0717 });
      const p = blockPixels(q, 1920, 1080);
      expect([p.x % 2, p.y % 2, p.w % 2, p.h % 2]).toEqual([0, 0, 0, 0]);
      expect(p.x).toBeLessThanOrEqual(q.x * 1920 + 1e-5);
      expect(p.x + p.w).toBeGreaterThanOrEqual((q.x + q.w) * 1920 - 1e-5);
      expect(p.y + p.h).toBeGreaterThanOrEqual((q.y + q.h) * 1080 - 1e-5);
    }
    expect(blockPixels({ x: 0, y: 0, w: 1, h: 1 }, 1920, 1080)).toEqual({
      x: 0,
      y: 0,
      w: 1920,
      h: 1080,
    });
  });
});

describe('blocks stay solid', () => {
  it('ignores fades and crossfades', () => {
    const block = (id: string, start: number): Clip => ({
      id,
      trackId: 'v2',
      mediaId: '',
      name: 'Block',
      kind: 'title',
      start,
      in: 0,
      duration: 2e6,
      sourceDuration: null,
      fadeInUs: 1e6,
      fadeOutUs: 1e6,
      transitionInUs: 1e6,
      title: {
        text: '',
        size: 0.05,
        color: '#ffffff',
        position: 'center',
        bold: true,
        background: false,
        block: { ...r, style: 'steel' },
      },
    });
    const segs = segments({ ...emptyTimeline(), clips: [block('a', 0), block('b', 2e6)] });
    expect(segs.map((s) => [s.start, s.end])).toEqual([
      [0, 2e6],
      [2e6, 4e6],
    ]);
    for (const s of segs)
      for (const t of [s.start, s.start + 1, s.end - 1]) expect(opacityAt(s, t)).toBe(1);
  });

  it('knows its styles', () => {
    expect(isBlockStyle('steel')).toBe(true);
    expect(isBlockStyle('toString')).toBe(false);
  });
});
