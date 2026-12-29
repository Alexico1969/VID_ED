// Sound for the Slyce Alliance stinger and intro clips, synthesised from scratch:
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

/** An energy blade: a falling, buzzing tone with a bright edge. */
const blade = (t0, len, f0, f1, gain, pan = 0) => {
  let ph = 0;
  const edge = band((t) => 7000 * Math.exp(-2 * t) + 900, 1.2);
  add(
    t0,
    len,
    gain,
    (t) => {
      ph += (f0 * Math.pow(f1 / f0, t / len)) / SR;
      const saw = 2 * (ph % 1) - 1;
      const u = t / len;
      return (
        (Math.tanh(1.5 * saw) * 0.35 * (0.7 + 0.3 * Math.sin(2 * Math.PI * 57 * t)) +
          edge(t) * 0.7) *
        Math.min(1, t / 0.01) *
        Math.pow(1 - u, 2)
      );
    },
    pan,
  );
};

/** Dropping out of warp: a dive in pitch into a sub hit. */
const warpOut = (t0, gain) => {
  let ph = 0;
  add(t0, 1.4, gain, (t) => {
    ph += (30 + 420 * Math.exp(-7 * t)) / SR;
    return Math.tanh(1.8 * Math.sin(2 * Math.PI * ph)) * Math.exp(-2.8 * t);
  });
  const blast = band((t) => 3400 * Math.exp(-3.5 * t) + 120, 0.8);
  add(t0, 1.5, gain * 0.9, (t) => blast(t) * Math.exp(-3.4 * t));
};

/** A glassy chime for the letters lighting up. */
const chime = (t0, f, gain, pan) =>
  add(
    t0,
    0.7,
    gain,
    (t) =>
      (Math.sin(2 * Math.PI * f * t) +
        0.5 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-6 * t) +
        noise() * 0.6 * Math.exp(-160 * t)) *
      Math.exp(-7 * t),
    pan,
  );

if (what === 'stinger') {
  // The halves cross from either side and lock at 0.85 s; the cut is at 2.33 s.
  whoosh(0.05, 0.8, 0.95, 300, 4200, 0.9, -0.7);
  whoosh(0.05, 0.8, 0.95, 300, 4200, 0.9, 0.7);
  blade(0.4, 0.55, 1300, 240, 0.3, 0);
  boom(0.85, 46, 0.8, 5);
  clang(0.85, 520, 0.42, -0.25);
  clang(0.856, 655, 0.36, 0.25);
  add(0.9, 1.5, 0.1, (t) => Math.sin(2 * Math.PI * (92 + 46 * t * t) * t) * Math.min(1, t / 0.4));
  whoosh(1.6, 2.33, 2.6, 180, 5200, 1.6, 0);
  boom(2.34, 38, 0.95, 4);
} else {
  const T = TIMES[what];
  // A cold drone under everything, a fifth up from the bass.
  add(
    0,
    DUR,
    0.12,
    (t) =>
      (Math.sin(2 * Math.PI * 43.6 * t) +
        0.6 * Math.sin(2 * Math.PI * 65.4 * t + Math.sin(t * 1.1)) +
        0.22 * Math.sin(2 * Math.PI * 130.8 * t + 1.4 * Math.sin(t * 0.7))) *
      Math.min(1, t / 0.6),
  );
  // The warp tunnel, rising until the ship drops out.
  const len = T.drop - T.warp;
  const rush = band((t) => 260 * Math.pow(12, t / len), 1.1);
  add(T.warp, len, 0.55, (t) => rush(t) * Math.pow(t / len, 1.4) * (0.8 + 0.2 * Math.sin(t * 90)));
  let ph = 0;
  add(T.warp, len, 0.12, (t) => {
    ph += (70 + 260 * Math.pow(t / len, 2)) / SR;
    return Math.tanh(2 * Math.sin(2 * Math.PI * ph)) * (t / len);
  });
  warpOut(T.drop, 0.75);
  // The slice, crossing left to right.
  whoosh(T.slice - 0.25, T.slice + 0.06, T.slice + 0.5, 900, 7000, 0.7, -0.4);
  blade(T.slice, 0.9, 1900, 150, 0.5, -0.35);
  blade(T.slice + 0.06, 0.9, 1500, 120, 0.45, 0.35);
  // The S locking together.
  whoosh(T.slice + 0.2, T.lock - 0.02, T.lock + 0.1, 400, 4600, 0.7, -0.6);
  whoosh(T.slice + 0.2, T.lock - 0.02, T.lock + 0.1, 400, 4600, 0.7, 0.6);
  boom(T.lock, 42, 0.85, 3.4);
  clang(T.lock, 520, 0.42, -0.25);
  clang(T.lock + 0.006, 655, 0.36, 0.25);
  // The name: 13 letters climbing a minor scale, then the hit under it.
  const scale = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24, 27, 29];
  scale.forEach((n, i) =>
    chime(
      T.text0 + ((T.text1 - T.text0) * i) / scale.length,
      392 * Math.pow(2, n / 12),
      0.11,
      -0.5 + i / 12,
    ),
  );
  boom(T.text1, 43.6, 0.55, 2.6);
  for (const [f, p] of [
    [174.6, -0.4],
    [261.6, 0],
    [349.2, 0.4],
  ])
    add(
      T.text1,
      DUR - T.text1,
      0.07,
      (t) =>
        Math.sin(2 * Math.PI * f * t + 0.6 * Math.sin(t * 4)) *
        Math.min(1, t / 0.05) *
        Math.exp(-0.7 * t),
      p,
    );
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
