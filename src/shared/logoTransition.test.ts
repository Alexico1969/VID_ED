import { describe, expect, it } from 'vitest';
import {
  frameTime,
  logoDuration,
  logoFrames,
  logoProgress,
  logoSpans,
  logoStateAt,
  MAX_LOGO_US,
} from './logoTransition';
import { emptyTimeline, type Clip } from './timeline';

const S = 1_000_000;
const clip = (id: string, start: number, dur: number, extra: Partial<Clip> = {}): Clip => ({
  id,
  trackId: 'v1',
  mediaId: 'm',
  name: id,
  kind: 'video',
  start: start * S,
  duration: dur * S,
  in: 0,
  sourceDuration: 10 * S,
  ...extra,
});

describe('logo transition', () => {
  it('centres the window on the clip start', () => {
    const tl = { ...emptyTimeline(), clips: [clip('a', 0, 3), clip('b', 3, 3, { logoInUs: S })] };
    const [span] = logoSpans(tl);
    expect(span).toMatchObject({ start: 2.5 * S, end: 3.5 * S });
    expect(logoProgress(span!, 3 * S)).toBe(0.5);
  });

  it('is limited by the clip, the maximum, and only applies to pictures on video tracks', () => {
    expect(logoDuration(clip('a', 0, 0.4, { logoInUs: 2 * S }))).toBe(0.8 * S);
    expect(logoDuration(clip('a', 0, 10, { logoInUs: 9 * S }))).toBe(MAX_LOGO_US);
    expect(logoDuration(clip('a', 0, 3, { kind: 'audio', logoInUs: S }))).toBe(0);
    const tl = { ...emptyTimeline(), clips: [clip('x', 0, 3, { trackId: 'a1', logoInUs: S })] };
    expect(logoSpans(tl)).toEqual([]);
  });

  it('hides the cut: black and the full logo at the midpoint, nothing at the ends', () => {
    expect(logoStateAt(0)).toMatchObject({ backdrop: 0, alpha: 0 });
    expect(logoStateAt(0.5)).toEqual({ backdrop: 1, alpha: 1, scale: 1 });
    expect(logoStateAt(0.42).backdrop).toBe(1);
    expect(logoStateAt(0.58).backdrop).toBe(1);
    expect(logoStateAt(1)).toMatchObject({ backdrop: 0, alpha: 0 });
    expect(logoStateAt(0.25).scale).toBeLessThan(logoStateAt(0.75).scale);
  });

  it('lists the sequence frames it covers, from 0 at the timeline start', () => {
    const fps = { num: 25, den: 1 };
    expect(logoFrames({ clip: clip('b', 1.2, 1), start: 0.8 * S, end: 1.6 * S }, fps)).toEqual({
      first: 20,
      count: 20,
    });
    // A transition on a clip at 0 starts before the timeline; only the visible half renders.
    expect(logoFrames({ clip: clip('a', 0, 1), start: -0.5 * S, end: 0.5 * S }, fps)).toEqual({
      first: 0,
      count: 13,
    });
    const ntsc = { num: 30000, den: 1001 };
    expect(frameTime(30, ntsc)).toBeCloseTo(1.001 * S, 3);
  });
});
