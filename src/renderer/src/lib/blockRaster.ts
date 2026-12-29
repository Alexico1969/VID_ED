import { blockPixels } from '@shared/block';
import type { BlockStyle, TitleStyle } from '@shared/timeline';
import { fxPalette } from './fxPalette';
import { fullLogo, loadLogo, logoImage } from './logoRaster';
import { slashedGlyph } from './textFxRaster';

type Ctx = CanvasRenderingContext2D;

const FONT = '"Bahnschrift", "Segoe UI", system-ui, sans-serif';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Black steel: a dull gradient with fine brushed lines. */
function steel(ctx: Ctx, w: number, h: number, u: number) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#26272c');
  g.addColorStop(0.5, '#16171a');
  g.addColorStop(1, '#0c0c0e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const step = Math.max(2, 3 * u);
  for (let y = 0, i = 0; y < h; y += step, i++) {
    ctx.fillStyle = `rgba(255, 255, 255, ${0.006 + 0.022 * ((i * 7919) % 13) * (1 / 13)})`;
    ctx.fillRect(0, y, w, step / 2);
  }
}

function outline(ctx: Ctx, w: number, h: number, inset: number, width: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  const o = inset + width / 2;
  if (w > 2 * o && h > 2 * o) ctx.strokeRect(o, o, w - 2 * o, h - 2 * o);
}

/** Heavy corner brackets, as on the targeting text effect. */
function corners(
  ctx: Ctx,
  w: number,
  h: number,
  inset: number,
  arm: number,
  width: number,
  color: string,
) {
  ctx.fillStyle = color;
  for (const [cx, sx] of [
    [inset, 1],
    [w - inset, -1],
  ] as const)
    for (const [cy, sy] of [
      [inset, 1],
      [h - inset, -1],
    ] as const) {
      ctx.fillRect(cx, cy, sx * arm, sy * width);
      ctx.fillRect(cx, cy, sx * width, sy * arm);
    }
}

/**
 * The label, centred in the given area and shrunk to fit it. Returns its box (null if empty).
 */
function label(
  ctx: Ctx,
  style: TitleStyle,
  area: { x: number; y: number; w: number; h: number },
  maxPx: number,
  color: string,
) {
  const lines = style.text.split(/\r?\n/).map((l) => [...l]);
  if (!style.text.trim() || area.w <= 0 || area.h <= 0) return null;
  const weight = style.bold ? 700 : 400;
  const gap = 0.1;
  const width = (l: string[], px: number) =>
    l.reduce((s, ch) => s + ctx.measureText(ch).width + px * gap, 0) - px * gap;
  const setFont = (px: number) => (ctx.font = `${weight} ${px}px ${FONT}`);
  setFont(100);
  const widest = Math.max(1, ...lines.map((l) => width(l, 100)));
  const px = Math.min(maxPx, area.h / (lines.length * 1.2), (area.w / widest) * 100);
  if (px < 4) return null;
  setFont(px);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  const cx = area.x + area.w / 2;
  const top = area.y + area.h / 2 - (lines.length * px * 1.2) / 2;
  let maxW = 0;
  lines.forEach((l, row) => {
    const lw = width(l, px);
    maxW = Math.max(maxW, lw);
    let x = cx - lw / 2;
    for (const ch of l) {
      const w = ctx.measureText(ch).width;
      slashedGlyph(ctx, ch, x + w / 2, top + px * 1.2 * (row + 0.5) + px * 0.05, px);
      x += w + px * gap;
    }
  });
  return { x: cx - maxW / 2, y: top, w: maxW, h: lines.length * px * 1.2, px };
}

