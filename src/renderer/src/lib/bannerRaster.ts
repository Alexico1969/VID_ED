import {
  BANNERS,
  BANNER_HOLD,
  bannerDesign,
  bannerFrames,
  bannerStateAt,
  isBanner,
  type BannerState,
} from '@shared/banner';
import { segments } from '@shared/effects';
import type { Timeline, TitleStyle, Us } from '@shared/timeline';
import { loadLogo } from './logoRaster';

/** How much longer than its text the banner is drawn. */
const BANNER_LENGTH = 1.5;

const FONT_FAMILY = '"Segoe UI", system-ui, -apple-system, sans-serif';

const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
/** Overshoots a little before settling, for the badge's pop. */
const easeOutBack = (x: number) => {
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
};

interface Layout {
  px: number;
  sub: number;
  lines: string[];
  bandH: number;
  top: number;
  cy: number;
  /** Badge centre x and radius. */
  bx: number;
  r: number;
  /** Banner left (hidden behind the badge) and full right edge (top corner). */
  x0: number;
  x1: number;
  slant: number;
  textX: number;
}

function layout(ctx: CanvasRenderingContext2D, style: TitleStyle, W: number, H: number): Layout {
  const px = Math.max(1, Math.round(style.size * H));
  const sub = Math.round(px * 0.66);
  const lines = style.text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2);
  const bandH = Math.round(lines.length > 1 ? px * 2.35 : px * 1.65);
  const cy = Math.round(H * 0.8);
  const top = cy - bandH / 2;
  const r = bandH * 0.74;
  const bx = W * 0.055 + r;
  ctx.font = `${style.bold ? 700 : 400} ${px}px ${FONT_FAMILY}`;
  let textW = lines[0] ? ctx.measureText(lines[0]).width : 0;
  if (lines[1]) {
    ctx.font = `400 ${sub}px ${FONT_FAMILY}`;
    textW = Math.max(textW, ctx.measureText(lines[1]).width);
  }
  const slant = bandH * 0.5;
  const textX = bx + r + px * 0.55;
  // Long enough for the text, then half as long again so it reads as a banner, not a label.
  const fit = Math.max(W * 0.34, textX + textW + px * 0.8 + slant) - bx;
  const x1 = Math.min(W * 0.9, bx + fit * BANNER_LENGTH);
  return { px, sub, lines, bandH, top, cy, bx, r, x0: bx, x1, slant, textX };
}

/** The banner body: a slanted-end band, as a path. */
function bandPath(ctx: CanvasRenderingContext2D, L: Layout, right: number) {
  const { x0, top, bandH, slant } = L;
  ctx.beginPath();
  ctx.moveTo(x0, top);
  ctx.lineTo(right, top);
  ctx.lineTo(right - slant, top + bandH);
  ctx.lineTo(x0, top + bandH);
  ctx.closePath();
}

/** A slanted bar the height of the band, starting at `x` (top-left corner). */
function barPath(ctx: CanvasRenderingContext2D, L: Layout, x: number, w: number) {
  ctx.beginPath();
  ctx.moveTo(x, L.top);
  ctx.lineTo(x + w, L.top);
  ctx.lineTo(x + w - L.slant, L.top + L.bandH);
  ctx.lineTo(x - L.slant, L.top + L.bandH);
  ctx.closePath();
}

