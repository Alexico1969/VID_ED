import { describe, expect, it } from 'vitest';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import {
  HARD_RESYNC_SEC,
  MAX_RATE_NUDGE,
  RATE_STEP,
  containRect,
  earlyStartSeconds,
  parkSeconds,
  planAt,
  smoothDrift,
  sourceSeconds,
  syncDecision,
} from './plan';

const S = 1_000_000;

function clip(id: string, trackId: string, start: number, dur: number, inS = 0): Clip {
  return {
    id,
    trackId,
    mediaId: id,
    name: id,
    kind: trackId.startsWith('a') ? 'audio' : 'video',
    start: start * S,
    duration: dur * S,
    in: inS * S,
    sourceDuration: 100 * S,
  };
}

const tl: Timeline = {
  ...emptyTimeline(),
  clips: [
    clip('v1a', 'v1', 0, 4),
    clip('v1b', 'v1', 4, 4, 10),
    clip('v2a', 'v2', 2, 3),
    clip('a1', 'a1', 0, 10),
  ],
};

describe('planAt', () => {
  it('finds active clips and orders video layers bottom track first', () => {
    const p = planAt(tl, 3 * S);
    expect(p.active.map((c) => c.id).sort()).toEqual(['a1', 'v1a', 'v2a']);
    expect(p.layers.map((c) => c.id)).toEqual(['v1a', 'v2a']); // V2 drawn over V1
    expect(p.upcoming.map((c) => c.id)).toEqual(['v1b']); // starts at 4 s, within 1.5 s
  });

  it('treats clip ends as exclusive and starts as inclusive', () => {
    expect(
      planAt(tl, 4 * S)
        .active.map((c) => c.id)
        .sort(),
    ).toEqual(['a1', 'v1b', 'v2a']);
    expect(planAt(tl, 10 * S).active).toEqual([]);
  });

  it('does not preload clips beyond the preroll window', () => {
    expect(planAt(tl, 0, 1 * S).upcoming).toEqual([]);
    expect(planAt(tl, 0, 2 * S).upcoming.map((c) => c.id)).toEqual(['v2a']);
  });
});

describe('source timing', () => {
  it('maps timeline time to source time through the in point', () => {
    expect(sourceSeconds(clip('x', 'v1', 4, 4, 10), 5.5 * S)).toBe(11.5);
  });

  it('parks upcoming clips where their early start begins', () => {
    expect(parkSeconds(clip('x', 'v1', 4, 4, 10))).toBeCloseTo(9.8);
    expect(parkSeconds(clip('y', 'v1', 4, 4, 0.1))).toBeCloseTo(0.1); // no room: wait at the in point
    // Early start at exactly 200 ms before the cut matches the parked position: no re-seek needed.
    const c = clip('x', 'v1', 4, 4, 10);
    expect(earlyStartSeconds(c, 3.8 * S)).toBeCloseTo(parkSeconds(c));
  });

  it('starts upcoming clips early only when the source has room before the in point', () => {
    const c = clip('x', 'v1', 4, 4, 10);
    expect(earlyStartSeconds(c, 3.9 * S)).toBeCloseTo(9.9);
    expect(earlyStartSeconds(c, 3 * S)).toBeNull(); // too far ahead
    expect(earlyStartSeconds(clip('y', 'v1', 4, 4, 0), 3.9 * S)).toBeNull(); // in = 0
    expect(earlyStartSeconds(c, 4 * S)).toBeNull(); // already active
  });
});

describe('syncDecision', () => {
  it('leaves small drift alone, nudges medium drift, seeks big drift', () => {
    expect(syncDecision(10.01, 10, true)).toEqual({ seekTo: null, rate: 1 });
    const ahead = syncDecision(10.05, 10, true);
    expect(ahead.seekTo).toBeNull();
    expect(ahead.rate).toBeLessThan(1); // ahead → slow down
    expect(syncDecision(9.95, 10, true).rate).toBeGreaterThan(1); // behind → speed up
    expect(syncDecision(10.2, 10, true).rate).toBeCloseTo(1 - MAX_RATE_NUDGE); // capped
    expect(syncDecision(10 + HARD_RESYNC_SEC + 0.01, 10, true)).toEqual({ seekTo: 10, rate: 1 });
  });

  it('nudges in coarse steps from the smoothed drift, ignoring single noisy readings', () => {
    // Raw reading 50 ms behind, but smoothed drift only 10 ms: leave the rate alone.
    expect(syncDecision(9.95, 10, true, -0.01)).toEqual({ seekTo: null, rate: 1 });
    // Smoothed 40 ms behind → 6% wanted, quantized to the 2% grid.
    const r = syncDecision(9.96, 10, true, -0.04).rate;
    expect(r).toBe(1.06);
    expect(Math.round((r - 1) / RATE_STEP)).toBeCloseTo((r - 1) / RATE_STEP);
    expect(syncDecision(10.035, 10, true, 0.035).rate).toBe(0.94);
  });

  it('smooths drift readings', () => {
    expect(smoothDrift(null, 0.04)).toBe(0.04);
    expect(smoothDrift(0, 0.04)).toBeCloseTo(0.006);
    let d: number | null = null;
    for (let i = 0; i < 60; i++) d = smoothDrift(d, i % 2 ? -0.04 : 0); // frame-quantized jitter
    expect(d!).toBeGreaterThan(-0.03);
    expect(d!).toBeLessThan(-0.01);
  });

  it('re-seeks paused frames that are visibly off', () => {
    expect(syncDecision(10, 10.005, false).seekTo).toBeNull();
    expect(syncDecision(10, 10.5, false).seekTo).toBe(10.5);
  });
});

describe('containRect', () => {
  it('letterboxes and pillarboxes', () => {
    expect(containRect(1920, 1080, 960, 960)).toEqual({ x: 0, y: 210, w: 960, h: 540 });
    expect(containRect(1080, 1920, 1920, 1080)).toEqual({ x: 656.25, y: 0, w: 607.5, h: 1080 });
    expect(containRect(0, 0, 100, 50)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });
});