/** Paints a w×h block at the origin. `u` is the size of a 1080p pixel. */
function paint(
  ctx: Ctx,
  kind: BlockStyle,
  style: TitleStyle,
  w: number,
  h: number,
  u: number,
  textPx: number,
  logo: HTMLImageElement | null,
) {
  const P = fxPalette(style.brand);
  // Solid first: everything after this only draws on top of it.
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, w, h);
  const small = Math.min(w, h);
  const edge = clamp(small * 0.03, 1.5 * u, 4 * u);

  if (kind === 'blackout') {
    outline(ctx, w, h, 0, Math.max(1, edge * 0.6), P.accent);
    label(ctx, style, { x: w * 0.06, y: h * 0.1, w: w * 0.88, h: h * 0.8 }, textPx, style.color);
    return;
  }

  if (kind === 'hazard') {
    const t = clamp(small * 0.16, 5 * u, 30 * u);
    ctx.fillStyle = P.stripe;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0d0d0f';
    const pitch = t * 1.9;
    for (let x = -h - pitch; x < w + pitch; x += pitch) {
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + h, 0);
      ctx.lineTo(x + h + pitch / 2, 0);
      ctx.lineTo(x + pitch / 2, h);
      ctx.fill();
    }
    if (w > 2 * t && h > 2 * t) {
      ctx.save();
      ctx.translate(t, t);
      ctx.beginPath();
      ctx.rect(0, 0, w - 2 * t, h - 2 * t);
      ctx.clip();
      steel(ctx, w - 2 * t, h - 2 * t, u);
      ctx.restore();
      outline(ctx, w, h, t, Math.max(1, 1.5 * u), '#000000');
    }
    const p = t * 1.5;
    label(ctx, style, { x: p, y: p, w: w - 2 * p, h: h - 2 * p }, textPx, style.color);
    return;
  }

  if (kind === 'classified') {
    ctx.fillStyle = P.scan;
    const step = Math.max(3, 5 * u);
    for (let y = 0; y < h; y += step) ctx.fillRect(0, y, w, step * 0.4);
    // Coloured bars on both ends.
    const bar = clamp(w * 0.02, 2 * u, 10 * u);
    ctx.fillStyle = P.accent;
    ctx.fillRect(0, 0, bar, h);
    ctx.fillRect(w - bar, 0, bar, h);
    const pad = bar + small * 0.16;
    const box = label(
      ctx,
      style,
      { x: pad, y: h * 0.2, w: w - 2 * pad, h: h * 0.6 },
      textPx,
      style.color,
    );
    if (box) {
      // The stamp's frame.
      const m = box.px * 0.3;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = Math.max(1, box.px * 0.07);
      ctx.strokeRect(box.x - m, box.y - m * 0.25, box.w + 2 * m, box.h + m * 0.5);
    }
    return;
  }

  // Steel plate and emblem.
  steel(ctx, w, h, u);
  if (kind === 'emblem') {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.55);
    g.addColorStop(0, P.emblemGlow[0]);
    g.addColorStop(1, P.emblemGlow[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  outline(ctx, w, h, 0, edge, P.edge);
  outline(ctx, w, h, edge, Math.max(1, u), 'rgba(255, 255, 255, 0.09)');
  const inset = edge * 2.4;
  corners(ctx, w, h, inset, small * 0.16, edge, P.accent);

  const pad = inset + edge * 3;
  const area = { x: pad, y: pad, w: w - 2 * pad, h: h - 2 * pad };
  if (kind === 'emblem' && logo && area.w > 0 && area.h > 0) {
    const text = !!style.text.trim();
    const ratio = logo.naturalWidth / logo.naturalHeight;
    // Beside the label on wide blocks, above it on tall ones.
    const beside = text && w > h * 1.8;
    const lh = Math.min(
      area.h * (text && !beside ? 0.66 : 1),
      (area.w * (beside ? 0.35 : 1)) / ratio,
    );
    const lw = lh * ratio;
    const gap = lh * 0.12;
    if (beside) {
      ctx.drawImage(logo, area.x, area.y + (area.h - lh) / 2, lw, lh);
      area.x += lw + gap;
      area.w -= lw + gap;
    } else {
      const y = text ? area.y : area.y + (area.h - lh) / 2;
      ctx.drawImage(logo, w / 2 - lw / 2, y, lw, lh);
      area.y += lh + gap;
      area.h -= lh + gap;
    }
    if (text) label(ctx, style, area, textPx, style.color);
    return;
  }
  // Rivets, where there's room beside the brackets.
  const r = clamp(small * 0.022, 0, 5 * u);
  if (kind === 'steel' && r > 1.2 * u) {
    const o = inset + edge * 2 + r * 1.5;
    for (const x of [o, w - o])
      for (const y of [o, h - o]) {
        ctx.fillStyle = '#050506';
        ctx.beginPath();
        ctx.arc(x, y + r * 0.25, r * 1.25, 0, Math.PI * 2);
        ctx.fill();
        const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, 0, x, y, r);
        g.addColorStop(0, '#74767e');
        g.addColorStop(1, '#2b2c31');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  label(ctx, style, area, textPx, style.color);
}

function canvasOf(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/** A block drawn for a W×H frame: its canvas (just the block) and where it goes. */
function renderBlock(style: TitleStyle, W: number, H: number, logo: HTMLImageElement | null) {
  const block = style.block!;
  const at = blockPixels(block, W, H);
  const canvas = canvasOf(at.w, at.h);
  const ctx = canvas.getContext('2d')!;
  paint(ctx, block.style, style, at.w, at.h, H / 1080, style.size * H, logo);
  return { canvas, at };
}

/** The logo on an emblem block: with its lettering on a wide block that has no label. */
function emblem(style: TitleStyle, W: number, H: number) {
  const brand = style.brand ?? 'forced-entry';
  const { w, h } = style.block!;
  return w * W > h * H * 2.6 && !style.text.trim() ? fullLogo(brand) : brand;
}

const cache = new Map<string, { key: string; block: ReturnType<typeof renderBlock> }>();

/** The block of clip `id` at sequence size, redrawn only when it changes (for the preview). */
export function blockPicture(
  id: string,
  style: TitleStyle,
  W: number,
  H: number,
  onLoad: () => void,
) {
  const logo = style.block!.style === 'emblem' ? logoImage(emblem(style, W, H), onLoad) : null;
  const key = `${W}x${H}:${!!logo}:${JSON.stringify(style)}`;
  const hit = cache.get(id);
  if (hit?.key === key) return hit.block;
  if (!hit && cache.size > 32) cache.clear();
  const block = renderBlock(style, W, H, logo);
  cache.set(id, { key, block });
  return block;
}

const logoFor = (style: TitleStyle, W: number, H: number) =>
  style.block!.style === 'emblem' ? loadLogo(emblem(style, W, H)) : Promise.resolve(null);

/** PNG bytes of the whole transparent frame with the block in place (for the export). */
export async function blockPng(style: TitleStyle, W: number, H: number): Promise<Uint8Array> {
  const { canvas, at } = renderBlock(style, W, H, await logoFor(style, W, H));
  const frame = canvasOf(W, H);
  frame.getContext('2d')!.drawImage(canvas, at.x, at.y);
  const blob = await new Promise<Blob>((resolve, reject) =>
    frame.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not render block'))),
      'image/png',
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/** A tile picture: the block over a made-up screen. */
export async function blockThumb(style: TitleStyle, w: number, h: number): Promise<string> {
  const k = 3;
  const c = canvasOf(w * k, h * k);
  const ctx = c.getContext('2d')!;
  ctx.scale(k, k);
  ctx.fillStyle = '#2d3643';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#5b6b80';
  for (let y = 10, i = 0; y < h - 6; y += 12, i++)
    ctx.fillRect(12, y, (w - 24) * (0.55 + 0.45 * (((i * 5) % 7) / 6)), 5);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const big = {
    ...style,
    size: 0.16,
    block: { ...style.block!, x: 0.12, y: 0.2, w: 0.76, h: 0.6 },
  };
  const { canvas, at } = renderBlock(big, w * k, h * k, await logoFor(style, 1920, 1080));
  ctx.drawImage(canvas, at.x, at.y);
  return c.toDataURL('image/png');
}
