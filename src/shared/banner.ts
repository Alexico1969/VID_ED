/**
 * The animated "Molloy banner" lower third: the school logo pops in on a badge, a light-blue
 * banner sweeps out from behind it, and dark-blue text slides in; at the end it all plays out
 * in reverse.
 *
 * This module is the timing, shared by the preview and the exporter. The renderer draws each
 * moment (`lib/bannerRaster.ts`); for export it renders the intro and outro frames plus one
 * still for the hold in between, which FFmpeg strings back together.
 */
import type { Rational } from './media';
import type { TitleStyle, Us } from './timeline';

export const BANNER_TEMPLATE = 'molloy-banner';

/** Colours sampled from the school logo, plus a deep navy for readable text. */
export const BANNER_COLORS = {
  light: '#75a3b9',
  lightTop: '#bfe0ee',
  dark: '#5b7c9d',
  navy: '#1b3150',
} as const;

export const BANNER_IN_US = 1_400_000;
export const BANNER_OUT_US = 700_000;

export const isBanner = (s: TitleStyle | undefined) => s?.template === BANNER_TEMPLATE;

/** What's showing at one moment; every part is 0 (hidden) to 1 (in place). */
export interface BannerState {
  logo: number;
  banner: number;
  text: number;
  /** Position of the sheen sweeping across the banner (0–1 of its width), or null. */
  sheen: number | null;
}

export const BANNER_HOLD: BannerState = { logo: 1, banner: 1, text: 1, sheen: null };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Progress through [a, b] of `u`, 0–1. */
const span = (u: number, a: number, b: number) => clamp01((u - a) / (b - a));

/** Intro and outro lengths for a banner `durUs` long (both shrink to fit short clips). */
export function bannerTiming(durUs: Us): { inUs: Us; outUs: Us } {
  const k = Math.min(1, durUs / (BANNER_IN_US + BANNER_OUT_US));
  return { inUs: BANNER_IN_US * k, outUs: BANNER_OUT_US * k };
}

/** The banner `t` µs into a span `durUs` long. */
export function bannerStateAt(t: Us, durUs: Us): BannerState {
  const { inUs, outUs } = bannerTiming(durUs);
  if (t < 0 || t >= durUs) return { logo: 0, banner: 0, text: 0, sheen: null };
  if (t < inUs) {
    const u = t / inUs;
    const sheen = span(u, 0.62, 1);
    return {
      logo: span(u, 0, 0.42),
      banner: span(u, 0.22, 0.7),
      text: span(u, 0.5, 0.9),
      sheen: sheen > 0 && sheen < 1 ? sheen : null,
    };
  }
  if (t >= durUs - outUs) {
    const u = (t - (durUs - outUs)) / outUs;
    return {
      text: 1 - span(u, 0, 0.4),
      banner: 1 - span(u, 0.2, 0.75),
      logo: 1 - span(u, 0.55, 1),
      sheen: null,
    };
  }
  return BANNER_HOLD;
}

/**
 * How a banner's frames split for export: frames [0, inCount) animate in, [inCount, outStart)
 * hold still, [outStart, total) animate out. Frame k shows the moment k frames in.
 */
export function bannerFrames(durUs: Us, fps: Rational) {
  const frame = (fps.den * 1e6) / fps.num;
  const total = Math.max(1, Math.round(durUs / frame));
  const { inUs, outUs } = bannerTiming(durUs);
  const inCount = Math.min(total, Math.ceil(inUs / frame - 1e-9));
  const outStart = Math.max(inCount, Math.floor((durUs - outUs) / frame + 1e-9));
  return { frame, total, inCount, outStart: Math.min(outStart, total) };
}
