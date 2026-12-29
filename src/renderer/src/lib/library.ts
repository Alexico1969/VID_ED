/**
 * The presets behind the left-hand tool rail: text styles, transitions, filters, speed and
 * audio levels. Everything here is pure; applying a preset is one timeline edit (one undo step).
 */
import { BANNERS } from '@shared/banner';
import { blockTextColor, BLOCK_STYLES } from '@shared/block';
import { BRANDS } from '@shared/brand';
import { textFxInfo } from '@shared/textFx';
import { MIN_DB, NEUTRAL_COLOR } from '@shared/effects';
import type {
  BlockStyle,
  Clip,
  ClipColor,
  LogoBrand,
  TextFxTemplate,
  Timeline,
  TitleStyle,
} from '@shared/timeline';
import { clipsOnTrack, setSpeed, updateClip } from '../timeline/ops';

export type LibraryTab =
  'media' | 'text' | 'blocks' | 'transitions' | 'filters' | 'key' | 'speed' | 'audio';

export const LIBRARY_TABS: ReadonlyArray<{ id: LibraryTab; label: string }> = [
  { id: 'media', label: 'Media' },
  { id: 'text', label: 'Text' },
  { id: 'blocks', label: 'Blocks' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'filters', label: 'Filters' },
  { id: 'key', label: 'Chroma key' },
  { id: 'speed', label: 'Speed' },
  { id: 'audio', label: 'Audio' },
];

// --- Text ------------------------------------------------------------------------------------

export interface TextPreset {
  id: string;
  label: string;
  style: Partial<TitleStyle> & { text: string };
  /** Shown on hover. */
  hint?: string;
  /** Heading it's listed under. */
  group: string;
}

/** Ids and saved looks of the first brand (F0rced Entry) carry no brand. */
const branded = (brand: LogoBrand) => (brand === 'forced-entry' ? {} : { brand });
const idFor = (id: string, brand: LogoBrand) => (brand === 'forced-entry' ? id : `${id}-${brand}`);

function textFx(
  template: TextFxTemplate,
  text: string,
  size: number,
  brand: LogoBrand = 'forced-entry',
): TextPreset {
  const { label, hint, color } = textFxInfo(template, brand);
  return {
    id: idFor(template, brand),
    label,
    hint,
    group: BRANDS[brand].label,
    style: { text, size, color, position: 'center', bold: true, template, ...branded(brand) },
  };
}

