// Sound for the F0rced Entry stinger and intro clips, synthesised from scratch:
//   node sound.mjs stinger|intro|mini out.wav
import { writeFileSync } from 'node:fs';
import { TIMES } from './times.mjs';

const SR = 48000;
const [, , what, out] = globalThis.process.argv;
const DUR = what === 'stinger' ? 3 : TIMES[what].dur;
const N = Math.round(DUR * SR);
const L = new Float32Array(N);
const R = new Float32Array(N);

let seed = 1;
const rnd = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const noise = () => rnd() * 2 - 1;

/** Adds fn(t since start) from t0 for `len` seconds, panned −1…1. */
function add(t0, len, gain, fn, pan = 0) {
  const a = Math.max(0, Math.round(t0 * SR));
  const b = Math.min(N, Math.round((t0 + len) * SR));
  const gl = gain * Math.min(1, 1 - pan);
  const gr = gain * Math.min(1, 1 + pan);
  for (let i = a; i < b; i++) {
    const v = fn(i / SR - t0);
    L[i] += v * gl;
    R[i] += v * gr;
  }
}

/** Band-passed noise whose centre frequency follows f(t). */
function band(f, q) {
  let lo = 0;
  let bp = 0;
  return (t) => {
    const g = 2 * Math.sin((Math.PI * Math.min(f(t), SR / 7)) / SR);
    lo += g * bp;
    bp += g * (noise() - lo - bp / q);
    return bp;
  };
}

const whoosh = (t0, peak, end, f0, f1, gain, pan) => {
  const len = end - t0;
  const p = (peak - t0) / len;
  const n = band((t) => f0 * Math.pow(f1 / f0, Math.pow(t / len, 2)), 1.3);
  add(
    t0,
    len,
    gain,
    (t) => {
      const u = t / len;
      return n(t) * (u < p ? Math.pow(u / p, 2) : Math.pow(1 - (u - p) / (1 - p), 3));
    },
    pan,
  );
};

const boom = (t0, f, gain, decay) =>
  add(
    t0,
    2.5,
    gain,
    (t) =>
      Math.tanh(1.6 * Math.sin(2 * Math.PI * (f * t + 5 * (1 - Math.exp(-9 * t))))) *
      Math.exp(-decay * t),
  );

/** Steel on steel: inharmonic partials with a noisy strike. */
const clang = (t0, base, gain, pan = 0) => {
  const parts = [1, 1.47, 2.09, 2.56, 3.39, 4.08, 5.43, 6.79].map((r, i) => ({
    w: 2 * Math.PI * base * r * (1 + 0.004 * noise()),
    a: 1 / (1 + i * 0.45),
    d: 2.6 + i * 1.5,
  }));
  add(
    t0,
    2,
    gain,
    (t) =>
      parts.reduce((s, p) => s + p.a * Math.sin(p.w * t) * Math.exp(-p.d * t), 0) * 0.3 +
      noise() * 0.8 * Math.exp(-90 * t),
    pan,
  );
};

/** A fire: low roar plus random crackles. */
const fire = (t0, len, gain, env) => {
  const low = band(() => 170, 0.8);
  const mid = band(() => 900, 0.7);
  add(t0, len, gain, (t) => (low(t) * 1.4 + mid(t) * 0.35) * env(t));
  for (let t = t0 + 0.1; t < t0 + len; t += 0.02 + rnd() * 0.13)
    add(
      t,
      0.02,
      gain * 1.1 * rnd() * env(t - t0),
      (x) => noise() * Math.exp(-350 * x),
      noise() * 0.7,
    );
};

