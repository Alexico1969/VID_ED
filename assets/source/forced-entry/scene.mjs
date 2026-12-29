/* global document, Path2D */
/** Draws the F0rced Entry intro: a sealed door is cut open, blown apart, and the emblem forms. */
export const W = 1920;
export const H = 1080;
const CX = 960;
const CY = 415;
const K = 0.62; // emblem scale (logo.svg units to pixels)
const FONT = '"Bahnschrift", "Segoe UI", sans-serif';

const clamp = (v) => Math.min(1, Math.max(0, v));
const span = (t, a, b) => clamp((t - a) / (b - a));
const smooth = (x) => x * x * (3 - 2 * x);
const outCubic = (x) => 1 - Math.pow(1 - x, 3);
const mix = (a, b, u) => a + (b - a) * u;
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};
const rgb = (a, b, u) => `rgb(${a.map((v, i) => Math.round(mix(v, b[i], u))).join(',')})`;

const canvas = (w, h, draw) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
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

export function readLogo(svg) {
  const out = {};
  for (const [, id, d] of svg.matchAll(/<path id="([^"]+)" d="([^"]+)"/g)) out[id] = new Path2D(d);
  return out;
}

const metal = (ctx, y0, y1, top, bottom) => {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  return g;
};

/** One sword (in logo units), with a lit and a shaded half to the blade. */
function drawSword(ctx, logo, side) {
  const flip = side === 'swordR';
  ctx.fillStyle = metal(ctx, 560, 740, '#b4aea2', '#77726a');
  ctx.fill(logo[`${side}-hilt`]);
  ctx.fill(logo[`${side}-guard`]);
  ctx.fillStyle = metal(ctx, 620, 934, '#a8a297', '#6b665f');
  ctx.fill(logo[`${side}-blade`]);
  ctx.save();
  ctx.clip(logo[`${side}-blade`]);
  ctx.fillStyle = 'rgba(0,0,0,0.26)';
  const X = (x) => (flip ? 994 - x : x);
  ctx.beginPath(); // below the ridge line
  ctx.moveTo(X(143), 580);
  ctx.lineTo(X(871), 934);
  ctx.lineTo(X(700), 1000);
  ctx.lineTo(X(143), 740);
  ctx.fill();
  ctx.restore();
}

/** The whole emblem, as shipped in logo-forced-entry.png. */
export function drawEmblem(ctx, logo) {
  drawSword(ctx, logo, 'swordL');
  ctx.save(); // a dark seam where the front blade crosses the back one
  ctx.clip(logo['swordL-blade']);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 7;
  ctx.stroke(logo['swordR-blade']);
  ctx.restore();
  drawSword(ctx, logo, 'swordR');
  ctx.fillStyle = metal(ctx, 42, 572, '#fbf3e2', '#8f8a80');
  ctx.fill(logo.flame);
}

