import { segments } from '@shared/effects';
import type { Rational } from '@shared/media';
import {
  textFxAt,
  textFxDef,
  textFxFrames,
  type TextFxFrames,
  type TextFxMoment,
} from '@shared/textFx';
import type { TextFxTemplate, Timeline, TitleStyle, Us } from '@shared/timeline';
import { fxPalette } from './fxPalette';

const DISPLAY = '"Bahnschrift", "Segoe UI", system-ui, sans-serif';
const MONO = '"Consolas", "Cascadia Mono", monospace';

/** Vertical centre of the text for each position, as for plain titles. */
const ANCHOR: Record<TitleStyle['position'], number> = {
  top: 0.15,
  center: 0.5,
  'lower-third': 0.78,
};

type Ctx = CanvasRenderingContext2D;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const span = (u: number, a: number, b: number) => clamp01((u - a) / (b - a));
const smooth = (x: number) => x * x * (3 - 2 * x);
const outCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const outExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const mix = (a: number, b: number, u: number) => a + (b - a) * u;
/** A fixed pseudo-random number (0–1) for `n`, so every frame can be redrawn identically. */
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const parse = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** `a` blended towards `b` ("#rrggbb"), with an opacity. */
const blend = (a: string, b: string, u: number, alpha = 1) => {
  const [p, q] = [parse(a), parse(b)];
  return `rgba(${p.map((v, i) => Math.round(mix(v, q[i]!, clamp01(u)))).join(', ')}, ${clamp01(alpha)})`;
};

interface Glyph {
  ch: string;
  /** Centre of the character's cell. */
  x: number;
  y: number;
  w: number;
  /** Index among the visible (non-space) characters. */
  i: number;
}

interface Layout {
  px: number;
  font: string;
  glyphs: Glyph[];
  /** Number of visible characters. */
  n: number;
  /** Text block. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
}

/** Places every character; text too wide for the frame is made smaller to fit. */
function layout(
  ctx: Ctx,
  style: TitleStyle,
  W: number,
  H: number,
  opts: { family?: string; spacing?: number; left?: boolean; prompt?: string; room?: number } = {},
): Layout {
  const lines = style.text.split(/\r?\n/);
  if (opts.prompt) lines[0] = opts.prompt + lines[0];
  const spacing = opts.spacing ?? 0.06;
  let px = Math.max(4, Math.round(style.size * H));
  const measure = () => {
    ctx.font = `${style.bold ? 700 : 400} ${px}px ${opts.family ?? DISPLAY}`;
    return lines.map((l) => {
      const chars = [...l].map((ch) => ({ ch, w: ctx.measureText(ch).width + px * spacing }));
      return { chars, w: chars.reduce((s, c) => s + c.w, 0) };
    });
  };
  let rows = measure();
  const max = W * (opts.room ?? 0.9);
  const widest = Math.max(...rows.map((r) => r.w));
  if (widest > max) {
    px = Math.max(4, Math.floor((px * max) / widest));
    rows = measure();
  }
  const lineH = px * 1.22;
  const blockW = Math.max(px, ...rows.map((r) => r.w));
  const cx = W / 2;
  const cy = Math.round(H * ANCHOR[style.position]);
  const top = cy - (lineH * rows.length) / 2;
  const glyphs: Glyph[] = [];
  let i = 0;
  rows.forEach((r, row) => {
    let x = opts.left ? cx - blockW / 2 : cx - r.w / 2;
    for (const { ch, w } of r.chars) {
      if (ch.trim()) glyphs.push({ ch, x: x + w / 2, y: top + lineH * (row + 0.5), w, i: i++ });
      x += w;
    }
  });
  return {
    px,
    font: ctx.font,
    glyphs,
    n: Math.max(1, i),
    left: cx - blockW / 2,
    right: cx + blockW / 2,
    top,
    bottom: top + lineH * rows.length,
    cx,
    cy,
  };
}

function setText(ctx: Ctx, L: Layout) {
  ctx.font = L.font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
}

/** One character of the display face at (x, y); zeros are slashed, as in "F0rced". */
export function slashedGlyph(ctx: Ctx, ch: string, x: number, y: number, px: number) {
  ctx.fillText(ch, x, y);
  if (ch !== '0') return;
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = px * 0.085;
  ctx.beginPath();
  ctx.moveTo(x - px * 0.12, y + px * 0.19);
  ctx.lineTo(x + px * 0.12, y - px * 0.24);
  ctx.stroke();
  ctx.restore();
}

/** Dark halo that keeps light text readable over bright footage. */
function darkShadow(ctx: Ctx, px: number) {
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
  ctx.shadowBlur = px * 0.16;
  ctx.shadowOffsetY = px * 0.03;
}

function glow(ctx: Ctx, color: string, blur: number) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = 0;
}

