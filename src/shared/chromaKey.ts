/**
 * Chroma key: makes one colour of a clip see-through so the tracks below show through it.
 *
 * The preview keys each frame on the CPU with exactly the maths of FFmpeg's `colorkey`
 * (distance in RGB) and `despill` filters, which the exporter uses, so both agree. RGB distance
 * also keys neutral colours such as black, which a UV-only chroma key can't.
 */
import { clamp } from './effects';

export interface ChromaKey {
  /** The colour made transparent, "#rrggbb". */
  color: string;
  /** Tolerance: colours within this distance (0–1, RGB) become transparent. */
  similarity: number;
  /** Edge softness: how far beyond the tolerance alpha ramps back to opaque (0–1). */
  blend: number;
  /** Spill removal 0–1: pulls the key colour's tint out of what's kept (green/blue keys). */
  spill: number;
}

export const MIN_SIMILARITY = 0.01;
export const MAX_BLEND = 0.5;

export const DEFAULT_KEY: ChromaKey = {
  color: '#00b140',
  similarity: 0.25,
  blend: 0.08,
  spill: 0.5,
};

export const isHexColor = (c: unknown): c is string =>
  typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

/** Clamps every field into range (and lower-cases the colour). */
export function normalizeKey(k: ChromaKey): ChromaKey {
  return {
    color: isHexColor(k.color) ? k.color.toLowerCase() : DEFAULT_KEY.color,
    similarity: clamp(k.similarity, MIN_SIMILARITY, 1),
    blend: clamp(k.blend, 0, MAX_BLEND),
    spill: clamp(k.spill, 0, 1),
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/**
 * Which channel spill removal pulls down: the key colour's dominant one when it's clearly green
 * or blue, else null (spill removal doesn't apply to black, red, grey...).
 */
export function spillChannel(hex: string): 'green' | 'blue' | null {
  const [r, g, b] = hexToRgb(hex);
  if (g > r + 24 && g >= b) return 'green';
  if (b > r + 24 && b > g) return 'blue';
  return null;
}

/** Alpha (0–255) FFmpeg's colorkey gives a pixel. */
export function keyAlpha(
  r: number,
  g: number,
  b: number,
  key: [number, number, number],
  similarity: number,
  blend: number,
): number {
  const dr = r - key[0];
  const dg = g - key[1];
  const db = b - key[2];
  const diff = Math.sqrt((dr * dr + dg * dg + db * db) / (255 * 255 * 3));
  if (blend > 0.0001) return Math.trunc(clamp((diff - similarity) / blend, 0, 1) * 255);
  return diff > similarity ? 255 : 0;
}

/**
 * Keys RGBA pixels in place, like the exporter's filters: colorkey, then despill. With `matte`,
 * the result is the alpha mask as opaque greyscale (white = kept).
 */
export function applyKey(data: Uint8ClampedArray, key: ChromaKey, matte = false): void {
  const k = hexToRgb(key.color);
  const { similarity, blend } = key;
  const channel = key.spill > 0 ? spillChannel(key.color) : null;
  const scale = -key.spill;
  const soft = blend > 0.0001;
  // Squared distance (in units of 255²·3) below which a pixel is fully keyed.
  const inner = similarity * similarity * 255 * 255 * 3;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const dr = r - k[0];
    const dg = g - k[1];
    const db = b - k[2];
    const d2 = dr * dr + dg * dg + db * db;
    let a: number;
    if (d2 <= inner) a = 0;
    else if (!soft) a = 255;
    else {
      const diff = Math.sqrt(d2 / (255 * 255 * 3));
      a = Math.trunc(Math.min(1, (diff - similarity) / blend) * 255);
    }
    a = Math.trunc((a * data[i + 3]!) / 255);
    if (matte) {
      data[i] = data[i + 1] = data[i + 2] = a;
      data[i + 3] = 255;
      continue;
    }
    data[i + 3] = a;
    if (channel && a > 0) {
      const rf = r / 255;
      const gf = g / 255;
      const bf = b / 255;
      // despill with mix=0.5, expand=0: the spill is how far the channel exceeds the others' mean.
      if (channel === 'green') {
        const spill = Math.max(gf - (rf * 0.5 + bf * 0.5), 0);
        data[i + 1] = Math.trunc(Math.max(gf + spill * scale, 0) * 255);
      } else {
        const spill = Math.max(bf - (rf * 0.5 + gf * 0.5), 0);
        data[i + 2] = Math.trunc(Math.max(bf + spill * scale, 0) * 255);
      }
    }
  }
}

/** FFmpeg filters for a key, on RGBA frames (colorkey, then despill when it applies). */
export function keyFilters(key: ChromaKey): string[] {
  const f = (v: number) => v.toFixed(6);
  const out = [
    'format=rgba',
    `colorkey=color=0x${key.color.slice(1)}:similarity=${f(key.similarity)}:blend=${f(key.blend)}`,
  ];
  const channel = key.spill > 0 ? spillChannel(key.color) : null;
  if (channel) {
    const s = f(-key.spill);
    out.push(
      `despill=type=${channel}:mix=0.5:expand=0:red=0:green=${channel === 'green' ? s : 0}:blue=${channel === 'blue' ? s : 0}:brightness=0:alpha=0`,
    );
  }
  return out;
}
