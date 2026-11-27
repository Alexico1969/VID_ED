import type { TitleStyle } from '@shared/timeline';

/** Font stack for titles. The same rasteriser feeds preview and export, so they always match. */
const FONT_FAMILY = '"Segoe UI", system-ui, -apple-system, sans-serif';

/** Vertical anchor (centre of the text block) for each position, as a fraction of the height. */
const ANCHOR: Record<TitleStyle['position'], number> = {
  top: 0.15,
  center: 0.5,
  'lower-third': 0.78,
};

/**
 * Draws a title onto a transparent canvas of the given (sequence) size. Multi-line text is
 * centred horizontally; the optional background box hugs the text block.
 */
export function renderTitle(style: TitleStyle, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const px = Math.max(1, Math.round(style.size * height));
  const lineHeight = Math.round(px * 1.2);
  ctx.font = `${style.bold ? 700 : 400} ${px}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = style.text.split(/\r?\n/);
  const blockH = lineHeight * lines.length;
  const cx = width / 2;
  const top = Math.round(height * ANCHOR[style.position] - blockH / 2);

  if (style.background && style.text.trim()) {
    const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const padX = px * 0.5;
    const padY = px * 0.25;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.beginPath();
    ctx.roundRect(
      cx - textW / 2 - padX,
      top - padY,
      textW + 2 * padX,
      blockH + 2 * padY,
      px * 0.15,
    );
    ctx.fill();
  }

  ctx.fillStyle = style.color;
  // Soft shadow keeps light text readable over bright footage.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = px * 0.08;
  ctx.shadowOffsetY = px * 0.03;
  lines.forEach((line, i) => ctx.fillText(line, cx, top + lineHeight * (i + 0.5)));
  return canvas;
}

const cache = new Map<string, HTMLCanvasElement>();

/** Cached renderTitle(), keyed by style and size (titles are redrawn only when edited). */
export function titleCanvas(style: TitleStyle, width: number, height: number): HTMLCanvasElement {
  const key = `${width}x${height}:${JSON.stringify(style)}`;
  let c = cache.get(key);
  if (!c) {
    if (cache.size > 64) cache.clear();
    c = renderTitle(style, width, height);
    cache.set(key, c);
  }
  return c;
}

/** PNG bytes of a title at the given size (for export). */
export async function titlePng(
  style: TitleStyle,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const canvas = renderTitle(style, width, height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not render title'))),
      'image/png',
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
