/* global document */
/**
 * Draws the Slyce Alliance intro: the ship drops out of warp, a blade of light slices the
 * picture in two, the halves of the S slide in along the cut, and the name lights up.
 */
import { drawHalf, drawLetter, drawRule, letters, SHIP } from './emblem.mjs';

export const W = 1920;
export const H = 1080;
const K = 0.281; // logo.svg units to pixels
const CX = 960;
const CY = 500; // the cut, and the rule in the logo
const GX = 3230; // logo point at (CX, CY)
const GY = 790;
const FONT = '"Bahnschrift", "Segoe UI", sans-serif';

const clamp = (v) => Math.min(1, Math.max(0, v));
const span = (t, a, b) => clamp((t - a) / (b - a));
const smooth = (x) => x * x * (3 - 2 * x);
const outCubic = (x) => 1 - Math.pow(1 - x, 3);
const outExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const mix = (a, b, u) => a + (b - a) * u;
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const canvas = (w, h, draw) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw?.(c.getContext('2d'), w, h);
  return c;
};
const glowSprite = (r, g, b, s = 256) =>
  canvas(s, s, (x) => {
    const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, `rgba(${r},${g},${b},1)`);
    gr.addColorStop(0.25, `rgba(${r},${g},${b},0.45)`);
    gr.addColorStop(0.6, `rgba(${r},${g},${b},0.1)`);
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = gr;
    x.fillRect(0, 0, s, s);
  });

const toLogo = (c) => {
  c.translate(CX, CY);
  c.scale(K, K);
  c.translate(-GX, -GY);
};

