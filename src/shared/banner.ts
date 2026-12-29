/**
 * The animated banner lower thirds: a logo pops in on a badge, a banner sweeps out from behind
 * it, and the text slides in; at the end it all plays out in reverse. There is one design per
 * brand: Molloy (light blue, dark-blue text), F0rced Entry (black steel and
 * red) and Slyce Alliance (midnight blue, indigo and silver).
 *
 * This module is the timing, shared by the preview and the exporter. The renderer draws each
 * moment (`lib/bannerRaster.ts`); for export it renders the intro and outro frames plus one
 * still for the hold in between, which FFmpeg strings back together.
 */
import type { Rational } from './media';
import type { BannerTemplate, LogoBrand, TitleStyle, Us } from './timeline';

/** Colours sampled from the school logo, plus a deep navy for readable text. */
export const BANNER_COLORS = {
  light: '#75a3b9',
  lightTop: '#bfe0ee',
  dark: '#5b7c9d',
  navy: '#1b3150',
} as const;

export interface BannerDesign {
  /** Shown as the inspector's section title. */
  label: string;
  /** Logo on the badge (absent = Molloy). */
  brand?: LogoBrand;
  /** Default text colour, and what the inspector calls it. */
  text: string;
  textLabel: string;
  /** Body gradient, top to bottom, and how strong the gloss on its upper half is (0–1). */
  bodyTop: string;
  body: string;
  gloss: number;
  /** Rule along the bottom edge, and the thin line above it. */
  rule: string;
  ruleLine: string;
  /** The two slanted bars trailing the banner's end. */
  bars: readonly [string, string];
  /** Badge: outer ring, inner ring, and the disc from its centre outwards. */
  ring: string;
  ringInner: string;
  disc: readonly [string, string];
}

export const BANNERS: Readonly<Record<BannerTemplate, BannerDesign>> = {
  'molloy-banner': {
    label: 'Molloy banner',
    text: BANNER_COLORS.navy,
    textLabel: 'School blue',
    bodyTop: BANNER_COLORS.lightTop,
    body: BANNER_COLORS.light,
    gloss: 0.22,
    rule: BANNER_COLORS.navy,
    ruleLine: BANNER_COLORS.dark,
    bars: [BANNER_COLORS.dark, BANNER_COLORS.navy],
    ring: BANNER_COLORS.navy,
    ringInner: BANNER_COLORS.light,
    disc: ['#ffffff', '#e6f0f5'],
  },
  'forced-entry-banner': {
    label: 'F0rced Entry banner',
    brand: 'forced-entry',
    text: '#f3ebdb',
    textLabel: 'Logo ivory',
    bodyTop: '#3b3537',
    body: '#141012',
    gloss: 0.07,
    rule: '#c8140f',
    ruleLine: '#5c0806',
    bars: ['#c8140f', '#6e0a08'],
    ring: '#0c0809',
    ringInner: '#c8140f',
    disc: ['#6a0705', '#120304'],
  },
  'slyce-alliance-banner': {
    label: 'Slyce Alliance banner',
    brand: 'slyce-alliance',
    text: '#eef0f6',
    textLabel: 'Logo silver',
    bodyTop: '#3a4160',
    body: '#10121f',
    gloss: 0.08,
    rule: '#5a52d6',
    ruleLine: '#a7abb8',
    bars: ['#c3c7d1', '#5a52d6'],
    ring: '#0a0b14',
    ringInner: '#c3c7d1',
    disc: ['#3b4272', '#090b16'],
  },
};

export const isBannerTemplate = (v: unknown): v is BannerTemplate =>
  typeof v === 'string' && Object.hasOwn(BANNERS, v);

/** The design of a banner title, or undefined for plain titles. */
export const bannerDesign = (s: TitleStyle | undefined): BannerDesign | undefined =>
  isBannerTemplate(s?.template) ? BANNERS[s.template] : undefined;

export const BANNER_IN_US = 1_400_000;
export const BANNER_OUT_US = 700_000;

export const isBanner = (s: TitleStyle | undefined) => !!bannerDesign(s);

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
