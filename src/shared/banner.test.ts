import { describe, expect, it } from 'vitest';
import {
  BANNER_HOLD,
  bannerDesign,
  isBannerTemplate,
  BANNER_IN_US,
  BANNER_OUT_US,
  bannerFrames,
  bannerStateAt,
  bannerTiming,
} from './banner';

const S = 1_000_000;
const fps = { num: 30, den: 1 };

describe('banner timing', () => {
  it('animates in, holds, then animates out', () => {
    const dur = 5 * S;
    expect(bannerStateAt(0, dur)).toMatchObject({ logo: 0, banner: 0, text: 0 });
    const mid = bannerStateAt(BANNER_IN_US / 2, dur);
    expect(mid.logo).toBe(1); // the badge comes first...
    expect(mid.banner).toBeGreaterThan(0); // ...then the banner...
    expect(mid.text).toBe(0); // ...then the text
    expect(bannerStateAt(BANNER_IN_US, dur)).toBe(BANNER_HOLD);
    expect(bannerStateAt(dur - BANNER_OUT_US - 1, dur)).toBe(BANNER_HOLD);
    const out = bannerStateAt(dur - BANNER_OUT_US / 2, dur);
    expect(out.text).toBe(0); // text leaves first
    expect(out.logo).toBe(1); // the badge last
    expect(bannerStateAt(dur, dur)).toMatchObject({ logo: 0, banner: 0, text: 0 });
  });

  it('sweeps a sheen across during the intro only', () => {
    expect(bannerStateAt(BANNER_IN_US * 0.8, 5 * S).sheen).toBeGreaterThan(0);
    expect(bannerStateAt(BANNER_IN_US * 0.3, 5 * S).sheen).toBeNull();
  });

  it('squeezes both animations into short clips', () => {
    const t = bannerTiming(1 * S);
    expect(t.inUs + t.outUs).toBeCloseTo(1 * S);
    expect(t.inUs / t.outUs).toBeCloseTo(BANNER_IN_US / BANNER_OUT_US);
  });

  it('splits export frames into intro, still hold and outro', () => {
    const f = bannerFrames(5 * S, fps);
    expect(f).toMatchObject({ total: 150, inCount: 42, outStart: 129 });
    // Every hold frame really is the still.
    for (let k = f.inCount; k < f.outStart; k++) {
      expect(bannerStateAt(k * f.frame, 5 * S)).toBe(BANNER_HOLD);
    }
    expect(bannerStateAt((f.inCount - 1) * f.frame, 5 * S)).not.toBe(BANNER_HOLD);
    const short = bannerFrames(0.5 * S, fps);
    expect(short.outStart).toBeGreaterThanOrEqual(short.inCount);
    expect(short.outStart).toBeLessThanOrEqual(short.total);
  });
});

describe('banner designs', () => {
  it('each has its own brand; plain titles have none', () => {
    const title = { text: '', size: 0.05, color: '#ffffff', bold: true, background: false };
    const style = { ...title, position: 'lower-third' as const };
    expect(bannerDesign(style)).toBeUndefined();
    expect(bannerDesign({ ...style, template: 'molloy-banner' })?.brand).toBeUndefined();
    expect(bannerDesign({ ...style, template: 'forced-entry-banner' })?.brand).toBe('forced-entry');
    expect(isBannerTemplate('forced-entry-banner')).toBe(true);
    expect(bannerDesign({ ...style, template: 'slyce-alliance-banner' })?.brand).toBe(
      'slyce-alliance',
    );
    expect(isBannerTemplate('toString')).toBe(false);
  });
});
