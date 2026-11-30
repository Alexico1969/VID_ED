import {
  frameTime,
  LOGO_HEIGHT,
  logoFrames,
  logoProgress,
  logoSpans,
  logoStateAt,
  type LogoState,
} from '@shared/logoTransition';
import type { Timeline } from '@shared/timeline';
import logoUrl from '../assets/logo-transition.png';

export { logoUrl };

let logo: HTMLImageElement | null = null;
let loaded: Promise<HTMLImageElement> | null = null;
const waiting = new Set<() => void>();

/** The logo image once it has loaded (null until then; `onLoad` runs when it arrives). */
export function logoImage(onLoad?: () => void): HTMLImageElement | null {
  if (logo?.complete && logo.naturalWidth > 0) return logo;
  if (onLoad) waiting.add(onLoad);
  void loadLogo();
  return null;
}

export function loadLogo(): Promise<HTMLImageElement> {
  loaded ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      logo = img;
      for (const fn of waiting) fn();
      waiting.clear();
      resolve(img);
    };
    img.onerror = () => {
      loaded = null;
      reject(new Error('The transition logo could not be loaded'));
    };
    img.src = logoUrl;
  });
  return loaded;
}

/** Draws one moment of the logo transition over whatever is already on `ctx` (W×H). */
export function drawLogo(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  W: number,
  H: number,
  s: LogoState,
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
  const img = await loadLogo();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const out: Record<string, { first: number; frames: Uint8Array[] }> = {};
  for (const span of spans) {
    const { first, count } = logoFrames(span, tl.fps);
    const frames: Uint8Array[] = [];
    for (let k = first; k < first + count; k++) {
      ctx.clearRect(0, 0, width, height);
      drawLogo(ctx, img, width, height, logoStateAt(logoProgress(span, frameTime(k, tl.fps))));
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