export function createScene(logo, ship, T) {
  const blue = glowSprite(70, 90, 255);
  const violet = glowSprite(96, 70, 230);
  const white = glowSprite(225, 235, 255);
  const amber = glowSprite(255, 190, 90);
  const cloud = glowSprite(128, 162, 192);
  const shade = glowSprite(2, 4, 8);

  // Storm clouds over black space, as behind the uploaded logo.
  const BW = W + 240;
  const BH = H + 140;
  const back = canvas(BW, BH, (x) => {
    x.fillStyle = '#04070c';
    x.fillRect(0, 0, BW, BH);
    for (let i = 0; i < 520; i++) {
      const s = 0.6 + 1.9 * Math.pow(hash(i + 31), 4);
      x.fillStyle = `rgba(${hash(i) > 0.8 ? '190,190,255' : '225,235,255'},${0.15 + 0.75 * hash(i + 71)})`;
      x.beginPath();
      x.arc(hash(i + 1) * BW, hash(i + 2) * BH, s, 0, 7);
      x.fill();
    }
    for (let i = 0; i < 420; i++) {
      // Thickest at the upper left, thinning towards the lower right.
      const u = hash(i + 100);
      const v = hash(i + 200);
      const thick = Math.pow(clamp(1.15 - u * 0.95 - v * 0.35), 1.5);
      const s = 130 + 520 * hash(i + 300);
      x.globalAlpha = (hash(i + 400) > 0.42 ? 0.24 : 0.26) * (0.14 + thick);
      x.drawImage(
        hash(i + 400) > 0.42 ? cloud : shade,
        u * BW - s / 2,
        v * BH - s / 2,
        s,
        s * 0.62,
      );
    }
    x.globalAlpha = 0.16;
    x.drawImage(violet, BW * 0.55, BH * 0.25, 1100, 800);
    x.globalAlpha = 1;
  });
  const frame = canvas(W, H); // the picture before it is cut
  const fx = frame.getContext('2d');

  const sprite = (ctx, img, x, y, s, a, sy = s) => {
    if (a <= 0.003) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(img, x - s / 2, y - sy / 2, s, sy);
    ctx.globalAlpha = 1;
  };

  /** Sparks thrown from (x, y) at t0; closed-form flight. */
  function sparks(ctx, t, t0, x, y, n, speed, dir, spread, life, id) {
    const age = t - t0;
    if (age < 0 || age > life * 1.4) return;
    ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const s = id * 1000 + i * 7;
      const l = life * (0.35 + hash(s + 1));
      if (age > l) continue;
      const a = dir + (hash(s + 2) - 0.5) * spread;
      const v = speed * (0.25 + hash(s + 3) * 0.95);
      const at = (q) => {
        const d = (1 - Math.exp(-2.4 * q)) / 2.4;
        return [x + Math.cos(a) * v * d, y + Math.sin(a) * v * d];
      };
      const u = 1 - age / l;
      ctx.strokeStyle = `rgba(${Math.round(mix(80, 225, u * u))},${Math.round(mix(80, 232, u))},255,${u})`;
      ctx.lineWidth = 1.2 + 2.4 * hash(s + 4) * u;
      ctx.beginPath();
      ctx.moveTo(...at(Math.max(0, age - 0.03)));
      ctx.lineTo(...at(age));
      ctx.stroke();
    }
  }

  /** The tunnel: streaks rushing out of the vanishing point. */
  function tunnel(ctx, t) {
    const a = span(t, T.warp, T.warp + 0.35) * (1 - span(t, T.drop, T.drop + 0.22));
    if (a <= 0) return;
    const vx = 1180;
    const vy = 430;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const rush = t - T.warp;
    const stretch = 1 - span(t, T.drop - 0.05, T.drop + 0.2);
    for (let i = 0; i < 520; i++) {
      const ang = hash(i) * Math.PI * 2;
      const z = (hash(i + 700) + rush * (0.75 + 0.9 * hash(i + 900))) % 1;
      const r1 = 30 + 1750 * z * z;
      const r0 = r1 - (40 + 620 * z * z) * stretch;
      if (r1 < 40) continue;
      const c = hash(i + 1100);
      const col = c > 0.6 ? '228,236,255' : c > 0.25 ? '96,120,255' : '132,92,240';
      ctx.strokeStyle = `rgba(${col},${a * Math.min(1, z * 2.6) * 0.75})`;
      ctx.lineWidth = 0.8 + 4.2 * z * hash(i + 1300);
      ctx.beginPath();
      ctx.moveTo(
        vx + Math.cos(ang) * Math.max(16, r0),
        vy + Math.sin(ang) * Math.max(12, r0 * 0.86),
      );
      ctx.lineTo(vx + Math.cos(ang) * r1, vy + Math.sin(ang) * r1 * 0.86);
      ctx.stroke();
    }
    const pulse = 0.85 + 0.15 * Math.sin(t * 60);
    sprite(ctx, blue, vx, vy, 900, 0.55 * a * pulse);
    sprite(ctx, white, vx, vy, 200 + 260 * span(t, T.drop - 0.5, T.drop), 0.9 * a * pulse);
    ctx.globalCompositeOperation = 'source-over';
  }

  // The ship's place in the logo, in screen pixels.
  const SX = CX + (SHIP[0] + SHIP[2] / 2 - GX) * K;
  const SY = CY + (SHIP[1] + SHIP[3] / 2 - GY) * K;
  const SW = SHIP[2] * K;

  function drawShip(ctx, t) {
    const age = t - T.drop;
    if (age < 0) return;
    // Bursts out of the vanishing point past its place, looms large, then falls back to it.
    const settle = smooth(span(t, T.slice + 0.05, T.lock + 0.5));
    const burst = outExpo(clamp(age / 0.55));
    const big = 2.55 + 0.12 * age;
    const k = mix(mix(0.03, big, burst), 1, settle);
    const x = mix(mix(1180, 1010, burst) - 14 * age, SX, settle);
    const y = mix(mix(430, 500, burst) + 6 * age, SY, settle) + 3 * Math.sin(t * 1.7);
    const w = SW * k;
    const h = w * (SHIP[3] / SHIP[2]);
    for (let g = burst < 0.98 ? 6 : 0; g >= 0; g--) {
      const b = outExpo(clamp((age - g * 0.018) / 0.55));
      const kk = g ? mix(0.03, big, b) : k;
      const [ww, hh] = [SW * kk, SW * kk * (SHIP[3] / SHIP[2])];
      const gx = g ? mix(1180, 1010, b) : x;
      const gy = g ? mix(430, 500, b) : y;
      ctx.globalAlpha = g ? 0.13 : 1;
      ctx.drawImage(ship, gx - ww / 2, gy - hh / 2, ww, hh);
    }
    ctx.globalAlpha = 1;
    // Its running lights, on the two prows.
    ctx.globalCompositeOperation = 'lighter';
    const wink = 0.7 + 0.3 * Math.sin(t * 5);
    for (const [px, py] of [
      [0.1, 0.79],
      [0.465, 0.882],
      [0.34, 0.505],
      [0.433, 0.523],
    ])
      sprite(ctx, amber, x - w / 2 + px * w, y - h / 2 + py * h, w * 0.13, 0.75 * wink);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** The halves of the S, sliding in along the cut from opposite sides. */
  function drawS(ctx, t) {
    const q = span(t, T.slice + 0.15, T.lock);
    if (q <= 0) return;
    const ease = q * q * q;
    const ring = t < T.lock ? 0 : 16 * Math.sin((t - T.lock) * 32) * Math.exp(-9 * (t - T.lock));
    for (const [half, dir] of [
      ['top', -1],
      ['bottom', 1],
    ]) {
      const off = (1 - ease) * (dir < 0 ? 900 : 1900) - ring;
      for (let g = q < 1 ? 6 : 0; g >= 0; g--) {
        ctx.save();
        ctx.globalAlpha = g ? 0.09 : 1;
        ctx.translate(dir * (off + g * 34 * ease * ease), 0);
        toLogo(ctx);
        ctx.shadowColor = `rgba(${half === 'top' ? '90,80,255' : '190,205,255'},${g ? 0 : 0.55})`;
        ctx.shadowBlur = 26;
        drawHalf(ctx, logo, half);
        ctx.restore();
      }
    }
    // White-hot on the hit, then a light sweep once the name is up.
    const hot = t < T.lock ? 0 : Math.exp(-5 * (t - T.lock));
    const sw = span(t, T.text1 + 0.15, T.text1 + 1.05);
    if (hot > 0.01 || (sw > 0 && sw < 1)) {
      ctx.save();
      toLogo(ctx);
      ctx.globalCompositeOperation = 'lighter';
      for (const half of ['top', 'bottom']) {
        ctx.fillStyle = `rgba(170,180,255,${0.85 * hot})`;
        ctx.fill(logo[`${half}-outer`]);
        if (sw > 0 && sw < 1) {
          const sx = mix(0, 1900, sw);
          const s = ctx.createLinearGradient(sx - 230, 0, sx + 230, 140);
          s.addColorStop(0, 'rgba(255,255,255,0)');
          s.addColorStop(0.5, 'rgba(255,255,255,0.75)');
          s.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = s;
          ctx.fill(logo[`${half}-outer`]);
        }
      }
      ctx.restore();
    }
  }

  const names = letters(logo);
  /** Each letter flickers on as a neon outline, then fills. */
  function drawName(ctx, t) {
    names.forEach((id, i) => {
      const age = t - (T.text0 + ((T.text1 - T.text0) * i) / names.length);
      if (age <= 0) return;
      const row = Number(id[1]);
      const on = age > 0.2 || Math.sin(age * 95) > -0.1 ? 1 : 0.15;
      const hot = Math.exp(-4.2 * age);
      ctx.save();
      toLogo(ctx);
      ctx.globalAlpha = on * smooth(clamp(age / 0.22));
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#232220';
      ctx.fill(logo[id]);
      ctx.shadowColor = 'transparent';
      drawLetter(ctx, logo[id], row);
      if (hot > 0.02) {
        ctx.globalAlpha = on * Math.min(1, hot * 1.3);
        ctx.shadowColor = 'rgba(105,95,255,1)';
        ctx.shadowBlur = 30;
        ctx.strokeStyle = '#e6eaff';
        ctx.lineWidth = 18;
        ctx.stroke(logo[id]);
        ctx.stroke(logo[id]);
      }
      ctx.restore();
    });
  }

  return function draw(ctx, t) {
    // --- The picture, drawn whole ---------------------------------------------------------
    fx.setTransform(1, 0, 0, 1, 0, 0);
    fx.globalAlpha = 1;
    fx.globalCompositeOperation = 'source-over';
    fx.fillStyle = '#010206';
    fx.fillRect(0, 0, W, H);
    const arrive = smooth(span(t, T.drop - 0.03, T.drop + 0.15));
    fx.globalAlpha = mix(0.22 * span(t, 0, 0.4), 1, arrive);
    const pan = Math.min(200, 14 * t);
    fx.drawImage(back, -30 - pan, -70 + 3 * t, BW, BH);
    fx.globalAlpha = 1;
    tunnel(fx, t);
    drawShip(fx, t);

    // --- The slice ------------------------------------------------------------------------
    const kick = (t0, amp, d) => (t < t0 ? 0 : amp * Math.exp(-d * (t - t0)));
    const amp = kick(T.drop, 22, 5) + kick(T.lock, 17, 8) + kick(T.text1, 4, 9);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.translate(Math.sin(t * 91) * amp, Math.cos(t * 77) * amp);
    const cut = t - (T.slice + 0.13);
    // The halves of the picture slip apart along the cut and drift back together.
    const slip =
      cut > 0 ? 120 * outExpo(clamp(cut / 0.3)) * (1 - smooth(span(t, T.lock - 0.35, T.lock))) : 0;
    const gap = slip * 0.12;
    // A slightly larger copy underneath, so the shake never bares an edge.
    ctx.drawImage(frame, -40, -30, W + 80, H + 60);
    if (slip > 0.01) {
      const wide = 1.14; // so no edge shows while it's shifted
      const part = (y0, h, dx, dy) =>
        ctx.drawImage(
          frame,
          0,
          y0,
          W,
          h,
          W / 2 - (W * (1 + (wide - 1) * Math.min(1, slip / 60))) / 2 + dx,
          y0 + dy,
          W * (1 + (wide - 1) * Math.min(1, slip / 60)),
          h,
        );
      part(0, CY, -slip, -gap);
      part(CY, H - CY, slip, gap);
    } else ctx.drawImage(frame, 0, 0);

    // --- The logo -------------------------------------------------------------------------
    // Darken behind it so the silver reads over the clouds.
    const calm = smooth(span(t, T.slice + 0.2, T.text0));
    ctx.fillStyle = `rgba(2,4,9,${0.34 * calm})`;
    ctx.fillRect(-60, -60, W + 120, H + 120);
    const rule = span(t, T.slice, T.slice + 0.13);
    if (rule > 0) {
      const after = Math.max(0, t - T.slice - 0.13);
      const blade = Math.exp(-2.6 * after);
      ctx.globalCompositeOperation = 'lighter';
      const x1 = mix(-100, W + 100, rule);
      const bg = ctx.createLinearGradient(0, CY - 60, 0, CY + 60);
      bg.addColorStop(0, 'rgba(70,70,255,0)');
      bg.addColorStop(0.5, `rgba(110,110,255,${0.8 * blade})`);
      bg.addColorStop(1, 'rgba(70,70,255,0)');
      ctx.fillStyle = bg;
      ctx.fillRect(-100, CY - 60, x1 + 100, 120);
      ctx.fillStyle = `rgba(245,248,255,${blade})`;
      const th = 3 + 9 * blade;
      ctx.fillRect(-100, CY - th / 2, x1 + 100, th);
      if (rule < 1) {
        sprite(ctx, white, x1, CY, 700, 1, 130);
        sprite(ctx, blue, x1, CY, 1100, 0.9, 420);
      }
      ctx.globalCompositeOperation = 'source-over';
      // It cools into the rule of the logo.
      ctx.save();
      ctx.globalAlpha = smooth(span(after, 0.05, 0.6));
      toLogo(ctx);
      drawRule(ctx, 630, 6225);
      ctx.restore();
    }
    drawS(ctx, t);
    drawName(ctx, t);
    // The ship sits in front of the rule once it's in place.
    if (t > T.slice + 0.2) {
      ctx.save();
      ctx.globalAlpha = 1;
      if (slip < 0.01) drawShip(ctx, t);
      ctx.restore();
    }

    if (T.sub) {
      const a = smooth(span(t, T.sub0, T.sub0 + 0.6));
      ctx.globalAlpha = a;
      ctx.font = `400 34px ${FONT}`;
      ctx.letterSpacing = `${mix(34, 22, outCubic(a))}px`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#a9b2ff';
      ctx.fillText(T.sub, CX + 11, 780);
      ctx.letterSpacing = '0px';
      ctx.globalAlpha = 1;
    }

    // --- Light over everything -------------------------------------------------------------
    ctx.globalCompositeOperation = 'lighter';
    const d = t - T.drop;
    if (d > 0) {
      sprite(ctx, white, 1120, 450, 2600, 1.1 * Math.exp(-8 * d));
      sprite(ctx, blue, 1120, 450, 3400, Math.exp(-4 * d));
    }
    for (let k = 0; k < 48; k++) {
      // Sparks off the blade's tip.
      const u = k / 47;
      sparks(ctx, t, T.slice + 0.13 * u, W * u, CY, 6, 900, 0, 2.4, 0.45, 100 + k);
    }
    const LX = CX + (925 - GX) * K;
    const c = t - T.lock;
    if (c >= 0) {
      sparks(ctx, t, T.lock, LX, CY, 230, 1700, 0, Math.PI * 2, 0.85, 400);
      sprite(ctx, white, LX, CY, 1000, Math.exp(-11 * c));
      sprite(ctx, violet, LX, CY, 1700, 0.9 * Math.exp(-5 * c));
      sprite(ctx, blue, LX, CY, 620, 0.16 + 0.04 * Math.sin(t * 2.2));
    }
    // Dust drifting past for the rest of the clip.
    const e = smooth(span(d, 0.2, 1.2));
    for (let i = 0; i < 90; i++) {
      const life = 4 + hash(i + 1200) * 5;
      const ph = (t / life + hash(i + 1500)) % 1;
      const depth = 0.4 + hash(i + 1800);
      const x = mix(W + 60, -60, ph);
      const y = hash(i + 2100) * H + 30 * Math.sin(t * 0.7 + i);
      const a = e * Math.sin(Math.PI * ph) * 0.6;
      sprite(ctx, blue, x, y, 18 * depth, a);
      sprite(ctx, white, x, y, 5 * depth, a);
    }
    ctx.globalCompositeOperation = 'source-over';

    // Vignette, then the fade at the end.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const v = ctx.createRadialGradient(CX, H / 2, 560, CX, H / 2, 1180);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.66)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
    if (T.fade) {
      ctx.fillStyle = `rgba(0,0,0,${smooth(span(t, T.dur - T.fade, T.dur - 1 / 30))})`;
      ctx.fillRect(0, 0, W, H);
    }
  };
}
