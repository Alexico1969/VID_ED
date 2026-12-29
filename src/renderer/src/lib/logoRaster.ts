import {
  frameTime,
  LOGO_HEIGHT,
  logoFrames,
  logoProgress,
  logoSpans,
  logoStateAt,
  type LogoState,
} from '@shared/logoTransition';
import type { LogoBrand, Timeline } from '@shared/timeline';
import forcedEntryUrl from '../assets/logo-forced-entry.png';
import molloyUrl from '../assets/logo-transition.png';

type Brand = LogoBrand | 'molloy';

export const LOGO_URLS: Readonly<Record<Brand, string>> = {
  molloy: molloyUrl,
  'forced-entry': forcedEntryUrl,
};

/** Light behind the logo in the transition, as "r, g, b" (the logo's own background is red). */
const GLOW: Partial<Record<Brand, string>> = { 'forced-entry': '190, 12, 6' };

const logos = new Map<Brand, HTMLImageElement>();
const loading = new Map<Brand, Promise<HTMLImageElement>>();
const waiting = new Set<() => void>();

/** A brand's logo once it has loaded (null until then; `onLoad` runs when it arrives). */
export function logoImage(brand: Brand = 'molloy', onLoad?: () => void): HTMLImageElement | null {
  const logo = logos.get(brand);
  if (logo) return logo;
  if (onLoad) waiting.add(onLoad);
  void loadLogo(brand);
  return null;
}

export function loadLogo(brand: Brand = 'molloy'): Promise<HTMLImageElement> {
  const known = loading.get(brand);
  if (known) return known;
  const loaded = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      logos.set(brand, img);
      for (const fn of waiting) fn();
      waiting.clear();
      resolve(img);
    };
    img.onerror = () => {
      loading.delete(brand);
      reject(new Error('The transition logo could not be loaded'));
    };
    img.src = LOGO_URLS[brand];
  });
  loading.set(brand, loaded);
  return loaded;
}

/** Draws one moment of the logo transition over whatever is already on `ctx` (W×H). */
export function drawLogo(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  W: number,
  H: number,
  s: LogoState,
  brand: Brand = 'molloy',
): void {
  ctx.save();
  if (s.backdrop > 0) {
    ctx.globalAlpha = s.backdrop;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
  }
  if (s.alpha > 0) {
    // Fit to LOGO_HEIGHT of the frame (or 90 % of its width for tall frames), then scale.
    const aspect = img.naturalWidth / img.naturalHeight;
    const h0 = Math.min(H * LOGO_HEIGHT, (W * 0.9) / aspect);
    const h = h0 * s.scale;
    const w = h * aspect;
    ctx.globalAlpha = s.alpha;
    const glow = GLOW[brand];
    if (glow) {
      const r = h * 0.95;
      const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, r);
      g.addColorStop(0, `rgba(${glow}, 0.75)`);
      g.addColorStop(0.45, `rgba(${glow}, 0.3)`);
      g.addColorStop(1, `rgba(${glow}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }
  ctx.restore();
}

/**
 * Every frame of every logo transition, rendered at the export size as PNGs: clip id → the
 * first sequence frame it covers and one PNG per frame from there.
 */
export async function renderLogoFrames(
  tl: Timeline,
  width: number,
  height: number,
): Promise<Record<string, { first: number; frames: Uint8Array[] }>> {
  const spans = logoSpans(tl);
  if (spans.length === 0) return {};
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const out: Record<string, { first: number; frames: Uint8Array[] }> = {};
  for (const span of spans) {
    const brand = span.clip.logoBrand;
    const img = await loadLogo(brand);
    const { first, count } = logoFrames(span, tl.fps);
    const frames: Uint8Array[] = [];
    for (let k = first; k < first + count; k++) {
      ctx.clearRect(0, 0, width, height);
      drawLogo(
        ctx,
        img,
        width,
        height,
        logoStateAt(logoProgress(span, frameTime(k, tl.fps))),
        brand,
      );
      frames.push(await png(canvas));
    }
    out[span.clip.id] = { first, frames };
  }
  return out;
}

async function png(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not render the logo'))),
      'image/png',
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
