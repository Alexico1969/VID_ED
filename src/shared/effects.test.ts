import { describe, expect, it } from 'vitest';
import {
  atempoChain,
  colorFilters,
  cropKeyframes,
  cssFilter,
  dbAt,
  dbToGain,
  fadeGainAt,
  gainAt,
  hueMatrix,
  isNeutralColor,
  opacityAt,
  saturationMatrix,
  sepiaMatrix,
  segments,
  transitionHalf,
  volumeExpression,
} from './effects';
import { emptyTimeline, type Clip, type Timeline } from './timeline';

const S = 1_000_000;
function clip(id: string, start: number, dur: number, inS = 0, extra: Partial<Clip> = {}): Clip {
  return {
    id,
    trackId: 'v1',
    mediaId: id,
    name: id,
    kind: 'video',
    start: start * S,
    duration: dur * S,
    in: inS * S,
    sourceDuration: 20 * S,
    ...extra,
  };
}
const tl = (...clips: Clip[]): Timeline => ({ ...emptyTimeline(), clips });
const seg = (t: Timeline, id: string) => segments(t).find((s) => s.clip.id === id)!;

describe('segments and crossfades', () => {
  it('match the clip when there are no effects', () => {
    expect(seg(tl(clip('a', 1, 2, 3)), 'a')).toEqual({
      clip: expect.anything(),
      start: S,
      end: 3 * S,
      srcStart: 3 * S,
      videoIn: 0,
      videoOut: 0,
      audioIn: 0,
      audioOut: 0,
    });
  });

  it('extend both clips half the crossfade into each other', () => {
    const t = tl(clip('a', 0, 4, 1), clip('b', 4, 4, 5, { transitionInUs: S }));
    const a = seg(t, 'a');
    const b = seg(t, 'b');
    expect([a.start, a.end]).toEqual([0, 4.5 * S]);
    expect([b.start, b.end, b.srcStart]).toEqual([3.5 * S, 8 * S, 4.5 * S]);
    // Video: the incoming clip fades in over the outgoing one, which stays opaque.
    expect([a.videoOut, b.videoIn]).toEqual([0, S]);
    // Audio: both ramp.
    expect([a.audioOut, b.audioIn]).toEqual([S, S]);
    expect(opacityAt(b, 4 * S)).toBeCloseTo(0.5);
    expect(fadeGainAt(a, 4 * S)).toBeCloseTo(0.5);
  });

  it('shrink a crossfade to the media available beyond the cut', () => {
    // a ends 0.2 s before its source does; b starts 0.3 s into its source.
    const a = clip('a', 0, 4, 15.8);
    const b = clip('b', 4, 4, 0.3, { transitionInUs: 2 * S });
    expect(transitionHalf(a, b)).toBe(0.2 * S);
    expect(transitionHalf(a, { ...b, in: 0 })).toBe(0); // no head handle at all
    expect(transitionHalf({ ...a, start: 0, duration: 3.9 * S }, b)).toBe(0); // not adjacent
  });

  it('account for speed in handles and source positions', () => {
    // At 2×, 1 s of source beyond the out point is only 0.5 s of timeline.
    const a = clip('a', 0, 4, 11, { speed: 2 }); // plays source 11–19 of 20
    const b = clip('b', 4, 4, 5, { transitionInUs: 2 * S });
    expect(transitionHalf(a, b)).toBe(0.5 * S);
    const s = seg(tl(clip('f', 0, 2, 4, { speed: 2, transitionInUs: 0 })), 'f');
    expect(s.srcStart).toBe(4 * S);
  });

  it('turn fades into ramps at the clip ends', () => {
    const s = seg(tl(clip('a', 0, 4, 0, { fadeInUs: S, fadeOutUs: 2 * S })), 'a');
    expect([s.videoIn, s.videoOut, s.audioIn, s.audioOut]).toEqual([S, 2 * S, S, 2 * S]);
    expect(opacityAt(s, 0)).toBe(0);
    expect(opacityAt(s, 0.5 * S)).toBeCloseTo(0.5);
    expect(opacityAt(s, 2 * S)).toBe(1);
    expect(opacityAt(s, 3 * S)).toBeCloseTo(0.5);
  });
});