export function createScene(logo, T) {
  const orange = glowSprite(255, 120, 30);
  const red = glowSprite(255, 20, 10);
  const white = glowSprite(255, 235, 200);
  const dust = glowSprite(70, 58, 54);

  // Behind the doors: the corporation's black banner between two walls of red light.
  const back = canvas(W, H, (x) => {
    x.fillStyle = '#050304';
    x.fillRect(0, 0, W, H);
    for (const [edge, dir] of [
      [620, -1],
      [1300, 1],
    ]) {
      const g = x.createLinearGradient(edge, 0, edge + dir * 620, 0);
      g.addColorStop(0, 'rgba(150,4,4,1)');
      g.addColorStop(0.35, 'rgba(84,2,2,1)');
      g.addColorStop(1, 'rgba(12,0,0,1)');
      x.fillStyle = g;
      x.fillRect(dir < 0 ? 0 : edge, 0, 620, H);
    }
    const v = x.createLinearGradient(0, 0, 0, H);
    v.addColorStop(0, 'rgba(0,0,0,0.9)');
    v.addColorStop(0.45, 'rgba(0,0,0,0.05)');
    v.addColorStop(1, 'rgba(0,0,0,0.9)');
    x.fillStyle = v;
    x.fillRect(0, 0, W, H);
    x.globalAlpha = 0.05; // smoke in the cloth
    for (let i = 0; i < 90; i++) {
      const s = 160 + hash(i) * 420;
      x.drawImage(dust, 620 + hash(i + 50) * 680 - s / 2, hash(i + 99) * H - s / 2, s, s);
    }
    x.globalAlpha = 1;
    x.fillStyle = 'rgba(190,175,165,0.35)';
    x.fillRect(618, 0, 3, H);
    x.fillRect(1299, 0, 3, H);
  });

  // One door leaf (the left one; the right is mirrored apart from its lettering).
  const door = (right) =>
    canvas(1000, H + 80, (x, w, h) => {
      const X = (v) => (right ? w - v : v);
      const box = (a, b, c, d) => x.fillRect(right ? w - a - c : a, b, c, d);
      const g = x.createLinearGradient(X(0), 0, X(w), 0);
      g.addColorStop(0, '#0c0c0e');
      g.addColorStop(0.7, '#25252a');
      g.addColorStop(1, '#34343a');
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) {
        // brushed, scratched steel
        x.fillStyle = `rgba(${hash(i) > 0.5 ? '255,255,255' : '0,0,0'},${0.03 * hash(i + 7)})`;
        x.fillRect(hash(i + 1) * w, hash(i + 2) * h, 40 + 260 * hash(i + 3), 1.5);
      }
      const plate = (a, b, c, d) => {
        x.fillStyle = 'rgba(0,0,0,0.55)';
        box(a - 5, b - 5, c + 10, d + 10);
        const p = x.createLinearGradient(0, b, 0, b + d);
        p.addColorStop(0, '#3a3a41');
        p.addColorStop(0.06, '#2a2a30');
        p.addColorStop(1, '#19191d');
        x.fillStyle = p;
        box(a, b, c, d);
        x.fillStyle = 'rgba(255,255,255,0.09)';
        box(a, b, c, 3);
        for (const [rx, ry] of [
          [24, 24],
          [c - 24, 24],
          [24, d - 24],
          [c - 24, d - 24],
        ]) {
          x.fillStyle = '#0d0d0f';
          x.beginPath();
          x.arc(X(a + rx), b + ry, 9, 0, 7);
          x.fill();
          x.fillStyle = '#4a4a52';
          x.beginPath();
          x.arc(X(a + rx) - 1.5, b + ry - 2, 6.5, 0, 7);
          x.fill();
        }
      };
      for (const [b, d] of [
        [60, 270],
        [360, 440],
        [830, 270],
      ]) {
        plate(70, b, 360, d);
        plate(460, b, 380, d);
      }
      x.save(); // hazard stripes along the seam
      x.beginPath();
      x.rect(right ? 34 : w - 104, 0, 70, h);
      x.clip();
      x.fillStyle = '#17120f';
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#8d1411';
      for (let y = -100; y < h + 100; y += 92) {
        x.beginPath();
        x.moveTo(X(w - 104), y);
        x.lineTo(X(w - 34), y - 60);
        x.lineTo(X(w - 34), y - 14);
        x.lineTo(X(w - 104), y + 46);
        x.fill();
      }
      x.restore();
      x.fillStyle = '#4b4b53';
      box(w - 34, 0, 34, h);
      x.fillStyle = 'rgba(0,0,0,0.5)';
      box(w - 34, 0, 4, h);
      x.fillStyle = 'rgba(176,26,20,0.85)';
      x.font = `700 92px ${FONT}`;
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.letterSpacing = '10px';
      x.fillText(right ? 'ACCESS' : 'NO', X(650), 580);
    });
  const doors = [door(false), door(true)];

  // The flame catching fire: drawn to its own layer so the burning edge can be masked.
  const fc = document.createElement('canvas');
  fc.width = W;
  fc.height = H;
  const fx = fc.getContext('2d');
  const toLogo = (c) => {
    c.translate(CX, CY);
    c.scale(K, K);
    c.translate(-497, -492);
  };

  /** Sparks thrown from (x, y) at t0: count, speed, direction and spread; closed-form flight. */
  function sparks(ctx, t, t0, x, y, n, speed, dir, spread, life, id) {
    const age = t - t0;
    if (age < 0 || age > life * 1.4) return;
    ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const s = id * 1000 + i * 7;
      const l = life * (0.35 + hash(s + 1) * 1);
      if (age > l) continue;
      const a = dir + (hash(s + 2) - 0.5) * spread;
      const v = speed * (0.25 + hash(s + 3) * 0.95);
      const at = (q) => {
        const d = (1 - Math.exp(-2.4 * q)) / 2.4;
        return [x + Math.cos(a) * v * d, y + Math.sin(a) * v * d + 520 * q * q];
      };
      const [x1, y1] = at(age);
      const [x0, y0] = at(Math.max(0, age - 0.028));
      const u = 1 - age / l;
      ctx.strokeStyle = `rgba(255,${Math.round(mix(70, 225, u))},${Math.round(mix(10, 150, u * u))},${u})`;
      ctx.lineWidth = 1.2 + 2.6 * hash(s + 4) * u;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  const sprite = (ctx, img, x, y, s, a) => {
    if (a <= 0.003) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(img, x - s / 2, y - s / 2, s, s);
    ctx.globalAlpha = 1;
  };

  return function draw(ctx, t) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    // Camera shake on the breach and on the clash.
    const kick = (t0, amp, d) => (t < t0 ? 0 : amp * Math.exp(-d * (t - t0)));
    const amp = kick(T.burst, 26, 5) + kick(T.clash, 15, 8) + kick(T.text1, 5, 9);
    ctx.translate(Math.sin(t * 91) * amp, Math.cos(t * 77) * amp);

    const open = t >= T.burst;
    if (open) {
      const zoom = 1.04 + 0.12 * Math.exp(-2.2 * (t - T.burst)) + 0.012 * (t - T.burst);
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(zoom, zoom);
      ctx.drawImage(back, -W / 2, -H / 2);
      ctx.restore();
      ctx.globalCompositeOperation = 'lighter';
      const breathe = 0.5 + 0.08 * Math.sin(t * 2.1);
      sprite(ctx, red, 600, 440, 900, breathe * 0.45);
      sprite(ctx, red, 1320, 440, 900, breathe * 0.45);
      ctx.globalCompositeOperation = 'source-over';
    }

    // --- The emblem ---------------------------------------------------------------------
    const lit = span(t, T.fire0, T.fire1);
    if (t > T.clash - 0.4) {
      const q = span(t, T.clash - 0.34, T.clash);
      const back2 =
        t < T.clash ? 0 : Math.sin((t - T.clash) * 34) * 10 * Math.exp(-9 * (t - T.clash));
      const off = (1 - q * q) * 2100 - back2;
      for (const [side, dir] of [
        ['swordL', 1],
        ['swordR', -1],
      ]) {
        // A few ghosts behind each blade stand in for motion blur.
        for (let g = q < 1 ? 5 : 0; g >= 0; g--) {
          const o = off + g * 60;
          ctx.save();
          ctx.globalAlpha = g ? 0.1 : 1;
          ctx.translate(-dir * o * 0.899 * K, -o * 0.437 * K);
          toLogo(ctx);
          ctx.shadowColor = 'rgba(0,0,0,0.8)';
          ctx.shadowBlur = g ? 0 : 14;
          drawSword(ctx, logo, side);
          ctx.restore();
        }
        if (side === 'swordL' && q === 1) {
          ctx.save();
          toLogo(ctx);
          ctx.clip(logo['swordL-blade']);
          ctx.strokeStyle = 'rgba(0,0,0,0.55)';
          ctx.lineWidth = 7;
          ctx.stroke(logo['swordR-blade']);
          ctx.restore();
        }
      }
    }

    const top = CY + (42 - 492) * K;
    const base = CY + (572 - 492) * K;
    if (lit > 0) {
      const heat = Math.max(0, 1 - Math.max(0, t - T.fire1) / 1.3); // 1 burning, 0 cooled to ivory
      // Fire behind and above the shape while it burns, settling to a low flicker.
      ctx.globalCompositeOperation = 'lighter';
      const power = Math.min(1, lit * 4) * (0.22 + 0.78 * smooth(heat));
      sprite(ctx, red, CX, mix(base, CY - 60, lit), 1100, 0.55 * power);
      sprite(ctx, orange, CX, mix(base, CY - 80, lit), 620, 0.38 * power);
      for (let i = 0; i < 110; i++) {
        const life = 0.55 + hash(i) * 0.5;
        const ph = (t / life + hash(i + 300)) % 1;
        const x =
          CX + (hash(i + 600) - 0.5) * 300 * (1 - ph * 0.35) + Math.sin(t * 5 + i) * 14 * ph;
        const y = mix(base + 10, top - 40, ph * (0.35 + 0.75 * lit) * (0.6 + 0.5 * hash(i + 900)));
        sprite(
          ctx,
          i % 3 ? orange : red,
          x,
          y,
          (150 - 110 * ph) * (0.7 + hash(i + 40)),
          0.26 * power * Math.sin(Math.PI * ph),
        );
      }
      ctx.globalCompositeOperation = 'source-over';

      // The flame itself, revealed upwards behind a ragged burning edge.
      const front = mix(base + 20, top - 60, smooth(lit));
      fx.setTransform(1, 0, 0, 1, 0, 0);
      fx.globalCompositeOperation = 'source-over';
      fx.clearRect(0, 0, W, H);
      fx.save();
      if (lit < 1) {
        fx.beginPath();
        fx.moveTo(500, H);
        for (let x = 500; x <= 1420; x += 6)
          fx.lineTo(x, front + 26 * Math.sin(x * 0.045 + t * 9) + 14 * Math.sin(x * 0.13 - t * 14));
        fx.lineTo(1420, H);
        fx.clip();
      }
      toLogo(fx);
      const g = fx.createLinearGradient(0, 42, 0, 572);
      const h = smooth(heat);
      g.addColorStop(0, rgb([251, 243, 226], [255, 214, 120], h));
      g.addColorStop(0.55, rgb([196, 189, 175], [255, 128, 26], h));
      g.addColorStop(1, rgb([143, 138, 128], [214, 40, 8], h));
      fx.fillStyle = g;
      fx.fill(logo.flame);
      // A light sweep once it has cooled.
      const sw = span(t, T.text1 + 0.1, T.text1 + 1);
      if (sw > 0 && sw < 1) {
        fx.globalCompositeOperation = 'source-atop';
        const sx = mix(100, 900, sw);
        const s = fx.createLinearGradient(sx - 90, 0, sx + 90, 60);
        s.addColorStop(0, 'rgba(255,255,255,0)');
        s.addColorStop(0.5, 'rgba(255,255,255,0.85)');
        s.addColorStop(1, 'rgba(255,255,255,0)');
        fx.fillStyle = s;
        fx.fillRect(0, 0, 1000, 700);
      }
      fx.restore();
      ctx.save();
      ctx.shadowColor = `rgba(255,${Math.round(40 + 70 * h)},10,${0.35 + 0.6 * h})`;
      ctx.shadowBlur = 18 + 40 * h;
      ctx.drawImage(fc, 0, 0);
      ctx.restore();
    }

    // --- The name -----------------------------------------------------------------------
    if (t > T.text0 - 0.25) {
      const rule = outCubic(span(t, T.text0 - 0.25, T.text0 + 0.35));
      const shade = ctx.createLinearGradient(CX - 640, 0, CX + 640, 0);
      shade.addColorStop(0, 'rgba(6,2,2,0)');
      shade.addColorStop(0.22, `rgba(6,2,2,${0.88 * rule})`);
      shade.addColorStop(0.78, `rgba(6,2,2,${0.88 * rule})`);
      shade.addColorStop(1, 'rgba(6,2,2,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(CX - 640, 764, 1280, 124);
      for (const y of [762, 888]) {
        const w = 470 * rule;
        const lg = ctx.createLinearGradient(CX - w, 0, CX + w, 0);
        lg.addColorStop(0, 'rgba(220,30,20,0)');
        lg.addColorStop(0.5, 'rgba(255,70,40,0.95)');
        lg.addColorStop(1, 'rgba(220,30,20,0)');
        ctx.fillStyle = lg;
        ctx.fillRect(CX - w, y, w * 2, 3);
      }
      ctx.font = `700 96px ${FONT}`;
      ctx.letterSpacing = '20px';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      const full = ctx.measureText(T.title).width - 20;
      const n = T.title.length;
      let x = CX - full / 2;
      for (let i = 0; i < n; i++) {
        const born = T.text0 + ((T.text1 - T.text0) * i) / n;
        const adv = ctx.measureText(T.title[i]).width;
        const age = t - born;
        if (age > 0) {
          const hot = Math.exp(-3.2 * age);
          ctx.save();
          ctx.shadowColor = `rgba(255,60,20,${0.45 + 0.55 * hot})`;
          ctx.shadowBlur = 14 + 34 * hot;
          ctx.fillStyle = rgb([243, 235, 219], [255, 120, 30], hot);
          ctx.globalAlpha = Math.min(1, age / 0.04);
          const s = 1 + 0.35 * Math.exp(-16 * age);
          ctx.translate(x + adv / 2 - 10, 830);
          ctx.scale(s, s);
          ctx.fillText(T.title[i], -adv / 2 + 10, 0);
          if (T.title[i] === '0') {
            // Slashed, so the zero in the name can't be taken for an O.
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = 9;
            ctx.beginPath();
            ctx.moveTo(-12, 20);
            ctx.lineTo(12, -24);
            ctx.stroke();
          }
          ctx.restore();
        }
        x += adv;
      }
      if (T.sub) {
        const a = smooth(span(t, T.sub0, T.sub0 + 0.6));
        ctx.globalAlpha = a;
        ctx.font = `400 34px ${FONT}`;
        ctx.letterSpacing = `${mix(34, 22, outCubic(a))}px`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#e0402c';
        ctx.fillText(T.sub, CX + 11, 930);
        ctx.globalAlpha = 1;
      }
      ctx.letterSpacing = '0px';
    }

    // --- The doors ------------------------------------------------------------------------
    const go = t - T.burst;
    if (go < 1.1) {
      const p = go < 0 ? 0 : 1 - Math.exp(-3.6 * go);
      const wake = go < 0 ? smooth(span(t, 0, 0.35)) : 1;
      for (const [i, dir] of [
        [0, -1],
        [1, 1],
      ]) {
        ctx.save();
        ctx.globalAlpha = wake * (go < 0 ? 1 : 1 - smooth(span(go, 0.45, 1.05)));
        ctx.translate(CX + dir * p * 1250, H / 2 + p * p * 120);
        ctx.rotate(dir * p * 0.22);
        ctx.scale(1 + p * 0.55, 1 + p * 0.55);
        ctx.drawImage(doors[i], dir < 0 ? -1000 : 0, -(H + 80) / 2);
        ctx.restore();
      }
    }

    ctx.globalCompositeOperation = 'lighter';
    if (go < 0) {
      // The torch climbs the seam, leaving it glowing.
      const c = span(t, T.cut0, T.cut1);
      const y = mix(H + 30, -40, c);
      if (t > T.cut0) {
        const wob = 4 * Math.sin(t * 40);
        const strain = smooth(span(t, T.cut1, T.burst)); // light pushing through before it goes
        const g = ctx.createLinearGradient(0, y, 0, H + 60);
        g.addColorStop(0, 'rgba(255,240,200,1)');
        g.addColorStop(0.2, 'rgba(255,150,40,0.95)');
        g.addColorStop(1, 'rgba(230,50,10,0.8)');
        ctx.fillStyle = g;
        const w = 7 + 26 * strain;
        ctx.fillRect(CX - w / 2, y, w, H + 60 - y);
        for (let k = 0; k < 14; k++)
          sprite(ctx, orange, CX, y + (H - y) * (k / 13), 230 + 520 * strain, 0.16 + 0.35 * strain);
        if (c < 1) {
          const f = 0.85 + 0.15 * Math.sin(t * 190);
          sprite(ctx, orange, CX + wob, y, 620, 0.8 * f);
          sprite(ctx, white, CX + wob, y, 210, f);
        }
      }
      const step = 0.02;
      for (
        let k = Math.max(0, Math.floor((t - T.cut0 - 1) / step));
        T.cut0 + k * step <= Math.min(t, T.cut1);
        k++
      ) {
        const born = T.cut0 + k * step;
        sparks(
          ctx,
          t,
          born,
          CX,
          mix(H + 30, -40, span(born, T.cut0, T.cut1)),
          9,
          900,
          Math.PI / 2,
          3.4,
          0.6,
          k + 1,
        );
      }
    } else {
      sparks(ctx, t, T.burst, CX, H / 2, 260, 2600, 0, Math.PI * 2, 1.1, 500);
      sprite(ctx, orange, CX, H / 2, 3000, 1.0 * Math.exp(-4.5 * go));
      sprite(ctx, white, CX, H / 2, 2600, 1.1 * Math.exp(-9 * go));
      sparks(ctx, t, T.clash, CX, CY + (752 - 492) * K, 190, 1700, -Math.PI / 2, 4.6, 0.8, 700);
      const c = t - T.clash;
      if (c >= 0) {
        sprite(ctx, white, CX, CY + (752 - 492) * K, 900, Math.exp(-11 * c));
        sprite(ctx, orange, CX, CY + (752 - 492) * K, 1500, 0.8 * Math.exp(-6 * c));
      }
      // Embers drift up for the rest of the clip.
      const e = smooth(span(go, 0.1, 1));
      for (let i = 0; i < 120; i++) {
        const life = 3 + hash(i + 1200) * 4;
        const ph = (t / life + hash(i + 1500)) % 1;
        const depth = 0.4 + hash(i + 1800);
        const x = hash(i + 2100) * W + Math.sin(t * (0.6 + hash(i)) + i) * 40 * depth;
        const y = mix(H + 40, -60, ph);
        const a = e * Math.sin(Math.PI * ph) * (0.55 + 0.45 * Math.sin(t * 9 * hash(i + 5) + i));
        sprite(ctx, orange, x, y, 20 * depth, 0.9 * a);
        sprite(ctx, white, x, y, 6 * depth, a);
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // Vignette, then the fade at the end.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const v = ctx.createRadialGradient(CX, H / 2, 480, CX, H / 2, 1150);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.72)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
    if (T.fade) {
      ctx.fillStyle = `rgba(0,0,0,${smooth(span(t, T.dur - T.fade, T.dur - 1 / 30))})`;
      ctx.fillRect(0, 0, W, H);
    }
  };
}
