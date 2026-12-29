/* global Path2D */
/**
 * Draws the Slyce Alliance logo. Everything is in logo.svg units (original pixels x 6), so the
 * parts can be placed separately by the intro and together in the shipped PNGs.
 */

export function readLogo(svg) {
  const out = {};
  for (const [, id, d] of svg.matchAll(/<path id="([^"]+)" d="([^"]+)"/g)) out[id] = new Path2D(d);
  return out;
}

const stops = (g, list) => {
  for (const [at, c] of list) g.addColorStop(at, c);
  return g;
};

/** One half of the S: chrome frame, white trim and its indigo or silver inlay. */
export function drawHalf(ctx, logo, half) {
  const top = half === 'top';
  const cx = 925;
  const cy = top ? 490 : 1135;
  ctx.fillStyle = stops(ctx.createRadialGradient(cx, cy, 0, cx, cy, 610), [
    [0, '#ffffff'],
    [0.12, '#ececed'],
    [0.5, '#9a9b9e'],
    [0.72, '#5b5c5f'],
    [0.95, '#231f20'],
  ]);
  ctx.fill(logo[`${half}-outer`]);
  ctx.lineWidth = 9;
  ctx.strokeStyle = '#77787b';
  ctx.stroke(logo[`${half}-outer`]);
  ctx.fillStyle = top
    ? stops(ctx.createLinearGradient(300, 0, 1554, 0), [
        [0, '#2a2566'],
        [0.25, '#2d2867'],
        [0.42, '#4b4274'],
        [0.6, '#6f6791'],
        [0.75, '#88868f'],
        [0.86, '#6a6a6d'],
        [1, '#2a292a'],
      ])
    : stops(ctx.createRadialGradient(cx, cy, 0, cx, cy, 520), [
        [0, '#f6f6f7'],
        [0.3, '#d3d4d6'],
        [0.65, '#a9aaad'],
        [1, '#808184'],
      ]);
  ctx.fill(logo[`${half}-inner`]);
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#f4f4f6';
  ctx.stroke(logo[`${half}-inner`]);
}

/** One letter: dark body inside a silver edge. */
export function drawLetter(ctx, path, row) {
  ctx.save();
  ctx.fillStyle = '#232220';
  ctx.fill(path);
  ctx.clip(path);
  const y = row ? 964 : 228;
  const h = row ? 420 : 450;
  ctx.strokeStyle = stops(ctx.createLinearGradient(0, y, 0, y + h), [
    [0, '#f2f3f4'],
    [0.6, '#dcdddf'],
    [1, '#b9bbbe'],
  ]);
  ctx.lineWidth = 42; // half of it falls outside the clip
  ctx.lineJoin = 'round';
  ctx.stroke(path);
  ctx.restore();
}

/** The rule between the rows, from x0 to x1. */
export function drawRule(ctx, x0, x1) {
  ctx.fillStyle = stops(ctx.createLinearGradient(630, 0, 6225, 0), [
    [0, 'rgba(170,171,174,0)'],
    [0.2, 'rgba(205,206,208,1)'],
    [0.6, 'rgba(240,240,242,1)'],
    [1, 'rgba(110,111,114,0.9)'],
  ]);
  ctx.fillRect(x0, 782, x1 - x0, 17);
}

export const letters = (logo) => Object.keys(logo).filter((k) => /^w\d-/.test(k));

/** Where ship.png goes: x, y, width, height. */
export const SHIP = [4290, 210, 1200, 720];

/** The whole logo as uploaded. */
export function drawFull(ctx, logo, ship) {
  drawRule(ctx, 630, 6225);
  drawHalf(ctx, logo, 'top');
  drawHalf(ctx, logo, 'bottom');
  for (const id of letters(logo)) drawLetter(ctx, logo[id], Number(id[1]));
  if (ship) ctx.drawImage(ship, ...SHIP);
}