export const TEXT_PRESETS: readonly TextPreset[] = [
  {
    id: 'molloy-banner',
    label: 'Molloy banner',
    group: 'Molloy',
    style: {
      text: 'Name Surname\nComputer Science',
      size: 0.05,
      color: BANNERS['molloy-banner'].text,
      position: 'lower-third',
      bold: true,
      template: 'molloy-banner',
    },
  },
  {
    id: 'forced-entry-banner',
    label: 'F0rced banner',
    group: BRANDS['forced-entry'].label,
    style: {
      text: 'Pilot Name\nF0rced Entry',
      size: 0.05,
      color: BANNERS['forced-entry-banner'].text,
      position: 'lower-third',
      bold: true,
      template: 'forced-entry-banner',
    },
  },
  textFx('fx-terminal', 'INCOMING TRANSMISSION', 0.06),
  textFx('fx-decrypt', 'ACCESS GRANTED', 0.1),
  textFx('fx-lock', 'TARGET LOCKED', 0.09),
  textFx('fx-torch', 'F0RCED ENTRY', 0.13),
  textFx('fx-warp', 'ENTERING WARP', 0.11),
  {
    id: 'slyce-alliance-banner',
    label: 'Slyce banner',
    group: BRANDS['slyce-alliance'].label,
    style: {
      text: 'Pilot Name\nSlyce Alliance',
      size: 0.05,
      color: BANNERS['slyce-alliance-banner'].text,
      position: 'lower-third',
      bold: true,
      template: 'slyce-alliance-banner',
    },
  },
  textFx('fx-terminal', 'INCOMING TRANSMISSION', 0.06, 'slyce-alliance'),
  textFx('fx-decrypt', 'ACCESS GRANTED', 0.1, 'slyce-alliance'),
  textFx('fx-lock', 'TARGET LOCKED', 0.09, 'slyce-alliance'),
  textFx('fx-torch', 'SLYCE ALLIANCE', 0.13, 'slyce-alliance'),
  textFx('fx-warp', 'ENTERING WARP', 0.11, 'slyce-alliance'),
  {
    id: 'title',
    label: 'Title',
    group: 'Plain',
    style: { text: 'Title', size: 0.09, position: 'center' },
  },
  {
    id: 'headline',
    label: 'Headline',
    group: 'Plain',
    style: { text: 'BIG NEWS', size: 0.16, position: 'center', bold: true },
  },
  {
    id: 'lower-third',
    label: 'Lower third',
    group: 'Plain',
    style: { text: 'Name Surname', size: 0.055, position: 'lower-third', background: true },
  },
  {
    id: 'subtitle',
    label: 'Subtitle',
    group: 'Plain',
    style: {
      text: 'Subtitle text',
      size: 0.045,
      position: 'lower-third',
      bold: false,
      background: true,
    },
  },
  {
    id: 'top-caption',
    label: 'Top caption',
    group: 'Plain',
    style: { text: 'Caption', size: 0.05, position: 'top', background: true },
  },
  {
    id: 'callout',
    label: 'Callout',
    group: 'Plain',
    style: { text: 'Look!', size: 0.12, position: 'center', color: '#ffd400' },
  },
  {
    id: 'chapter',
    label: 'Chapter',
    group: 'Plain',
    style: { text: 'Chapter One', size: 0.07, position: 'top', bold: false },
  },
  {
    id: 'end',
    label: 'The End',
    group: 'Plain',
    style: { text: 'The End', size: 0.11, position: 'center', bold: false },
  },
];

// --- Blocks ----------------------------------------------------------------------------------

function block(
  style: BlockStyle,
  text: string,
  w: number,
  h: number,
  {
    id = style as string,
    label = BLOCK_STYLES[style].label,
    brand = 'forced-entry' as LogoBrand,
  } = {},
): TextPreset {
  const { hint } = BLOCK_STYLES[style];
  return {
    id: idFor(`block-${id}`, brand),
    label,
    hint,
    group: BRANDS[brand].label,
    style: {
      text,
      size: 0.05,
      color: blockTextColor(style, brand),
      bold: true,
      ...branded(brand),
      block: { style, x: (1 - w) / 2, y: (1 - h) / 2, w, h },
    },
  };
}

/** Solid rectangles that hide part of the picture. */
export const BLOCK_PRESETS: readonly TextPreset[] = [
  block('steel', '', 0.3, 0.2),
  block('hazard', 'RESTRICTED', 0.3, 0.2),
  block('classified', 'CLASSIFIED', 0.3, 0.12, { label: 'Classified' }),
  block('classified', 'F0RCED ENTRY IS RECRUITING', 0.64, 0.12, {
    id: 'recruiting',
    label: 'Recruiting',
  }),
  block('emblem', '', 0.24, 0.3),
  block('blackout', '', 0.3, 0.12),
  block('steel', '', 0.3, 0.2, { brand: 'slyce-alliance' }),
  block('hazard', 'RESTRICTED', 0.3, 0.2, { brand: 'slyce-alliance' }),
  block('classified', 'CLASSIFIED', 0.3, 0.12, { label: 'Classified', brand: 'slyce-alliance' }),
  block('classified', 'SLYCE ALLIANCE IS RECRUITING', 0.66, 0.12, {
    id: 'recruiting',
    label: 'Recruiting',
    brand: 'slyce-alliance',
  }),
  block('emblem', '', 0.24, 0.3, { brand: 'slyce-alliance' }),
  block('emblem', '', 0.5, 0.24, { id: 'logo', label: 'Full logo', brand: 'slyce-alliance' }),
  block('blackout', '', 0.3, 0.12, { brand: 'slyce-alliance' }),
];

