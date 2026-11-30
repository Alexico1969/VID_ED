import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hueMatrix, sepiaMatrix } from '@shared/effects';
import type { ExportRequest } from '@shared/export';
import type { MediaInfo } from '@shared/media';
import { emptyTimeline, type Clip } from '@shared/timeline';
import { Exporter } from './exporter';
import { detectFfmpeg } from './ffmpeg';
import { MediaService, type Tools } from './media';
import { runProcess } from './process';

const status = await detectFfmpeg();
const tools: Tools | null =
  status.ffmpeg && status.ffprobe
    ? { ffmpeg: status.ffmpeg.path, ffprobe: status.ffprobe.path }
    : null;

const S = 1_000_000;
const FPS = { num: 25, den: 1 };
const W = 320;
const H = 240;
type Rgb = [number, number, number];

async function decode(args: string[]): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await runProcess(tools!.ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], {
    onStdout: (c) => chunks.push(c),
  });
  return Buffer.concat(chunks);
}

/** Per-frame mean of each RGB channel, decoded at 16×12. */
async function frameRgb(file: string): Promise<Rgb[]> {
  const raw = await decode([
    '-i',
    file,
    '-vf',
    'scale=16:12:flags=area,format=rgb24',
    '-f',
    'rawvideo',
    '-',
  ]);
  const size = 16 * 12 * 3;
  const out: Rgb[] = [];
  for (let off = 0; off + size <= raw.length; off += size) {
    const m = [0, 0, 0];
    for (let i = 0; i < size; i++) m[i % 3]! += raw[off + i]!;
    out.push(m.map((v) => v / (size / 3)) as Rgb);
  }
  return out;
}
const luma = (c: Rgb) => (c[0] + c[1] + c[2]) / 3;