/** Random order in which characters change: 0–1 for character `i`. */
const order = (i: number, seed: number) => hash(i * 3.7 + seed);

// --- 1. Terminal ---------------------------------------------------------------------------

function drawTerminal(ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) {
  const P = fxPalette(style.brand);
  const L = layout(ctx, style, W, H, {
    family: MONO,
    spacing: 0,
    left: true,
    prompt: '> ',
    room: 0.8,
  });
  const { px } = L;
  const cell = px * 0.55;
  const pad = px * 0.75;
  const bar = px * 0.5;
  const x0 = L.left - pad;
  const x1 = L.right + cell * 1.4 + pad;
  const y0 = L.top - pad * 0.7 - bar;
  const y1 = L.bottom + pad * 0.7;
  const midX = (x0 + x1) / 2;
  const midY = (y0 + y1) / 2;

  // The tube switching on (a line that opens up) and off (back to a line, then a dot).
  let sx = 1;
  let sy = 1;
  let white = 0;
  if (m.part === 'in') {
    const on = span(m.t, 0, 0.32);
    sx = outCubic(span(on, 0, 0.4));
    sy = mix(0.012, 1, smooth(span(on, 0.35, 1)));
    white = 1 - smooth(span(on, 0.4, 1));
  } else if (m.part === 'out') {
    sy = mix(1, 0.012, smooth(span(m.u, 0, 0.5)));
    sx = 1 - smooth(span(m.u, 0.5, 0.95));
    white = smooth(span(m.u, 0.1, 0.5));
  }
  if (sx <= 0) return;

  ctx.translate(midX, midY);
  ctx.scale(sx, sy);
  ctx.translate(-midX, -midY);

  // Screen.
  const r = px * 0.22;
  ctx.save();
  glow(ctx, blend(style.color, style.color, 0, 0.45), px * 0.5);
  ctx.fillStyle = P.screen;
  ctx.beginPath();
  ctx.roundRect(x0, y0, x1 - x0, y1 - y0, r);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x0, y0, x1 - x0, y1 - y0, r);
  ctx.clip();
  const g = ctx.createRadialGradient(midX, midY, 0, midX, midY, (x1 - x0) * 0.6);
  g.addColorStop(0, blend(style.color, style.color, 0, 0.13));
  g.addColorStop(1, blend(style.color, style.color, 0, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  // Title bar: a coloured strip with three lights.
  ctx.fillStyle = P.bar;
  ctx.fillRect(x0, y0, x1 - x0, bar);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i === 0 ? P.lamp : P.lampOff;
    ctx.fillRect(x1 - pad * 0.6 - i * bar * 0.75, y0 + bar * 0.32, bar * 0.36, bar * 0.36);
  }

  // Characters appear one by one; the newest still glow white-hot.
  setText(ctx, L);
  const progress = m.part === 'in' ? span(m.u, Math.min(0.6, 0.45 / (m.t / m.u || 1)), 0.97) : 1;
  const shown = progress * (L.n + 0.001);
  let cursor = { x: L.left + cell * 0.5, y: L.glyphs[0]?.y ?? L.cy };
  for (const c of L.glyphs) {
    const isPrompt = c.i === 0;
    if (!isPrompt && c.i >= shown) break;
    const fresh = m.part === 'in' && !isPrompt ? clamp01(1 - (shown - c.i) / 3) : 0;
    ctx.fillStyle = blend(isPrompt ? P.accent : style.color, '#ffffff', fresh * 0.85);
    glow(ctx, style.color, px * (0.18 + 0.3 * fresh));
    ctx.fillText(c.ch, c.x, c.y);
    cursor = { x: c.x + cell * (isPrompt ? 2 : 1), y: c.y };
  }
  // The block cursor: solid while typing, then two blinks per loop.
  const on = m.part !== 'hold' || (m.u * 2) % 1 < 0.5;
  if (on) {
    glow(ctx, style.color, px * 0.35);
    ctx.fillStyle = style.color;
    ctx.fillRect(cursor.x - cell * 0.42, cursor.y - px * 0.46, cell * 0.9, px * 0.88);
  }
  ctx.shadowColor = 'transparent';

  // Scan lines, and a brighter band rolling down once per loop.
  const step = Math.max(3, Math.round(H / 270));
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  for (let y = Math.floor(y0); y < y1; y += step) ctx.fillRect(x0, y, x1 - x0, step * 0.4);
  if (m.part === 'hold') {
    const h = (y1 - y0) * 0.35;
    const y = mix(y0 - h, y1, m.u);
    const b = ctx.createLinearGradient(0, y, 0, y + h);
    b.addColorStop(0, blend(style.color, style.color, 0, 0));
    b.addColorStop(0.8, blend(style.color, '#ffffff', 0.3, 0.12));
    b.addColorStop(1, blend(style.color, style.color, 0, 0));
    ctx.fillStyle = b;
    ctx.fillRect(x0, y, x1 - x0, h);
  }
  if (white > 0) {
    ctx.fillStyle = `rgba(${P.tube}, ${white * 0.95})`;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  ctx.restore();
  ctx.strokeStyle = blend(style.color, '#000000', 0.25, 0.9);
  ctx.lineWidth = Math.max(1.5, px * 0.045);
  ctx.beginPath();
  ctx.roundRect(x0, y0, x1 - x0, y1 - y0, r);
  ctx.stroke();
}

// --- 2. Decrypt ----------------------------------------------------------------------------

const CIPHER = [...'0123456789ABCDEFXZ#%&$/<>*+=?!'];

function drawDecrypt(ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) {
  const P = fxPalette(style.brand);
  const L = layout(ctx, style, W, H, { spacing: 0.12 });
  const { px } = L;
  setText(ctx, L);
  const tick = Math.floor(m.t * 15);
  for (const c of L.glyphs) {
    // `cracked`: seconds since it was solved (negative: still scrambled).
    let visible = 1;
    let cracked = 9;
    if (m.part === 'in') {
      const appear = (0.25 * c.i) / L.n;
      visible = span(m.u, appear, appear + 0.06);
      // Mostly left to right, with some disorder.
      const solve = 0.32 + 0.6 * (0.6 * (c.i / L.n) + 0.4 * order(c.i, 5));
      cracked = ((m.u - solve) * m.t) / (m.u || 1);
    } else if (m.part === 'out') {
      const lose = 0.5 * order(c.i, 8);
      cracked = m.u < lose ? 9 : -1;
      visible = 1 - span(m.u, lose + 0.25, lose + 0.45);
    } else if (hash(c.i + 70) > 0.8 && m.u > 0.62 && m.u < 0.7) {
      cracked = -1; // a character or two slips now and then
    }
    if (visible <= 0) continue;
    ctx.globalAlpha = visible;
    if (cracked < 0) {
      const ch = CIPHER[Math.floor(hash(c.i * 13.1 + tick * 7.7 + 3) * CIPHER.length)]!;
      ctx.save();
      ctx.translate(c.x, c.y);
      const fit = Math.min(1, (c.w * 0.92) / ctx.measureText(ch).width);
      ctx.scale(fit, 1);
      darkShadow(ctx, px);
      ctx.fillStyle = blend(P.accent, P.accentSoft, hash(c.i + tick * 3.3));
      slashedGlyph(ctx, ch, 0, 0, px);
      ctx.restore();
    } else {
      const flash = Math.exp(-7 * cracked);
      darkShadow(ctx, px);
      ctx.fillStyle = blend(style.color, '#ffffff', flash);
      slashedGlyph(ctx, c.ch, c.x, c.y, px);
      if (flash > 0.03) {
        glow(ctx, `rgba(${P.flash}, ${flash})`, px * 0.5);
        slashedGlyph(ctx, c.ch, c.x, c.y, px);
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowColor = 'transparent';

  // A progress line under the text with a readout block at its head.
  const y = L.bottom + px * 0.16;
  const h = Math.max(2, px * 0.05);
  const full = L.right - L.left;
  const done = m.part === 'in' ? smooth(span(m.u, 0.05, 0.95)) : 1;
  const fade = m.part === 'out' ? 1 - smooth(span(m.u, 0.2, 0.9)) : 1;
  const wide = full * outCubic(m.part === 'in' ? span(m.u, 0, 0.15) : 1) * fade;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(L.cx - wide / 2, y, wide, h);
  ctx.fillStyle = P.accent;
  ctx.fillRect(L.cx - wide / 2, y, wide * done, h);
  if (done < 1) {
    glow(ctx, P.head, px * 0.3);
    ctx.fillStyle = P.pale;
    ctx.fillRect(L.cx - wide / 2 + wide * done - h, y - h * 1.2, h * 2, h * 3.4);
  }
}

// --- 3. Target lock ------------------------------------------------------------------------

function drawLock(ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) {
  const P = fxPalette(style.brand);
  const L = layout(ctx, style, W, H, { spacing: 0.1, room: 0.78 });
  const { px } = L;
  const LOCK = 0.62; // the moment the brackets bite
  const since = m.part === 'in' ? m.u - LOCK : 1;
  const close = m.part === 'in' ? outCubic(span(m.u, 0, LOCK)) : 1;
  const leave = m.part === 'out' ? smooth(m.u) : 0;
  // Overshoots inwards on the lock, then breathes gently while it holds.
  const bite = since > 0 ? -0.1 * Math.exp(-14 * since) * Math.cos(since * 40) : 0;
  const breathe = m.part === 'hold' ? 0.025 * (1 - Math.cos(m.u * 2 * Math.PI)) : 0;
  const grow = 1 + (1 - close) * 1.7 + bite + breathe + leave * 1.3;
  const alpha = Math.min(1, close * 1.6) * (1 - leave);

  // Text: a flickering ghost until the lock, then solid.
  setText(ctx, L);
  let ta = 1;
  if (m.part === 'in')
    ta = since < 0 ? 0.28 * span(m.u, 0.12, 0.4) * (Math.sin(m.t * 70) > -0.2 ? 1 : 0.3) : 1;
  if (m.part === 'out') ta = m.u < 0.45 && Math.sin(m.t * 60) > -0.3 ? 1 - m.u : 0;
  const flash = since > 0 && m.part === 'in' ? Math.exp(-9 * since) : 0;
  for (const c of L.glyphs) {
    ctx.globalAlpha = ta;
    darkShadow(ctx, px);
    ctx.fillStyle = blend(style.color, P.accent, since < 0 ? 0.8 : 0);
    slashedGlyph(ctx, c.ch, c.x, c.y, px);
    if (flash > 0.03) {
      glow(ctx, `rgba(${P.flash}, ${flash})`, px * 0.6);
      ctx.fillStyle = `rgba(255, 255, 255, ${flash})`;
      slashedGlyph(ctx, c.ch, c.x, c.y, px);
    }
  }

  // Brackets, sight lines and range ticks.
  const hw = (L.right - L.left) / 2 + px * 0.55;
  const hh = (L.bottom - L.top) / 2 + px * 0.28;
  ctx.translate(L.cx, L.cy);
  ctx.rotate((1 - close) * -0.5);
  ctx.globalAlpha = alpha;
  const color = blend(P.accent, '#ffffff', flash * 0.8);
  const arm = Math.min(hw, hh) * 0.55;
  const w = hw + (grow - 1) * hh * 2.2;
  const h = hh * grow;
  const pass = (stroke: string, width: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        ctx.moveTo(sx * (w - arm), sy * h);
        ctx.lineTo(sx * w, sy * h);
        ctx.lineTo(sx * w, sy * (h - arm));
      }
    ctx.stroke();
  };
  const thick = Math.max(2, px * 0.085);
  ctx.shadowColor = 'transparent';
  pass('rgba(0, 0, 0, 0.5)', thick * 1.9);
  glow(ctx, `rgba(${P.halo}, 0.8)`, px * 0.25);
  pass(color, thick);
  ctx.shadowColor = 'transparent';
  // Sight lines run out to the frame while it aims, and shrink to stubs once locked.
  const reach = mix(W, px * 0.6, m.part === 'in' ? smooth(span(m.u, 0.2, LOCK)) : 1);
  for (const s of [-1, 1]) {
    ctx.fillStyle = color;
    ctx.fillRect(s > 0 ? w : -w - reach, -thick * 0.2, reach, thick * 0.4);
    if (m.part === 'in' && since < 0)
      ctx.fillRect(-thick * 0.2, s > 0 ? h : -h - reach, thick * 0.4, reach);
    // Three ticks above the stub light up in turn while it holds.
    for (let i = 0; i < 3; i++) {
      const lit = m.part === 'hold' && Math.floor(m.u * 8) % 4 === i;
      ctx.fillStyle = blend(P.accent, '#ffffff', lit ? 0.7 : 0, lit ? 1 : 0.55);
      ctx.fillRect(
        s * (w + px * (0.16 + i * 0.17)) - thick * 0.3,
        -px * 0.17,
        thick * 0.6,
        px * 0.1,
      );
    }
  }
}

// --- 4. Torch cut --------------------------------------------------------------------------

function drawTorch(ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) {
  const P = fxPalette(style.brand);
  const L = layout(ctx, style, W, H, { spacing: 0.1 });
  const { px } = L;
  setText(ctx, L);
  const thin = Math.max(1.5, px * 0.035);
  const long = px * 5; // longer than any one outline
  for (const c of L.glyphs) {
    const at = c.i / L.n;
    if (m.part === 'out') {
      // Heats up again and burns away, left to right.
      const b = span(m.u, at * 0.45, at * 0.45 + 0.55);
      ctx.globalAlpha = 1 - smooth(span(b, 0.35, 1));
      glow(ctx, `rgba(${P.heat}, ${Math.min(1, b * 3)})`, px * 0.5 * b);
      ctx.fillStyle = blend(style.color, b < 0.5 ? P.burning : P.burnt, b * 1.8);
      slashedGlyph(ctx, c.ch, c.x, c.y - px * 0.12 * b * b, px);
      continue;
    }
    const cut = m.part === 'in' ? span(m.u, at * 0.42, at * 0.42 + 0.3) : 1;
    if (cut <= 0) continue;
    const heat = m.part === 'in' ? 1 - span(m.u, at * 0.42 + 0.3, at * 0.42 + 0.58) : 0;
    if (cut >= 1) {
      // The letter drops in white-hot and cools.
      darkShadow(ctx, px);
      ctx.fillStyle =
        heat > 0.6
          ? blend(P.hot, P.whiteHot, (heat - 0.6) / 0.4)
          : blend(style.color, P.hot, heat / 0.6);
      slashedGlyph(ctx, c.ch, c.x, c.y, px);
      if (heat > 0) {
        glow(ctx, `rgba(${P.heat}, ${heat})`, px * 0.55);
        slashedGlyph(ctx, c.ch, c.x, c.y, px);
      }
      continue;
    }
    // Dashes restart on every outline, so one long dash grows along each of them at once…
    const run = long * cut * cut;
    ctx.lineWidth = thin * 1.5;
    ctx.setLineDash([run, long * 3]);
    glow(ctx, `rgba(${P.lineHalo}, 0.95)`, px * 0.25);
    ctx.strokeStyle = P.line;
    ctx.strokeText(c.ch, c.x, c.y);
    // …and a short white one leads it: the torch.
    ctx.lineWidth = thin * 2.6;
    ctx.setLineDash([0, Math.max(0, run - px * 0.1), px * 0.1, long * 3]);
    glow(ctx, `rgba(${P.tipHalo}, 1)`, px * 0.35);
    ctx.strokeStyle = P.tip;
    ctx.strokeText(c.ch, c.x, c.y);
    ctx.setLineDash([]);
  }
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = 1;
  if (m.part === 'hold') return;

  // Sparks fall from letters being cut; embers rise from letters burning away.
  const out = m.part === 'out';
  const length = m.u > 0 ? m.t / m.u : 1;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const c of L.glyphs) {
    const at = c.i / L.n;
    const from = (out ? at * 0.45 + 0.05 : at * 0.42) * length;
    const during = (out ? 0.4 : 0.3) * length;
    for (let j = 0; j < (out ? 10 : 16); j++) {
      const s = c.i * 50 + j;
      const age = m.t - from - during * hash(s);
      const life = 0.25 + 0.4 * hash(s + 0.3);
      if (age < 0 || age > life) continue;
      const vx = (hash(s + 0.5) - 0.5) * px * (out ? 1 : 4.5);
      const vy = out ? -px * (1 + 2 * hash(s + 0.7)) : -px * 2.4 * hash(s + 0.7);
      const x0 = c.x + (hash(s + 0.1) - 0.5) * c.w * 0.8;
      const y0 = c.y + (hash(s + 0.2) - 0.5) * px * 0.7;
      const p = (q: number) => [x0 + vx * q, y0 + vy * q + (out ? 0 : px * 9 * q * q)] as const;
      const u = 1 - age / life;
      ctx.strokeStyle = `rgba(${P.spark(u)}, ${u})`;
      ctx.lineWidth = Math.max(1.2, px * 0.03 * (0.5 + hash(s + 0.9)));
      ctx.beginPath();
      ctx.moveTo(...p(Math.max(0, age - 0.03)));
      ctx.lineTo(...p(age));
      ctx.stroke();
    }
  }
}

// --- 5. Warp in ----------------------------------------------------------------------------

function drawWarp(ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) {
  const P = fxPalette(style.brand);
  const L = layout(ctx, style, W, H, { spacing: 0.1 });
  const { px } = L;
  const out = m.part === 'out';
  // Star streaks from the text's centre: rushing past on the way in, stretching out to leave.
  const rush = m.part === 'hold' ? 0 : out ? smooth(span(m.u, 0, 0.6)) : 1 - span(m.u, 0.35, 0.75);
  if (rush > 0) {
    const R = Math.hypot(W, H) * 0.62;
    const fade = out ? rush * (1 - span(m.u, 0.7, 1)) : rush * span(m.u, 0, 0.08);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < 170; i++) {
      const a = hash(i) * Math.PI * 2;
      const speed = 0.7 + 1.1 * hash(i + 200);
      const z = (hash(i + 400) + m.t * speed * 1.3) % 1;
      const r1 = R * z * z + px * 0.6;
      const r0 = Math.max(px * 0.4, r1 - R * 0.22 * z * rush);
      const tint = hash(i + 600);
      ctx.strokeStyle =
        tint > 0.45
          ? `rgba(${P.star}, ${fade * z * 0.85})`
          : `rgba(${P.starTint}, ${fade * z * 0.9})`;
      ctx.lineWidth = (H / 1080) * (1 + 2.4 * z * hash(i + 800));
      ctx.beginPath();
      ctx.moveTo(L.cx + Math.cos(a) * r0, L.cy + Math.sin(a) * r0);
      ctx.lineTo(L.cx + Math.cos(a) * r1, L.cy + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  setText(ctx, L);
  for (const c of L.glyphs) {
    // From the middle outwards on the way in; all together, right end first, on the way out.
    const mid = Math.abs(c.i / Math.max(1, L.n - 1) - 0.5) * 2;
    let away: number; // 1 far down the tunnel, 0 in place
    if (m.part === 'hold') away = 0;
    else if (out) away = Math.pow(span(m.u, 0.12 * (1 - mid), 0.75 + 0.12 * (1 - mid)), 3);
    else away = 1 - outExpo(span(m.u, 0.14 + 0.2 * mid, 0.62 + 0.2 * mid));
    if (away >= 1) continue;
    const place = (q: number) => {
      const k = out ? 1 + 6 * q : 1 - 0.97 * q;
      return { x: L.cx + (c.x - L.cx) * k, y: L.cy + (c.y - L.cy) * k, k };
    };
    // Trailing copies further along the tunnel, coloured at the tail.
    const ghosts = away > 0.004 ? 7 : 0;
    ctx.shadowColor = 'transparent';
    for (let g = ghosts; g > 0; g--) {
      const q = out ? away * (1 - g * 0.07) : clamp01(away * (1 + g * 0.16));
      const p = place(q);
      ctx.save();
      ctx.globalAlpha = 0.2 * (1 - g / 9) * (out ? 1 - away : Math.min(1, (1 - away) * 3));
      ctx.translate(p.x, p.y);
      ctx.scale(p.k, p.k);
      ctx.fillStyle = blend(P.accentSoft, P.accent, g / ghosts);
      ctx.fillText(c.ch, 0, 0);
      ctx.restore();
    }
    const p = place(away);
    ctx.save();
    ctx.globalAlpha = out ? 1 - smooth(away) : Math.min(1, (1 - away) * 2.5);
    ctx.translate(p.x, p.y);
    ctx.scale(p.k, p.k);
    darkShadow(ctx, px);
    ctx.fillStyle = blend(style.color, '#ffffff', Math.min(1, away * 6));
    slashedGlyph(ctx, c.ch, 0, 0, px);
    ctx.restore();
  }

  // The flare as it drops out of warp.
  const f = m.part === 'in' ? m.u - 0.5 : -1;
  if (f > 0) {
    const a = Math.exp(-9 * f) * Math.min(1, f * 25);
    const w = (L.right - L.left) * (0.7 + 1.6 * outCubic(clamp01(f * 2)));
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(L.cx, L.cy);
    ctx.scale(1, 0.035);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w / 2);
    g.addColorStop(0, `rgba(${P.flare[0]}, ${a})`);
    g.addColorStop(0.3, `rgba(${P.flare[1]}, ${a * 0.7})`);
    g.addColorStop(1, `rgba(${P.flare[2]}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(-w / 2, -w / 2, w, w);
  }
}

// --- Shared --------------------------------------------------------------------------------

const DRAW: Record<
  TextFxTemplate,
  (ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) => void
> = {
  'fx-terminal': drawTerminal,
  'fx-decrypt': drawDecrypt,
  'fx-lock': drawLock,
  'fx-torch': drawTorch,
  'fx-warp': drawWarp,
};

/** Draws one frame of a text effect onto a cleared W×H `ctx`. */
function drawTextFx(ctx: Ctx, style: TitleStyle, W: number, H: number, m: TextFxMoment) {
  ctx.save();
  DRAW[style.template as TextFxTemplate](ctx, style, W, H, m);
  ctx.restore();
}

function blank(W: number, H: number) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}

let scratch: HTMLCanvasElement | null = null;
let drawn = '';

/** The effect at sequence size, `t` µs into a title `durUs` long (for the preview). */
export function textFxCanvas(
  style: TitleStyle,
  W: number,
  H: number,
  t: Us,
  durUs: Us,
  fps: Rational,
): HTMLCanvasElement {
  const f = textFxFrames(style, durUs, fps);
  const m = textFxAt(Math.floor(t / f.frame + 1e-3), f);
  const key = `${W}x${H}:${m.part}:${m.u}:${f.total}:${JSON.stringify(style)}`;
  scratch ??= blank(W, H);
  if (key === drawn) return scratch; // paused, or a hold that stands still
  if (scratch.width !== W || scratch.height !== H) {
    scratch.width = W;
    scratch.height = H;
  }
  const ctx = scratch.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  drawTextFx(ctx, style, W, H, m);
  drawn = key;
  return scratch;
}

const toPng = (c: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    c.toBlob(
      (b) =>
        b
          ? void b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject)
          : reject(new Error('Could not render the text effect')),
      'image/png',
    ),
  );

/** One effect's export frames: intro, one turn of the hold's loop, and outro. */
export interface TextFxRender {
  intro: Uint8Array[];
  hold: Uint8Array[];
  outro: Uint8Array[];
}

/** Renders every text effect on the timeline at sequence size, over its render segment. */
export async function renderTextFx(tl: Timeline): Promise<Record<string, TextFxRender>> {
  const out: Record<string, TextFxRender> = {};
  const { width: W, height: H } = tl;
  const c = blank(W, H);
  const ctx = c.getContext('2d')!;
  for (const seg of segments(tl)) {
    const style = seg.clip.title;
    if (seg.clip.kind !== 'title' || !style || !textFxDef(style)) continue;
    const f: TextFxFrames = textFxFrames(style, seg.end - seg.start, tl.fps);
    const range = async (from: number, to: number) => {
      const frames: Uint8Array[] = [];
      for (let k = from; k < to; k++) {
        ctx.clearRect(0, 0, W, H);
        drawTextFx(ctx, style, W, H, textFxAt(k, f));
        frames.push(await toPng(c));
      }
      return frames;
    };
    out[seg.clip.id] = {
      intro: await range(0, f.inCount),
      hold: await range(f.inCount, Math.min(f.outStart, f.inCount + f.loop)),
      outro: await range(f.outStart, f.total),
    };
  }
  return out;
}

/** The moment that shows each effect best as a still. */
const POSTER: Record<TextFxTemplate, TextFxMoment> = {
  'fx-terminal': { part: 'hold', u: 0.1, t: 0.2 },
  'fx-decrypt': { part: 'in', u: 0.62, t: 1.1 },
  'fx-lock': { part: 'hold', u: 0, t: 0 },
  'fx-torch': { part: 'in', u: 0.5, t: 1 },
  'fx-warp': { part: 'in', u: 0.44, t: 0.62 },
};

/** A small still of the effect for its Text tile. */
export function textFxThumb(style: TitleStyle, w: number, h: number): string {
  const W = 1280;
  const H = 720;
  const big = blank(W, H);
  const centred: TitleStyle = { ...style, position: 'center' };
  drawTextFx(big.getContext('2d')!, centred, W, H, POSTER[style.template as TextFxTemplate]);
  const small = blank(w, h);
  const cropW = W * 0.68;
  const cropH = (cropW * h) / w;
  const sctx = small.getContext('2d')!;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(big, (W - cropW) / 2, (H - cropH) / 2, cropW, cropH, 0, 0, w, h);
  return small.toDataURL('image/png');
}