if (what === 'stinger') {
  whoosh(0, 0.78, 0.95, 250, 2600, 1.1, 0);
  whoosh(0.4, 0.84, 0.95, 700, 5200, 0.5, -0.6);
  whoosh(0.4, 0.84, 0.95, 700, 5200, 0.5, 0.6);
  boom(0.85, 48, 0.6, 6);
  clang(0.85, 830, 0.5, -0.25);
  clang(0.856, 1010, 0.42, 0.25);
  fire(
    0.86,
    2.1,
    0.42,
    (t) =>
      Math.max(Math.exp(-2.2 * t), 0.25) *
      (t > 0.95 ? 1 + 2.2 * Math.min(1, (t - 0.95) / 0.5) : 1) *
      (t > 1.55 ? Math.exp(-7 * (t - 1.55)) : 1),
  );
  whoosh(1.7, 2.33, 2.55, 200, 4200, 1.5, 0);
  boom(2.34, 40, 0.95, 4);
} else {
  const T = TIMES[what];
  // A low drone under everything.
  add(
    0,
    DUR,
    0.13,
    (t) =>
      (Math.sin(2 * Math.PI * 41 * t) +
        0.6 * Math.sin(2 * Math.PI * 61.7 * t + Math.sin(t * 1.3)) +
        0.35 * Math.sin(2 * Math.PI * 82.6 * t)) *
      Math.min(1, t / 0.6),
  );
  // The cutting torch: hiss that wavers, with spatter.
  const hiss = band((t) => 4200 + 900 * Math.sin(t * 23) + 500 * Math.sin(t * 57), 1.1);
  const torch = T.cut1 - T.cut0;
  add(
    T.cut0,
    torch,
    0.3,
    (t) => hiss(t) * Math.min(1, t / 0.08, (torch - t) / 0.05) * (0.75 + 0.25 * Math.sin(t * 130)),
  );
  for (let t = T.cut0; t < T.cut1; t += 0.015 + rnd() * 0.05)
    add(t, 0.015, 0.3 * rnd(), (x) => noise() * Math.exp(-400 * x), noise() * 0.5);
  // The breach.
  boom(T.burst, 36, 1, 2.6);
  boom(T.burst + 0.03, 62, 0.6, 6);
  clang(T.burst, 190, 0.5, -0.3);
  clang(T.burst + 0.02, 260, 0.4, 0.3);
  const blast = band((t) => 2600 * Math.exp(-3 * t) + 120, 0.7);
  add(T.burst, 1.6, 0.9, (t) => blast(t) * Math.exp(-3.2 * t));
  // The swords.
  whoosh(T.clash - 0.55, T.clash - 0.02, T.clash + 0.08, 600, 5200, 0.6, -0.6);
  whoosh(T.clash - 0.55, T.clash - 0.02, T.clash + 0.08, 600, 5200, 0.6, 0.6);
  boom(T.clash, 50, 0.55, 5);
  clang(T.clash, 830, 0.5, -0.25);
  clang(T.clash + 0.006, 1010, 0.42, 0.25);
  // The flame.
  whoosh(T.fire0, T.fire0 + 0.45, T.fire0 + 1.3, 120, 900, 1, 0);
  fire(
    T.fire0,
    DUR - T.fire0,
    0.3,
    (t) => Math.min(1, t / 0.25) * (0.35 + 0.8 * Math.exp(-1.3 * t)),
  );
  // Letters, then the hit under the name.
  const n = T.title.length;
  for (let i = 0; i < n; i++)
    if (T.title[i] !== ' ')
      add(
        T.text0 + ((T.text1 - T.text0) * i) / n,
        0.05,
        0.2,
        (x) => (noise() * 0.6 + Math.sin(2 * Math.PI * 1700 * x)) * Math.exp(-110 * x),
        -0.4 + (0.8 * i) / n,
      );
  boom(T.text1, 44, 0.5, 3);
  if (T.sub) whoosh(T.sub0 - 0.3, T.sub0 + 0.1, T.sub0 + 0.7, 400, 2200, 0.25, 0);
}

// A small room, then fades, a soft limiter and 16-bit stereo.
for (const [ch, taps] of [
  [L, [0.031, 0.053, 0.083, 0.127]],
  [R, [0.029, 0.057, 0.079, 0.131]],
])
  for (const [k, d] of taps.entries()) {
    const n = Math.round(d * SR);
    const g = 0.16 / (1 + k * 0.4);
    for (let i = n; i < N; i++) ch[i] += ch[i - n] * g;
  }
const fadeOut = what === 'stinger' ? 0.25 : (TIMES[what].fade ?? 0.35);
const pcm = new Int16Array(N * 2);
for (let i = 0; i < N; i++) {
  const g = Math.min(1, i / 200, (N - i) / (fadeOut * SR)) * 0.8;
  pcm[i * 2] = Math.tanh(L[i] * g) * 0.84 * 32767;
  pcm[i * 2 + 1] = Math.tanh(R[i] * g) * 0.84 * 32767;
}
const h = globalThis.Buffer.alloc(44);
h.write('RIFF', 0);
h.writeUInt32LE(36 + pcm.byteLength, 4);
h.write('WAVEfmt ', 8);
h.writeUInt32LE(16, 16);
h.writeUInt16LE(1, 20);
h.writeUInt16LE(2, 22);
h.writeUInt32LE(SR, 24);
h.writeUInt32LE(SR * 4, 28);
h.writeUInt16LE(4, 32);
h.writeUInt16LE(16, 34);
h.write('data', 36);
h.writeUInt32LE(pcm.byteLength, 40);
writeFileSync(out, globalThis.Buffer.concat([h, globalThis.Buffer.from(pcm.buffer)]));