async function samples(file: string): Promise<Float32Array> {
  const raw = await decode(['-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
}
function rms(x: Float32Array, from: number, to: number): number {
  let s = 0;
  const a = Math.floor(from * 48000);
  const b = Math.floor(to * 48000);
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / (b - a));
}
const dB = (v: number) => 20 * Math.log10(v);

describe.skipIf(!tools)('effects in real exports', () => {
  let dir: string;
  let media: MediaService;
  let exporter: Exporter;
  const info: Record<string, MediaInfo> = {};
  const file = (n: string) => join(dir, n);

  beforeAll(async () => {
    const { ffmpeg } = tools!;
    dir = await mkdtemp(join(tmpdir(), 'videoed-fx-'));
    const q = ['-hide_banner', '-loglevel', 'error', '-y'];
    const solid = (hex: string, name: string) =>
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        `color=c=${hex}:s=${W}x${H}:r=25:d=4`,
        '-c:v',
        'libx264',
        '-qp',
        '0',
        '-pix_fmt',
        'yuv444p',
        file(name),
      ]);
    await Promise.all([
      // Grey ramp: frame n has value 4·(n mod 60), so the picture says which frame it is.
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        `color=black:s=${W}x${H}:r=25:d=8,format=gray,geq=lum='4*mod(N,60)',format=yuv444p`,
        '-c:v',
        'libx264',
        '-qp',
        '0',
        '-g',
        '25',
        file('ramp.mp4'),
      ]),
      solid('0xC86432', 'orange.mp4'),
      solid('0x3264C8', 'blue.mp4'),
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=500:duration=4:sample_rate=48000',
        file('tone.wav'),
      ]),
      // Stand-in for a stinger: 1 s of half-transparent green VP9 with a 1 kHz tone.
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        `color=c=0x00ff00:s=${W}x${H}:r=25:d=1,format=rgba,geq=r=0:g=255:b=0:a=128`,
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=1000:duration=1:sample_rate=48000',
        '-c:v',
        'libvpx-vp9',
        '-pix_fmt',
        'yuva420p',
        '-auto-alt-ref',
        '0',
        '-lossless',
        '1',
        '-c:a',
        'libopus',
        file('stinger.webm'),
      ]),
      // Stand-in for an app-rendered logo frame: half-transparent green over the whole frame.
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        `color=c=0x00ff00:s=${W}x${H},format=rgba,geq=r=0:g=255:b=0:a=128`,
        '-frames:v',
        '1',
        file('logo.png'),
      ]),
      // Stand-in for an app-rendered title: an opaque white box with a transparent border.
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        `color=c=white:s=${W}x${H},format=rgba,geq=r=255:g=255:b=255:a='if(between(X,80,239)*between(Y,60,179),255,0)'`,
        '-frames:v',
        '1',
        file('title.png'),
      ]),
    ]);
    media = new MediaService(join(dir, 'cache'), async () => tools!);
    for (const n of ['ramp.mp4', 'orange.mp4', 'blue.mp4', 'tone.wav', 'stinger.webm']) {
      info[n] = await media.probe(file(n));
    }
    exporter = new Exporter(
      async () => tools!.ffmpeg,
      (id) => media.get(id),
    );
  }, 90_000);

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  const clip = (
    id: string,
    name: string,
    trackId: string,
    start: number,
    dur: number,
    inS = 0,
    extra: Partial<Clip> = {},
  ): Clip => ({
    id,
    trackId,
    mediaId: info[name]!.id,
    name,
    kind: info[name]!.kind,
    start: start * S,
    duration: dur * S,
    in: inS * S,
    sourceDuration: info[name]!.durationUs,
    ...extra,
  });

  const render = (
    name: string,
    clips: Clip[],
    titles?: ExportRequest['titles'],
    logos?: ExportRequest['logos'],
    stingers?: ExportRequest['stingers'],
  ) =>
    exporter.run(
      {
        timeline: { ...emptyTimeline(), fps: FPS, width: W, height: H, clips },
        presetId: 'h264',
        width: W,
        height: H,
        outputPath: file(name),
        titles,
        logos,
        stingers,
      },
      () => {},
    );

  it('plays a 2× clip at twice the source rate (every other frame)', async () => {
    const out = await render('speed.mp4', [clip('a', 'ramp.mp4', 'v1', 0, 0.8, 0.4, { speed: 2 })]);
    const frames = (await frameRgb(out)).map(luma);
    expect(frames).toHaveLength(20);
    // Output frame n shows source frame 10 + 2n, whose value is 4·(10 + 2n).
    const bad = frames
      .map((v, n) => ({ n, got: Math.round(v), want: 4 * (10 + 2 * n) }))
      .filter((x) => Math.abs(x.got - x.want) > 3);
    expect(bad).toEqual([]);
  }, 60_000);

  it('crossfades through the exact average of both clips', async () => {
    const out = await render('xfade.mp4', [
      clip('a', 'orange.mp4', 'v1', 0, 1, 1),
      clip('b', 'blue.mp4', 'v1', 1, 1, 1, { transitionInUs: 0.8 * S }),
    ]);
    const f = await frameRgb(out);
    const orange = f[2]!;
    const blue = f[45]!;
    const mid = f[25]!; // on the cut: half way through the 0.6–1.4 s transition
    for (let ch = 0; ch < 3; ch++) {
      expect(Math.abs(mid[ch]! - (orange[ch]! + blue[ch]!) / 2)).toBeLessThan(4);
    }
    expect(Math.abs(f[13]![0] - orange[0])).toBeLessThan(3); // before it: all orange
    expect(Math.abs(f[37]![2] - blue[2])).toBeLessThan(3); // after it: all blue
  }, 60_000);

  it('applies colour with the preview’s maths (CSS filter functions)', async () => {
    const out = await render('color.mp4', [
      clip('a', 'orange.mp4', 'v1', 0, 0.4, 0, {
        color: { brightness: 0.5, contrast: 1, saturation: 1 },
      }),
      clip('b', 'orange.mp4', 'v1', 0.4, 0.4, 0, {
        color: { brightness: 1, contrast: 1, saturation: 0 },
      }),
      clip('c', 'orange.mp4', 'v1', 0.8, 0.4, 0, {
        color: { brightness: 1, contrast: 1.5, saturation: 1 },
      }),
      clip('d', 'orange.mp4', 'v1', 1.2, 0.4),
    ]);
    const f = await frameRgb(out);
    const [r, g, b] = f[35]!; // untouched orange ≈ 200, 100, 50
    const half = f[5]!;
    // Lossy H.264 + 4:2:0 round trip: allow a few levels, as for the other colour checks.
    expect(Math.abs(half[0] - r / 2)).toBeLessThan(4);
    expect(Math.abs(half[1] - g / 2)).toBeLessThan(4);
    const y = 0.213 * r + 0.715 * g + 0.072 * b;
    for (const ch of f[15]!) expect(Math.abs(ch - y)).toBeLessThan(4);
    const k = f[25]!;
    expect(Math.abs(k[0] - Math.min(255, (r - 127.5) * 1.5 + 127.5))).toBeLessThan(4);
    expect(Math.abs(k[2] - Math.max(0, (b - 127.5) * 1.5 + 127.5))).toBeLessThan(4);
  }, 60_000);

  it('applies sepia and hue rotation with the CSS matrices', async () => {
    const out = await render('sepia-hue.mp4', [
      clip('a', 'orange.mp4', 'v1', 0, 0.4, 0, {
        color: { brightness: 1, contrast: 1, saturation: 1, sepia: 1 },
      }),
      clip('b', 'orange.mp4', 'v1', 0.4, 0.4, 0, {
        color: { brightness: 1, contrast: 1, saturation: 1, hue: 120 },
      }),
      clip('c', 'orange.mp4', 'v1', 0.8, 0.4),
    ]);
    const f = await frameRgb(out);
    const src = f[25]!;
    const apply = (m: number[][]) =>
      m.map((row) =>
        Math.min(255, Math.max(0, row[0]! * src[0]! + row[1]! * src[1]! + row[2]! * src[2]!)),
      );
    const sepia = apply(sepiaMatrix(1));
    const hue = apply(hueMatrix(120));
    for (let ch = 0; ch < 3; ch++) {
      expect(Math.abs(f[5]![ch]! - sepia[ch]!)).toBeLessThan(5);
      expect(Math.abs(f[15]![ch]! - hue[ch]!)).toBeLessThan(5);
    }
  }, 60_000);

  it('fades from black, and composites a transparent title on top', async () => {
    const png = new Uint8Array(await readFile(file('title.png')));
    const out = await render(
      'fade-title.mp4',
      [
        clip('a', 'orange.mp4', 'v1', 0, 1.6, 0, { fadeInUs: 0.8 * S }),
        {
          id: 't',
          trackId: 'v2',
          mediaId: '',
          name: 'Title',
          kind: 'title',
          start: 0.8 * S,
          duration: 0.8 * S,
          in: 0,
          sourceDuration: null,
        },
      ],
      { t: png },
    );
    const f = await frameRgb(out);
    expect(luma(f[0]!)).toBeLessThan(5); // starts black
    const fullR = f[19]![0];
    expect(Math.abs(f[10]![0] - fullR / 2)).toBeLessThan(6); // half way through the fade
    // The title's white box covers a quarter of the frame (160×120 of 320×240).
    expect(Math.abs(f[30]![0] - (0.25 * 255 + 0.75 * fullR))).toBeLessThan(6);
  }, 60_000);

  it('lays logo-transition frames over the cut, frame for frame', async () => {
    const png = new Uint8Array(await readFile(file('logo.png')));
    // A cut at 1.2 s with a 0.8 s logo: frames 20–39 at 25 fps (0.8 s to 1.6 s).
    const out = await render(
      'logo.mp4',
      [
        clip('a', 'orange.mp4', 'v1', 0, 1.2),
        clip('b', 'blue.mp4', 'v1', 1.2, 1.2, 0, { logoInUs: 0.8 * S }),
      ],
      undefined,
      { b: { first: 20, frames: Array.from({ length: 20 }, () => png) } },
    );
    const f = await frameRgb(out);
    const near = (c: Rgb, want: Rgb) =>
      expect(Math.max(...c.map((v, i) => Math.abs(v - want[i]!)))).toBeLessThan(6);
    near(f[19]!, [200, 100, 50]); // orange, before the logo
    near(f[20]!, [100, 177.5, 25]); // half green over orange
    near(f[30]!, [25, 177.5, 100]); // half green over blue (after the cut)
    near(f[39]!, [25, 177.5, 100]);
    near(f[40]!, [50, 100, 200]); // blue, logo gone
  }, 60_000);

  it('plays a stinger over the cut with its alpha and its sound', async () => {
    // Cut at 1.2 s, stinger cut point 0.5 s into its 1 s: it starts at 0.7 s, snapped to the
    // 25 fps grid (0.72 s), so it covers frames 18 to 42.
    const out = await render(
      'stinger.mp4',
      [
        clip('a', 'orange.mp4', 'v1', 0, 1.2),
        clip('b', 'blue.mp4', 'v1', 1.2, 1.2, 0, { stinger: 'molloy-3d' }),
      ],
      undefined,
      undefined,
      {
        'molloy-3d': {
          mediaId: info['stinger.webm']!.id,
          durationUs: info['stinger.webm']!.durationUs!,
          cutUs: 0.5 * S,
        },
      },
    );
    const f = await frameRgb(out);
    const near = (c: Rgb, want: Rgb) =>
      expect(Math.max(...c.map((v, i) => Math.abs(v - want[i]!)))).toBeLessThan(8);
    near(f[17]!, [200, 100, 50]); // orange, before the stinger
    near(f[18]!, [100, 177.5, 25]); // half green over orange (alpha kept)
    near(f[42]!, [25, 177.5, 100]); // half green over blue
    near(f[43]!, [50, 100, 200]); // blue, stinger over
    const a = await samples(out);
    expect(rms(a, 0.1, 0.6)).toBeLessThan(0.001);
    expect(rms(a, 0.8, 1.6)).toBeGreaterThan(0.05); // FFmpeg's sine is 1/8 full scale (RMS 0.088)
  }, 60_000);

  it('shapes audio with keyframes and fades', async () => {
    const out = await render('audio.mp4', [
      clip('a', 'tone.wav', 'a1', 0, 4, 0, {
        keyframes: [
          { t: 1 * S, db: 0 },
          { t: 3 * S, db: -20 },
        ],
        fadeOutUs: 0.5 * S,
      }),
    ]);
    const x = await samples(out);
    const ref = rms(x, 0.2, 0.8); // 0 dB section
    expect(dB(rms(x, 1.95, 2.05) / ref)).toBeCloseTo(-10, 0); // half way down the ramp
    expect(dB(rms(x, 3.0, 3.4) / ref)).toBeCloseTo(-20, 0);
    expect(rms(x, 3.9, 3.98)).toBeLessThan(rms(x, 3.0, 3.4) * 0.3); // fading out
  }, 60_000);
});
