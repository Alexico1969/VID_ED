import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyKey, keyFilters, type ChromaKey } from '@shared/chromaKey';
import { detectFfmpeg } from './ffmpeg';
import { runProcess } from './process';

const status = await detectFfmpeg();
const ffmpeg = status.ffmpeg?.path ?? null;

const W = 64;
const H = 64;

/** Pixels around the key colour (and some anywhere), opaque. Deterministic. */
function testPixels(key: string): Uint8ClampedArray {
  const k = parseInt(key.slice(1), 16);
  const base = [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const spread = i % 3 === 0 ? 255 : 120;
    for (let c = 0; c < 3; c++) {
      out[i * 4 + c] = Math.round(base[c]! + (rnd() - 0.5) * 2 * spread);
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}

async function ffmpegKey(dir: string, pixels: Uint8ClampedArray, key: ChromaKey) {
  const input = join(dir, 'in.rgba');
  await writeFile(input, pixels);
  const chunks: Buffer[] = [];
  // Our filters start with format=rgba; the trailing one keeps FFmpeg from converting.
  const vf = [...keyFilters(key), 'format=rgba'].join(',');
  await runProcess(
    ffmpeg!,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${W}x${H}`,
      '-i',
      input,
      '-vf',
      vf,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-',
    ],
    { onStdout: (c) => chunks.push(c) },
  );
  return new Uint8Array(Buffer.concat(chunks));
}

describe.skipIf(!ffmpeg)('chroma key matches FFmpeg', () => {
  let dir = '';
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const cases: ChromaKey[] = [
    { color: '#00b140', similarity: 0.25, blend: 0.08, spill: 0.5 },
    { color: '#1040e0', similarity: 0.3, blend: 0.2, spill: 1 },
    { color: '#000000', similarity: 0.1, blend: 0.1, spill: 0.5 }, // spill doesn't apply
    { color: '#00ff00', similarity: 0.2, blend: 0, spill: 0 }, // hard edge
  ];

  it.each(cases)('$color sim $similarity blend $blend spill $spill', async (key) => {
    dir ||= await mkdtemp(join(tmpdir(), 'videoed-key-'));
    const pixels = testPixels(key.color);
    const want = await ffmpegKey(dir, pixels, key);
    expect(want.length).toBe(pixels.length);
    const got = new Uint8ClampedArray(pixels);
    applyKey(got, key);
    let worst = 0;
    let keyed = 0;
    for (let i = 0; i < got.length; i += 4) {
      const a = want[i + 3]!;
      if (a === 0) keyed++;
      worst = Math.max(worst, Math.abs(got[i + 3]! - a));
      // Colour only matters where something is visible.
      if (a > 0)
        for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(got[i + c]! - want[i + c]!));
    }
    expect(keyed).toBeGreaterThan(50); // the test pixels do reach the key
    expect(worst).toBeLessThanOrEqual(1); // float rounding only
  });
});