describe('volume', () => {
  const c = {
    keyframes: [
      { t: S, db: 0 },
      { t: 3 * S, db: -20 },
    ],
  };

  it('interpolates keyframes in dB and holds outside them', () => {
    expect(dbAt(c, 0)).toBe(0);
    expect(dbAt(c, 2 * S)).toBe(-10);
    expect(dbAt(c, 5 * S)).toBe(-20);
    expect(dbAt({ gainDb: -6 }, 0)).toBe(-6);
    expect(dbToGain(-60)).toBe(0);
    expect(dbToGain(-20)).toBeCloseTo(0.1);
  });

  it('combines envelope and fades', () => {
    const s = seg(tl(clip('a', 0, 4, 0, { gainDb: -20, fadeInUs: 2 * S })), 'a');
    expect(gainAt(s, S)).toBeCloseTo(0.05);
  });

  it('crops keyframes on trims, keeping the level at the new ends', () => {
    expect(cropKeyframes(c.keyframes, c, 2 * S, S)).toEqual([
      { t: 0, db: -10 },
      { t: S, db: -20 },
    ]);
    expect(cropKeyframes(undefined, {}, 0, S)).toBeUndefined();
  });

  it('builds an FFmpeg expression with the same values', () => {
    const e = volumeExpression(c, 0.5 * S);
    // Spot-check by evaluating it as JavaScript (FFmpeg's if/lt/lte/pow map directly).
    const evalAt = (t: number) =>
      Function(
        't',
        'if_',
        'lt',
        'lte',
        'pow',
        `return ${e.replace(/\bif\(/g, 'if_(')}`,
      )(
        t,
        (c: boolean, a: number, b: number) => (c ? a : b),
        (a: number, b: number) => a < b,
        (a: number, b: number) => a <= b,
        Math.pow,
      ) as number;
    expect(evalAt(0)).toBeCloseTo(1); // clip time 0.5 s: before first keyframe, 0 dB
    expect(evalAt(1.5)).toBeCloseTo(dbToGain(-10)); // clip time 2 s
    expect(evalAt(4)).toBeCloseTo(dbToGain(-20));
    expect(volumeExpression({ gainDb: -6 }, 0)).toContain('-6.000000');
  });
});

describe('speed and colour', () => {
  it('splits speeds into atempo steps within 0.5–2', () => {
    expect(atempoChain(1.5)).toEqual([1.5]);
    expect(atempoChain(4)).toEqual([2, 2]);
    expect(atempoChain(0.25)).toEqual([0.5, 0.5]);
    expect(atempoChain(3).reduce((a, b) => a * b)).toBeCloseTo(3);
  });

  it('uses CSS filter maths for both preview and export', () => {
    expect(cssFilter(undefined)).toBe('none');
    expect(cssFilter({ brightness: 0.5, contrast: 1, saturation: 1 })).toBe(
      'brightness(0.5) contrast(1) saturate(1)',
    );
    expect(colorFilters({ brightness: 1, contrast: 1, saturation: 1 })).toEqual([]);
    const f = colorFilters({ brightness: 0.5, contrast: 1.5, saturation: 0 });
    expect(f[0]).toBe('format=gbrp');
    expect(f[1]).toContain('rr=0.500000');
    expect(f[2]).toContain("lutrgb=r='clip((val-127.5)*1.500000+127.5,0,255)'");
    // Saturation 0: every output channel is the same luma mix.
    expect(f[3]).toContain('rr=0.213000:rg=0.715000:rb=0.072000');
  });

  it('adds sepia and hue after the other adjustments, in CSS order', () => {
    const c = { brightness: 1, contrast: 1, saturation: 1, sepia: 0.5, hue: 30 };
    expect(cssFilter(c)).toBe('brightness(1) contrast(1) saturate(1) sepia(0.5) hue-rotate(30deg)');
    const f = colorFilters(c);
    expect(f).toHaveLength(3);
    expect(f[1]).toContain(`rr=${sepiaMatrix(0.5)[0]![0]!.toFixed(6)}`);
    expect(f[2]).toContain(`rr=${hueMatrix(30)[0]![0]!.toFixed(6)}`);
    expect(isNeutralColor({ brightness: 1, contrast: 1, saturation: 1, sepia: 0, hue: 0 })).toBe(
      true,
    );
    // No sepia is the identity; a full turn of hue is too.
    const id = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    sepiaMatrix(0)
      .flat()
      .forEach((v, i) => expect(v).toBeCloseTo(id.flat()[i]!));
    hueMatrix(360)
      .flat()
      .forEach((v, i) => expect(v).toBeCloseTo(id.flat()[i]!, 2));
  });

  it('keeps grey grey at any saturation (rows sum to 1)', () => {
    for (const s of [0, 0.5, 1, 2]) {
      for (const row of saturationMatrix(s)) expect(row.reduce((a, b) => a + b)).toBeCloseTo(1);
    }
  });
});
