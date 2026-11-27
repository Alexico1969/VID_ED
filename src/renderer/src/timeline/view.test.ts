import { describe, expect, it } from 'vitest';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import {
  contentHeight,
  fitView,
  hitTest,
  layoutRows,
  MAX_PX_PER_SEC,
  RULER_HEIGHT,
  rulerStep,
  timeToX,
  TRACK_HEIGHT,
  xToTime,
  zoomAt,
} from './view';

const S = 1_000_000;
const view = { scrollUs: 2 * S, pxPerSec: 100 };

describe('coordinates', () => {
  it('round-trips time and x', () => {
    expect(timeToX(3 * S, view)).toBe(100);
    expect(xToTime(100, view)).toBe(3 * S);
    expect(timeToX(0, view)).toBe(-200);
  });

  it('zooms around the anchor', () => {
    const z = zoomAt(view, 2, 100);
    expect(z.pxPerSec).toBe(200);
    expect(xToTime(100, z)).toBeCloseTo(3 * S); // time under the pointer stays put
    expect(zoomAt(view, 1e9, 0).pxPerSec).toBe(MAX_PX_PER_SEC);
    expect(zoomAt({ scrollUs: 0, pxPerSec: 100 }, 0.5, 0).scrollUs).toBe(0);
  });

  it('fits the content with a 10 s minimum', () => {
    expect(fitView(20 * S, 1000).pxPerSec).toBeCloseTo(47.5);
    expect(fitView(0, 1000).pxPerSec).toBeCloseTo(95);
  });
});

describe('layout and hit testing', () => {
  const base = emptyTimeline();
  const rows = layoutRows(base.tracks);
  const clip: Clip = {
    id: 'c',
    trackId: 'v1',
    mediaId: 'm',
    name: 'c',
    kind: 'video',
    start: 3 * S,
    in: 0,
    duration: 2 * S,
    sourceDuration: 10 * S,
  };
  const tl: Timeline = { ...base, clips: [clip] };
  const v1 = rows.find((r) => r.track.id === 'v1')!;
  const midY = v1.y + v1.height / 2;

  it('stacks rows under the ruler', () => {
    expect(rows[0]!.y).toBe(RULER_HEIGHT);
    expect(contentHeight(rows)).toBe(
      RULER_HEIGHT + 2 * TRACK_HEIGHT.video + 2 * TRACK_HEIGHT.audio,
    );
  });

  it('finds the ruler, clip bodies, edges and empty lane space', () => {
    expect(hitTest(tl, rows, view, 50, 5)).toMatchObject({ type: 'ruler', time: 2.5 * S });
    // Clip spans x = 100..300 at this view.
    expect(hitTest(tl, rows, view, 200, midY)).toMatchObject({ type: 'clip', edge: null });
    expect(hitTest(tl, rows, view, 102, midY)).toMatchObject({ type: 'clip', edge: 'start' });
    expect(hitTest(tl, rows, view, 297, midY)).toMatchObject({ type: 'clip', edge: 'end' });
    expect(hitTest(tl, rows, view, 400, midY)).toMatchObject({ type: 'empty', time: 6 * S });
    expect(hitTest(tl, rows, view, 200, rows[0]!.y + 5)).toMatchObject({ type: 'empty' }); // V2
    expect(hitTest(tl, rows, view, 200, 10_000)).toEqual({ type: 'none' });
  });

  it('keeps narrow clips grabbable in the middle', () => {
    const narrowView = { scrollUs: 0, pxPerSec: 6 }; // 2 s clip = 12 px wide at x 18..30
    expect(hitTest(tl, rows, narrowView, 24, midY)).toMatchObject({ type: 'clip', edge: null });
    expect(hitTest(tl, rows, narrowView, 18, midY)).toMatchObject({ type: 'clip', edge: 'start' });
  });
});

describe('rulerStep', () => {
  const fps = { num: 25, den: 1 };
  it('keeps labels readable at every zoom', () => {
    for (const pps of [1, 5, 20, 50, 100, 400, 1000, 4000]) {
      const { majorUs, minorUs } = rulerStep(pps, fps);
      expect((majorUs / S) * pps).toBeGreaterThanOrEqual(90);
      expect(minorUs).toBeLessThanOrEqual(majorUs);
      expect(minorUs).toBeGreaterThanOrEqual(40_000); // never finer than a frame
    }
  });

  it('uses frame steps when zoomed far in', () => {
    expect(rulerStep(4000, fps).majorUs).toBe(40_000);
    expect(rulerStep(50, fps).majorUs).toBe(2 * S);
  });
});