// --- Clip effects ----------------------------------------------------------------------------

/** What an effect needs to know beyond the timeline. */
export interface EffectContext {
  /** Whether the clip carries sound (video clips depend on their media). */
  hasAudio(clip: Clip): boolean;
}

/** For cut-based transitions dropped on a clip: the cut at its start or its end. */
export type Side = 'start' | 'end';

/** Tabs whose presets change existing clips. */
export type EffectTab = Exclude<LibraryTab, 'media' | 'text' | 'blocks' | 'key'>;

export interface ClipEffect {
  id: string;
  tab: EffectTab;
  label: string;
  hint: string;
  /** Heading it's listed under, in tabs that have them. */
  group?: string;
  /** Filters: the colour they set (also used for the tile's preview). */
  color?: ClipColor;
  /** Speed presets. */
  speed?: number;
  /** Stinger transitions: the stinger id. */
  stinger?: string;
  /** Logo transitions: whose logo. */
  brand?: LogoBrand | 'molloy';
  /** Transitions that act on a cut between two clips rather than on one clip. */
  cut?: boolean;
  accepts(clip: Clip, tl: Timeline, ctx: EffectContext): boolean;
  apply(tl: Timeline, clip: Clip, side: Side | undefined, ctx: EffectContext): Timeline;
}

const S = 1_000_000;

/** Clips touching `clip` on its track: the one ending where it starts and the one starting where it ends. */
export function neighbours(tl: Timeline, clip: Clip): { prev?: Clip; next?: Clip } {
  const lane = clipsOnTrack(tl, clip.trackId);
  return {
    prev: lane.find((c) => c.start + c.duration === clip.start),
    next: lane.find((c) => c.start === clip.start + clip.duration),
  };
}

/**
 * The cut a transition goes on: the requested side if there is a clip there, otherwise
 * the start if possible, else the end. Returns the clips either side of it.
 */
export function cutFor(tl: Timeline, clip: Clip, side?: Side): { out: Clip; in: Clip } | undefined {
  const { prev, next } = neighbours(tl, clip);
  const atStart = prev ? { out: prev, in: clip } : undefined;
  const atEnd = next ? { out: clip, in: next } : undefined;
  if (side === 'end') return atEnd ?? atStart;
  return atStart ?? atEnd;
}

const visual = (c: Clip) => c.kind !== 'audio';
const timed = (c: Clip) => c.sourceDuration !== null;

function crossfade(seconds: number): ClipEffect {
  return {
    id: `crossfade-${seconds}`,
    tab: 'transitions',
    label: `Crossfade ${seconds} s`,
    group: 'Basic',
    hint: 'Blends one clip into the next across the cut (picture and sound).',
    cut: true,
    accepts: (c, tl) => !!cutFor(tl, c),
    apply(tl, c, side) {
      const cut = cutFor(tl, c, side);
      return cut ? updateClip(tl, cut.in.id, { transitionInUs: seconds * S }) : tl;
    },
  };
}

/**
 * The logo transition goes on a cut (on the incoming clip), or on the clip's own start when
 * nothing touches it there: it needs no media beyond the cut, so it also works as an intro.
 */
function logo(seconds: number, brand: LogoBrand | 'molloy' = 'molloy'): ClipEffect {
  const molloy = brand === 'molloy';
  const names = molloy ? { label: 'Molloy', short: 'Logo' } : BRANDS[brand];
  return {
    id: molloy ? `logo-${seconds}` : `logo-${brand}-${seconds}`,
    tab: 'transitions',
    label: `${names.short} ${seconds} s`,
    group: names.label,
    hint: `The ${names.label} logo zooms in over the cut, dipping through black (replaces a crossfade).`,
    cut: true,
    brand,
    accepts: visual,
    apply(tl, c, side) {
      const target = cutFor(tl, c, side)?.in ?? c;
      return updateClip(tl, target.id, { logoInUs: seconds * S, logoBrand: brand });
    },
  };
}

