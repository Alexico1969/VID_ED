/**
 * Animated text effects: a title that arrives, sits, and leaves with an animation (space
 * themed, in the colours of F0rced Entry or Slyce Alliance). This module is the timing, shared by the preview and the exporter; the
 * renderer draws each frame (`lib/textFxRaster.ts`).
 *
 * Everything counts in frames of the sequence from the title's start, so the preview shows
 * exactly the frames the export renders: the intro, a hold that repeats every `loop` frames
 * (e.g. a blinking cursor; 1 when it stands still), and the outro.
 */
import type { Rational } from './media';
import type { LogoBrand, TextFxTemplate, TitleStyle, Us } from './timeline';

export interface TextFxDef {
  label: string;
  hint: string;
  /** Default text colour. */
  color: string;
  /** Intro length for a text of `chars` characters, and the outro length. */
  inUs(chars: number): Us;
  outUs: Us;
  /** Length of the hold's repeating movement (0: it stands still). */
  loopUs: Us;
}

const S = 1_000_000;
/** `base` seconds plus `per` seconds a character, up to `max`. */
const typed = (base: number, per: number, max: number) => (chars: number) =>
  Math.round(Math.min(max, base + per * chars) * S);

export const TEXT_FX: Readonly<Record<TextFxTemplate, TextFxDef>> = {
  'fx-terminal': {
    label: 'Terminal',
    hint: 'Typed out on a monitor with a blinking block cursor; the screen switches off at the end.',
    color: '#ff7a45',
    inUs: typed(0.7, 0.065, 4),
    outUs: 0.5 * S,
    loopUs: 2 * S,
  },
  'fx-decrypt': {
    label: 'Decrypt',
    hint: 'Scrambled characters are cracked one by one until the text is readable.',
    color: '#f3ebdb',
    inUs: typed(1, 0.05, 3),
    outUs: 0.7 * S,
    loopUs: 2 * S,
  },
  'fx-lock': {
    label: 'Target lock',
    hint: 'Targeting brackets swing in and lock onto the text.',
    color: '#f3ebdb',
    inUs: () => 1.4 * S,
    outUs: 0.6 * S,
    loopUs: 2 * S,
  },
  'fx-torch': {
    label: 'Torch cut',
    hint: 'A cutting torch burns out each letter, which glows and cools.',
    color: '#f3ebdb',
    inUs: typed(1.5, 0.05, 3.5),
    outUs: 0.8 * S,
    loopUs: 0,
  },
  'fx-warp': {
    label: 'Warp in',
    hint: 'The letters drop out of warp in a burst of star streaks, and warp off at the end.',
    color: '#f3ebdb',
    inUs: () => 1.4 * S,
    outUs: 0.7 * S,
    loopUs: 0,
  },
};

/** What differs in Slyce Alliance's version of an effect. */
const SLYCE_FX: Readonly<Record<TextFxTemplate, Partial<TextFxDef>>> = {
  'fx-terminal': { color: '#a3a8ff' },
  'fx-decrypt': { color: '#eef0f6' },
  'fx-lock': { color: '#eef0f6' },
  'fx-torch': {
    label: 'Laser cut',
    hint: 'A mining laser cuts out each letter, which glows and cools.',
    color: '#eef0f6',
  },
  'fx-warp': { color: '#eef0f6' },
};

/** An effect as `brand` has it. */
export const textFxInfo = (id: TextFxTemplate, brand?: LogoBrand): TextFxDef =>
  brand === 'slyce-alliance' ? { ...TEXT_FX[id], ...SLYCE_FX[id] } : TEXT_FX[id];

export const isTextFxTemplate = (v: unknown): v is TextFxTemplate =>
  typeof v === 'string' && Object.hasOwn(TEXT_FX, v);

/** The effect of a title, or undefined for plain titles and banners. */
export const textFxDef = (s: TitleStyle | undefined): TextFxDef | undefined =>
  isTextFxTemplate(s?.template) ? textFxInfo(s.template, s.brand) : undefined;

export interface TextFxFrames {
  /** Length of a frame. */
  frame: number;
  total: number;
  /** Frames [0, inCount) arrive, [inCount, outStart) hold, [outStart, total) leave. */
  inCount: number;
  outStart: number;
  /** The hold repeats every `loop` frames. */
  loop: number;
}

/** How a title's frames split up; the animations are squeezed to fit short clips. */
export function textFxFrames(style: TitleStyle, durUs: Us, fps: Rational): TextFxFrames {
  const def = textFxDef(style)!;
  const frame = (fps.den * 1e6) / fps.num;
  const total = Math.max(1, Math.round(durUs / frame));
  const inUs = def.inUs([...style.text.replace(/\s/g, '')].length);
  const k = Math.min(1, durUs / (inUs + def.outUs));
  const inCount = Math.min(total, Math.round((inUs * k) / frame));
  const outStart = Math.max(inCount, total - Math.round((def.outUs * k) / frame));
  return { frame, total, inCount, outStart, loop: Math.max(1, Math.round(def.loopUs / frame)) };
}

/** One frame of an effect: `u` runs 0–1 through the part it's in (through the loop in the hold). */
export interface TextFxMoment {
  part: 'in' | 'hold' | 'out';
  u: number;
  /** Seconds since the part began. */
  t: number;
}

/** What frame `k` of the title shows. */
export function textFxAt(k: number, f: TextFxFrames): TextFxMoment {
  const at = (part: TextFxMoment['part'], i: number, n: number) => ({
    part,
    u: i / n,
    t: (i * f.frame) / 1e6,
  });
  if (k < f.inCount) return at('in', Math.max(0, k), f.inCount);
  if (k < f.outStart) return at('hold', (k - f.inCount) % f.loop, f.loop);
  return at('out', Math.min(k, f.total - 1) - f.outStart, Math.max(1, f.total - f.outStart));
}
