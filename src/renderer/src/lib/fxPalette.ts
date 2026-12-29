import type { LogoBrand } from '@shared/timeline';

/** "r, g, b", for colours used at varying opacity. */
type Rgb = string;

/** Every colour the text effects and blocks use besides the text's own. */
export interface FxPalette {
  /** Lines, brackets and outlines; and its lighter shade. */
  accent: string;
  accentSoft: string;
  /** Light: flashes, halos and the palest tint. */
  flash: Rgb;
  halo: Rgb;
  head: string;
  pale: string;
  /** Terminal: screen, title bar, unlit lamps, lit lamp, the tube switching on. */
  screen: string;
  bar: string;
  lampOff: string;
  lamp: string;
  tube: Rgb;
  /** Torch: white-hot, hot, cooling, burnt; its line, halo and tip. */
  whiteHot: string;
  hot: string;
  burning: string;
  burnt: string;
  heat: Rgb;
  line: string;
  lineHalo: Rgb;
  tip: string;
  tipHalo: Rgb;
  /** Spark colour for `u` from 1 (new) to 0 (gone). */
  spark(u: number): Rgb;
  /** Warp: pale and coloured star streaks, and the flare from its middle outwards. */
  star: Rgb;
  starTint: Rgb;
  flare: readonly [Rgb, Rgb, Rgb];
  /** Blocks: warning stripes, dark edge, faint scan lines, the glow behind the emblem. */
  stripe: string;
  edge: string;
  scan: string;
  emblemGlow: readonly [string, string];
}

const mix = (a: number, b: number, u: number) => Math.round(a + (b - a) * u);

const PALETTES: Readonly<Record<LogoBrand, FxPalette>> = {
  // Fire: red, orange, ivory.
  'forced-entry': {
    accent: '#d8200f',
    accentSoft: '#ff8a5c',
    flash: '255, 90, 40',
    halo: '255, 40, 16',
    head: '#ff5a28',
    pale: '#ffd9c0',
    screen: 'rgba(14, 5, 4, 0.93)',
    bar: 'rgba(150, 18, 10, 0.85)',
    lampOff: 'rgba(20, 4, 3, 0.7)',
    lamp: '#ffd9c8',
    tube: '255, 236, 220',
    whiteHot: '#fff3d8',
    hot: '#ff8a24',
    burning: '#ffb050',
    burnt: '#d83008',
    heat: '255, 100, 20',
    line: '#ff7a1c',
    lineHalo: '255, 70, 10',
    tip: '#fffaf0',
    tipHalo: '255, 220, 150',
    spark: (u) => `255, ${mix(80, 230, u)}, ${Math.round(150 * u * u)}`,
    star: '255, 238, 222',
    starTint: '255, 74, 34',
    flare: ['255, 246, 232', '255, 120, 60', '255, 40, 10'],
    stripe: '#c21d0e',
    edge: '#8d170c',
    scan: 'rgba(216, 32, 15, 0.05)',
    emblemGlow: ['rgba(190, 24, 10, 0.6)', 'rgba(120, 8, 4, 0)'],
  },
  // Plasma: the logo's indigo and silver, with the gold of its ship for warnings.
  'slyce-alliance': {
    accent: '#6b64f2',
    accentSoft: '#a9a6ff',
    flash: '120, 116, 255',
    halo: '92, 84, 255',
    head: '#7f7aff',
    pale: '#e4e6ff',
    screen: 'rgba(6, 7, 16, 0.93)',
    bar: 'rgba(54, 48, 140, 0.9)',
    lampOff: 'rgba(6, 6, 20, 0.7)',
    lamp: '#e4e6ff',
    tube: '228, 232, 255',
    whiteHot: '#ffffff',
    hot: '#8f8cff',
    burning: '#b9c0ff',
    burnt: '#3a2fb0',
    heat: '104, 98, 255',
    line: '#7a74ff',
    lineHalo: '84, 70, 255',
    tip: '#ffffff',
    tipHalo: '190, 200, 255',
    spark: (u) => `${mix(80, 225, u * u)}, ${mix(76, 230, u)}, 255`,
    star: '228, 234, 255',
    starTint: '104, 96, 255',
    flare: ['240, 243, 255', '120, 118, 255', '70, 50, 255'],
    stripe: '#d09a2e',
    edge: '#4540a8',
    scan: 'rgba(120, 116, 255, 0.06)',
    emblemGlow: ['rgba(74, 66, 200, 0.55)', 'rgba(30, 26, 110, 0)'],
  },
};

/** The colours of a look (absent = F0rced Entry, the first one). */
export const fxPalette = (brand: LogoBrand | undefined): FxPalette =>
  PALETTES[brand ?? 'forced-entry'];