/** A stinger (pre-rendered 3D clip) over the cut, or over the clip's own start when nothing touches it. */
function stinger(id: string, group: string, label: string, hint: string): ClipEffect {
  return {
    id: `stinger-${id}`,
    tab: 'transitions',
    label,
    group,
    hint: `${hint} (replaces other transitions).`,
    cut: true,
    stinger: id,
    accepts: visual,
    apply(tl, c, side) {
      const target = cutFor(tl, c, side)?.in ?? c;
      return updateClip(tl, target.id, { stinger: id });
    },
  };
}

function fade(id: string, label: string, hint: string, inS: number, outS: number): ClipEffect {
  return {
    id,
    tab: 'transitions',
    label,
    group: 'Basic',
    hint,
    accepts: () => true,
    apply: (tl, c) =>
      updateClip(tl, c.id, {
        ...(inS ? { fadeInUs: inS * S } : {}),
        ...(outS ? { fadeOutUs: outS * S } : {}),
      }),
  };
}

function filter(id: string, label: string, hint: string, color: Partial<ClipColor>): ClipEffect {
  const full: ClipColor = { ...NEUTRAL_COLOR, ...color };
  return {
    id: `filter-${id}`,
    tab: 'filters',
    label,
    hint,
    color: full,
    accepts: visual,
    apply: (tl, c) => updateClip(tl, c.id, { color: full }),
  };
}

function speed(s: number): ClipEffect {
  return {
    id: `speed-${s}`,
    tab: 'speed',
    label: `${s}×`,
    hint:
      s < 1
        ? 'Slow motion: the clip gets longer (up to the next clip).'
        : s > 1
          ? 'Fast forward: the clip gets shorter.'
          : 'Normal speed.',
    speed: s,
    accepts: timed,
    apply: (tl, c) => setSpeed(tl, c.id, s),
  };
}

function level(id: string, label: string, hint: string, gainDb: number): ClipEffect {
  return {
    id: `audio-${id}`,
    tab: 'audio',
    label,
    hint,
    accepts: (c, _tl, ctx) => ctx.hasAudio(c),
    apply: (tl, c) => updateClip(tl, c.id, { gainDb, keyframes: [] }),
  };
}