/** Draws one moment of a banner title onto `ctx` (a W×H frame at sequence size). */
export function drawBanner(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement | null,
  style: TitleStyle,
  W: number,
  H: number,
  s: BannerState,
): void {
  ctx.save();
  const C = bannerDesign(style) ?? BANNERS['molloy-banner'];
  const L = layout(ctx, style, W, H);
  const reveal = easeOutCubic(s.banner);

  if (reveal > 0) {
    const right = L.x0 + (L.x1 - L.x0) * reveal;

    // Trailing accent bars ride on the banner's end.
    const gap = L.bandH * 0.1;
    ctx.fillStyle = C.bars[0];
    barPath(ctx, L, right + gap, L.bandH * 0.2);
    ctx.fill();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = C.bars[1];
    barPath(ctx, L, right + gap * 2 + L.bandH * 0.2, L.bandH * 0.1);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Body, with a soft shadow.
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = L.bandH * 0.18;
    ctx.shadowOffsetY = L.bandH * 0.06;
    bandPath(ctx, L, right);
    const g = ctx.createLinearGradient(0, L.top, 0, L.top + L.bandH);
    g.addColorStop(0, C.bodyTop);
    g.addColorStop(0.55, C.body);
    g.addColorStop(1, C.body);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    ctx.save();
    bandPath(ctx, L, right);
    ctx.clip();
    // Gloss on the upper half, and a rule along the bottom.
    ctx.fillStyle = `rgba(255, 255, 255, ${C.gloss})`;
    ctx.fillRect(L.x0, L.top, right - L.x0, L.bandH * 0.42);
    ctx.fillStyle = C.rule;
    ctx.fillRect(L.x0, L.top + L.bandH * 0.9, right - L.x0, L.bandH * 0.1);
    ctx.fillStyle = C.ruleLine;
    ctx.fillRect(L.x0, L.top + L.bandH * 0.86, right - L.x0, L.bandH * 0.04);

    if (s.sheen !== null) {
      const w = L.bandH * 0.9;
      const x = L.x0 + (right - L.x0 + w * 2) * easeInOut(s.sheen) - w;
      const sg = ctx.createLinearGradient(x - w, 0, x + w, 0);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(255,255,255,0.55)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(x - w, L.top);
      ctx.lineTo(x + w, L.top);
      ctx.lineTo(x + w - L.slant, L.top + L.bandH);
      ctx.lineTo(x - w - L.slant, L.top + L.bandH);
      ctx.fill();
    }

    // Text slides out from behind the badge.
    const ta = easeOutCubic(s.text);
    if (ta > 0 && L.lines.length > 0) {
      ctx.globalAlpha = ta;
      ctx.fillStyle = style.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const dx = (1 - ta) * -L.px * 1.2;
      const body = L.bandH * 0.88; // above the bottom rule
      if (L.lines.length === 1) {
        ctx.font = `${style.bold ? 700 : 400} ${L.px}px ${FONT_FAMILY}`;
        ctx.fillText(L.lines[0]!, L.textX + dx, L.top + body / 2);
      } else {
        const gapY = L.px * 0.1;
        const block = L.px + gapY + L.sub;
        const y0 = L.top + (body - block) / 2;
        ctx.font = `${style.bold ? 700 : 400} ${L.px}px ${FONT_FAMILY}`;
        ctx.fillText(L.lines[0]!, L.textX + dx, y0 + L.px / 2);
        ctx.font = `400 ${L.sub}px ${FONT_FAMILY}`;
        ctx.fillText(L.lines[1]!, L.textX + dx * 1.3, y0 + L.px + gapY + L.sub / 2);
      }
    }
    ctx.restore();
  }

  // The badge: a disc in two rings with the logo; it pops in with a little spin.
  if (s.logo > 0) {
    const k = easeOutBack(s.logo);
    const turn = (1 - easeOutCubic(s.logo)) * -Math.PI * 0.6;
    ctx.save();
    ctx.translate(L.bx, L.cy);
    ctx.rotate(turn);
    ctx.scale(k, k);
    ctx.globalAlpha = Math.min(1, s.logo * 3);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = L.r * 0.25;
    ctx.shadowOffsetY = L.r * 0.06;
    ctx.beginPath();
    ctx.arc(0, 0, L.r, 0, Math.PI * 2);
    ctx.fillStyle = C.ring;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.arc(0, 0, L.r * 0.9, 0, Math.PI * 2);
    ctx.fillStyle = C.ringInner;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, L.r * 0.82, 0, Math.PI * 2);
    const dg = ctx.createRadialGradient(0, -L.r * 0.3, L.r * 0.1, 0, 0, L.r * 0.82);
    dg.addColorStop(0, C.disc[0]);
    dg.addColorStop(1, C.disc[1]);
    ctx.fillStyle = dg;
    ctx.fill();
    if (logo) {
      const box = L.r * 1.18;
      const f = Math.min(box / logo.naturalWidth, box / logo.naturalHeight);
      const w = logo.naturalWidth * f;
      const h = logo.naturalHeight * f;
      ctx.drawImage(logo, -w / 2, -h / 2 + L.r * 0.02, w, h);
    }
    ctx.restore();
  }
  ctx.restore();
}

