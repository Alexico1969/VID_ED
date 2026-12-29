/**
 * The groups VideoEd ships branded material for besides Molloy: logo transitions, text effects
 * and blocks each come in both looks. How a look is drawn is in the renderer (`lib/fxPalette.ts`).
 */
import type { LogoBrand } from './timeline';

export const BRANDS: Readonly<Record<LogoBrand, { label: string; short: string }>> = {
  'forced-entry': { label: 'F0rced Entry', short: 'F0rced' },
  'slyce-alliance': { label: 'Slyce Alliance', short: 'Slyce' },
};

export const BRAND_IDS = Object.keys(BRANDS) as LogoBrand[];

export const isLogoBrand = (v: unknown): v is LogoBrand =>
  typeof v === 'string' && Object.hasOwn(BRANDS, v);
