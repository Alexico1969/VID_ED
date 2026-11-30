import { describe, expect, it } from 'vitest';
import { segments } from '@shared/effects';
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

function clip(
  id: string,
  trackId: string,
  start: number,
  dur: number,
  inS = 0,
  extra: Partial<Clip> = {},
): Clip {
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
    ...extra,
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
const ids = (segs: { clip: Clip }[]) => segs.map((s) => s.clip.id);
const seg = (t: Timeline, id: string) => segments(t).find((s) => s.clip.id === id)!;

describe('planAt', () => {
  it('finds active segments and orders video layers bottom track first', () => {
    const p = planAt(tl, 3 * S);
    expect(ids(p.active).sort()).toEqual(['a1', 'v1a', 'v2a']);
    expect(ids(p.layers)).toEqual(['v1a', 'v2a']); // V2 drawn over V1
    expect(ids(p.upcoming)).toEqual(['v1b']); // starts at 4 s, within 1.5 s
  });

  it('treats segment ends as exclusive and starts as inclusive', () => {
    expect(ids(planAt(tl, 4 * S).active).sort()).toEqual(['a1', 'v1b', 'v2a']);
    expect(planAt(tl, 10 * S).active).toEqual([]);
  });

  it('does not preload beyond the preroll window', () => {
    expect(planAt(tl, 0, 1 * S).upcoming).toEqual([]);
    expect(ids(planAt(tl, 0, 2 * S).upcoming)).toEqual(['v2a']);
  });

  it('overlaps both sides of a crossfade, incoming on top', () => {
    const x: Timeline = {
      ...tl,
      clips: [clip('a', 'v1', 0, 4, 1), clip('b', 'v1', 4, 4, 10, { transitionInUs: S })],
    };
    const p = planAt(x, 4.2 * S);
    expect(ids(p.layers)).toEqual(['a', 'b']);
    expect(ids(planAt(x, 4.6 * S).layers)).toEqual(['b']);
  });
});

describe('source timing', () => {
  it('maps timeline time to source time through the in point and speed', () => {
    expect(sourceSeconds(seg(tl, 'v1b'), 5.5 * S)).toBe(11.5);
    const fast = { ...tl, clips: [clip('f', 'v1', 4, 2, 10, { speed: 2 })] };
    expect(sourceSeconds(seg(fast, 'f'), 5 * S)).toBe(12);
  });

  it('starts upcoming segments early only when the source has room', () => {
    const s = seg(tl, 'v1b');
    expect(earlyStartSeconds(s, 3.9 * S)).toBeCloseTo(9.9);
    expect(earlyStartSeconds(s, 3 * S)).toBeNull(); // too far ahead
    expect(earlyStartSeconds(seg(tl, 'v1a'), -0.1 * S)).toBeNull(); // in = 0
    expect(earlyStartSeconds(s, 4 * S)).toBeNull(); // already active
  });

  it('parks upcoming segments where their early start begins', () => {
    const s = seg(tl, 'v1b');
    expect(parkSeconds(s)).toBeCloseTo(9.8);
    expect(earlyStartSeconds(s, 3.8 * S)).toBeCloseTo(parkSeconds(s));
    const fast = { ...tl, clips: [clip('f', 'v1', 4, 2, 10, { speed: 2 })] };
    expect(parkSeconds(seg(fast, 'f'))).toBeCloseTo(9.6); // 200 ms of timeline = 400 ms of source
  });
});

describe('syncDecision', () => {
  it('leaves small drift alone, nudges medium drift, seeks big drift', () => {
    expect(syncDecision(10.01, 10, true)).toEqual({ seekTo: null, rate: 1 });
    expect(syncDecision(10.05, 10, true).rate).toBeLessThan(1);
    expect(syncDecision(9.95, 10, true).rate).toBeGreaterThan(1);
    expect(syncDecision(10.2, 10, true).rate).toBeCloseTo(1 - MAX_RATE_NUDGE);
    expect(syncDecision(10 + HARD_RESYNC_SEC + 0.01, 10, true)).toEqual({ seekTo: 10, rate: 1 });
  });

  it('nudges in coarse steps from the smoothed drift', () => {
    expect(syncDecision(9.95, 10, true, -0.01)).toEqual({ seekTo: null, rate: 1 });
    const r = syncDecision(9.96, 10, true, -0.04).rate;
    expect(r).toBe(1.06);
    expect(Number.isInteger(Number(((r - 1) / RATE_STEP).toFixed(6)))).toBe(true);
  });

  it('smooths drift readings and re-seeks visibly-off paused frames', () => {
    expect(smoothDrift(null, 0.04)).toBe(0.04);
    expect(smoothDrift(0, 0.04)).toBeCloseTo(0.006);
    expect(syncDecision(10, 10.005, false).seekTo).toBeNull();
    expect(syncDecision(10, 10.5, false).seekTo).toBe(10.5);
  });
});

describe('containRect', () => {
  it('letterboxes and pillarboxes', () => {
    expect(containRect(1920, 1080, 960, 960)).toEqual({ x: 0, y: 210, w: 960, h: 540 });
    expect(containRect(1080, 1920, 1920, 1080)).toEqual({ x: 656.25, y: 0, w: 607.5, h: 1080 });
  });
});

describe('planAt with stingers', () => {
  it('plays a stinger over every track, preloading it like a clip', () => {
    const tl: Timeline = {
      ...emptyTimeline(),
      clips: [
        clip('a', 'v1', 0, 4),
        clip('b', 'v1', 4, 4, 0, { stinger: 'molloy-3d' }),
        clip('t', 'v2', 3, 2),
      ],
    };
    const table = { 'molloy-3d': { mediaId: 'st', durationUs: 3 * S, cutUs: 2 * S } };
    expect(planAt(tl, 3.5 * S, undefined, table).layers.map((l) => l.clip.id)).toEqual([
      'a',
      't',
      'stinger:b',
    ]);
    expect(planAt(tl, 1 * S, undefined, table).upcoming.map((l) => l.clip.id)).toContain(
      'stinger:b',
    );
    expect(planAt(tl, 3.5 * S).layers.map((l) => l.clip.id)).toEqual(['a', 't']);
  });
});