export const CLIP_EFFECTS: readonly ClipEffect[] = [
  // Transitions
  crossfade(0.5),
  crossfade(1),
  crossfade(2),
  stinger(
    'molloy-3d',
    'Molloy',
    '3D logo',
    'The 3D Molloy logo flies in, holds, and rushes the camera to hide the cut, with sound',
  ),
  logo(1),
  logo(2),
  stinger(
    'forced-entry-3d',
    BRANDS['forced-entry'].label,
    'F0rced 3D',
    'The F0rced Entry flame spins in, the swords slam together, and the burning flame rushes the camera to hide the cut, with sound',
  ),
  logo(1, 'forced-entry'),
  logo(2, 'forced-entry'),
  stinger(
    'slyce-alliance-3d',
    BRANDS['slyce-alliance'].label,
    'Slyce 3D',
    'The two halves of the Slyce Alliance S spin in from either side, lock together, and rush the camera to hide the cut, with sound',
  ),
  logo(1, 'slyce-alliance'),
  logo(2, 'slyce-alliance'),
  {
    id: 'dip-black',
    tab: 'transitions',
    label: 'Dip to black',
    group: 'Basic',
    hint: 'Fades out to black, then fades the next clip in (1 s in total).',
    cut: true,
    accepts: (c, tl) => !!cutFor(tl, c),
    apply(tl, c, side) {
      const cut = cutFor(tl, c, side);
      if (!cut) return tl;
      const t = updateClip(tl, cut.out.id, { fadeOutUs: 0.5 * S });
      return updateClip(t, cut.in.id, { fadeInUs: 0.5 * S });
    },
  },
  fade('fade-in', 'Fade in', 'Fades in from black (and up from silence) over 1 s.', 1, 0),
  fade('fade-out', 'Fade out', 'Fades out to black (and down to silence) over 1 s.', 0, 1),
  fade('fade-in-out', 'Fade in & out', 'Half-second fades at both ends.', 0.5, 0.5),
  {
    id: 'no-transition',
    tab: 'transitions',
    label: 'Remove',
    group: 'Basic',
    hint: 'Clears the clip’s fades, crossfade and logo transitions.',
    accepts: (c) => !!(c.fadeInUs || c.fadeOutUs || c.transitionInUs || c.logoInUs || c.stinger),
    apply: (tl, c) =>
      updateClip(tl, c.id, {
        fadeInUs: 0,
        fadeOutUs: 0,
        transitionInUs: 0,
        logoInUs: 0,
        stinger: '',
      }),
  },

  // Filters
  filter('none', 'Original', 'Removes colour adjustments.', {}),
  filter('bw', 'Black & white', 'Greyscale with a touch more contrast.', {
    saturation: 0,
    contrast: 1.1,
  }),
  filter('noir', 'Noir', 'Hard, dark black and white.', {
    saturation: 0,
    contrast: 1.5,
    brightness: 0.9,
  }),
  filter('vivid', 'Vivid', 'Richer colour and punch.', { saturation: 1.45, contrast: 1.1 }),
  filter('warm', 'Warm', 'Golden, sunny tones.', { sepia: 0.3, saturation: 1.2 }),
  filter('vintage', 'Vintage', 'Soft, aged film look.', {
    sepia: 0.5,
    contrast: 0.9,
    brightness: 1.05,
    saturation: 0.9,
  }),
  filter('sepia', 'Sepia', 'Old photograph toning.', { sepia: 1 }),
  filter('faded', 'Faded', 'Low contrast, washed out.', {
    contrast: 0.75,
    brightness: 1.1,
    saturation: 0.8,
  }),
  filter('bright', 'Bright', 'Lifts the whole picture.', { brightness: 1.2, contrast: 1.05 }),
  filter('moody', 'Moody', 'Darker and desaturated.', {
    brightness: 0.85,
    contrast: 1.2,
    saturation: 0.75,
  }),
  filter('dream', 'Dreamy', 'Soft and pastel.', {
    brightness: 1.1,
    contrast: 0.85,
    saturation: 1.2,
    hue: -10,
  }),

  // Speed
  ...[0.25, 0.5, 0.75, 1, 1.5, 2, 4].map(speed),

  // Audio
  level('mute', 'Mute', 'Silences the clip (replaces volume keyframes).', MIN_DB),
  level('quiet', '−12 dB', 'Much quieter, e.g. background music (replaces keyframes).', -12),
  level('softer', '−6 dB', 'Half as loud (replaces keyframes).', -6),
  level('normal', '0 dB', 'Original level (replaces keyframes).', 0),
  level('louder', '+6 dB', 'Twice as loud (replaces keyframes).', 6),
];

/** Presets by heading, in order of first appearance; one unnamed group where there are none. */
export function grouped<T extends { group?: string }>(items: readonly T[]) {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const key = item.group ?? '';
    out.set(key, [...(out.get(key) ?? []), item]);
  }
  return [...out];
}

export const effectById = (id: string) => CLIP_EFFECTS.find((e) => e.id === id);
export const textPresetById = (id: string) =>
  [...TEXT_PRESETS, ...BLOCK_PRESETS].find((p) => p.id === id);

/**
 * Applies an effect to several clips as one edit. Clips it doesn't suit are skipped; returns
 * how many it applied to (0 leaves the timeline unchanged).
 */
export function applyEffect(
  tl: Timeline,
  effect: ClipEffect,
  ids: readonly string[],
  ctx: EffectContext,
  side?: Side,
): { timeline: Timeline; applied: number } {
  let next = tl;
  let applied = 0;
  for (const id of ids) {
    const clip = next.clips.find((c) => c.id === id);
    // Blocks must stay solid and in place, so transitions don't apply to them.
    if (clip?.title?.block && effect.tab === 'transitions') continue;
    if (!clip || !effect.accepts(clip, next, ctx)) continue;
    next = effect.apply(next, clip, side, ctx);
    applied++;
  }
  return { timeline: next, applied };
}