// --- Preview -----------------------------------------------------------------------------

let scratch: HTMLCanvasElement | null = null;
const holds = new Map<string, HTMLCanvasElement>();

/**
 * A banner title at sequence size, `t` µs into a span `durUs` long (the preview scales it down,
 * as it does every title). The still middle part is cached.
 */
export function bannerCanvas(
  style: TitleStyle,
  W: number,
  H: number,
  t: Us,
  durUs: Us,
  logo: HTMLImageElement | null,
): HTMLCanvasElement {
  const s = bannerStateAt(t, durUs);
  if (s === BANNER_HOLD && logo) {
    const key = `${W}x${H}:${JSON.stringify(style)}`;
    let c = holds.get(key);
    if (!c) {
      if (holds.size > 16) holds.clear();
      c = blank(W, H);
      drawBanner(c.getContext('2d')!, logo, style, W, H, s);
      holds.set(key, c);
    }
    return c;
  }
  scratch ??= document.createElement('canvas');
  if (scratch.width !== W || scratch.height !== H) {
    scratch.width = W;
    scratch.height = H;
  }
  const ctx = scratch.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  drawBanner(ctx, logo, style, W, H, s);
  return scratch;
}

function blank(W: number, H: number) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}

// --- Export ------------------------------------------------------------------------------

const toPng = (c: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    c.toBlob(
      (b) =>
        b
          ? void b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject)
          : reject(new Error('Could not render the banner')),
      'image/png',
    ),
  );

/** One banner's export frames: the intro, the still hold and the outro. */
export interface BannerRender {
  hold: Uint8Array;
  intro: Uint8Array[];
  outro: Uint8Array[];
}

/**
 * Renders every banner title on the timeline at sequence size, over its render segment (the
 * same span the preview animates over).
 */
export async function renderBanners(tl: Timeline): Promise<Record<string, BannerRender>> {
  const out: Record<string, BannerRender> = {};
  const segs = segments(tl).filter((s) => s.clip.kind === 'title' && isBanner(s.clip.title));
  if (segs.length === 0) return out;
  const { width: W, height: H } = tl;
  const c = blank(W, H);
  const ctx = c.getContext('2d')!;
  const frame = async (style: TitleStyle, state: BannerState) => {
    const logo = await loadLogo(bannerDesign(style)?.brand);
    ctx.clearRect(0, 0, W, H);
    drawBanner(ctx, logo, style, W, H, state);
    return toPng(c);
  };
  for (const seg of segs) {
    const style = seg.clip.title!;
    const dur = seg.end - seg.start;
    const f = bannerFrames(dur, tl.fps);
    const at = (k: number) => bannerStateAt(k * f.frame, dur);
    const intro: Uint8Array[] = [];
    for (let k = 0; k < f.inCount; k++) intro.push(await frame(style, at(k)));
    const outro: Uint8Array[] = [];
    for (let k = f.outStart; k < f.total; k++) outro.push(await frame(style, at(k)));
    out[seg.clip.id] = { hold: await frame(style, BANNER_HOLD), intro, outro };
  }
  return out;
}

/** A small still of the banner for the Text tile. */
export async function bannerThumb(style: TitleStyle, w: number, h: number): Promise<string> {
  const logo = await loadLogo(bannerDesign(style)?.brand);
  // Drawn at a real frame size, then scaled, so it looks like the real thing.
  const W = 1280;
  const H = 720;
  const big = blank(W, H);
  drawBanner(big.getContext('2d')!, logo, style, W, H, BANNER_HOLD);
  const small = blank(w, h);
  const sctx = small.getContext('2d')!;
  // Crop to the banner (lower left), keeping the tile's shape.
  const cropW = W * 0.72;
  const cropH = (cropW * h) / w;
  sctx.drawImage(big, W * 0.025, H * 0.8 - cropH / 2, cropW, cropH, 0, 0, w, h);
  return small.toDataURL('image/png');
}
