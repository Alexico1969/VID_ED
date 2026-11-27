import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExportRequest } from '@shared/export';
import type { MediaInfo } from '@shared/media';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import { ExportCancelled, Exporter } from './exporter';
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

async function decode(args: string[]): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await runProcess(tools!.ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], {
    onStdout: (c) => chunks.push(c),
  });
  return Buffer.concat(chunks);
}

/** Mean luma (full-range gray) of every frame, decoded at 32×24. */
async function frameMeans(file: string): Promise<number[]> {
  const raw = await decode([
    '-i',
    file,
    '-vf',
    'scale=32:24:flags=area,format=gray',
    '-f',
    'rawvideo',
    '-',
  ]);
  const size = 32 * 24;
  const means: number[] = [];
  for (let off = 0; off + size <= raw.length; off += size) {
    let sum = 0;
    for (let i = off; i < off + size; i++) sum += raw[i]!;
    means.push(sum / size);
  }
  return means;
}

/** Mono float samples at 48 kHz. */
async function samples(file: string): Promise<Float32Array> {
  const raw = await decode(['-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
}

const rms = (x: Float32Array, from: number, to: number) => {
  let sum = 0;
  const a = Math.floor(from * 48000);
  const b = Math.floor(to * 48000);
  for (let i = a; i < b; i++) sum += x[i]! * x[i]!;
  return Math.sqrt(sum / (b - a));
};

describe.skipIf(!tools)('export with real FFmpeg', () => {
  let dir: string;
  let media: MediaService;
  let exporter: Exporter;
  const info: Record<string, MediaInfo> = {};
  const file = (n: string) => join(dir, n);

  beforeAll(async () => {
    const { ffmpeg } = tools!;
    dir = await mkdtemp(join(tmpdir(), 'videoed-export-test-'));
    const q = ['-hide_banner', '-loglevel', 'error', '-y'];
    await Promise.all([
      // Frame n of ramp.mp4 has luma 16 + 4·(n mod 50): the picture says which frame it is.
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        `color=black:s=${W}x${H}:r=25:d=4,format=gray,geq=lum='16+4*mod(N,50)',format=yuv420p`,
        '-c:v',
        'libx264',
        '-crf',
        '8',
        '-g',
        '50',
        file('ramp.mp4'),
      ]),
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=1000:duration=2:sample_rate=48000',
        file('tone.wav'),
      ]),
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'color=c=0xC8C8C8:s=160x120',
        '-frames:v',
        '1',
        file('still.png'),
      ]),
    ]);
    media = new MediaService(join(dir, 'cache'), async () => tools!);
    for (const n of ['ramp.mp4', 'tone.wav', 'still.png']) info[n] = await media.probe(file(n));
    exporter = new Exporter(
      async () => tools!.ffmpeg,
      (id) => media.get(id),
    );
  }, 60_000);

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
  });

  /**
   * 0.0–0.8  V1 ramp from source frame 10      → output frames 0–19 show source 10–29
   * 0.8–1.2  gap                                → frames 20–29 black
   * 1.2–1.6  V1 ramp from source frame 0       → frames 30–39 show source 0–9 …
   * 1.4–1.6  V2 still (gray 200) on top         → … except 35–39, covered by the still
   * 0.2–0.7  A1 tone
   */
  const timeline = (): Timeline => ({
    ...emptyTimeline(),
    fps: FPS,
    width: W,
    height: H,
    clips: [
      clip('a', 'ramp.mp4', 'v1', 0, 0.8, 0.4),
      clip('b', 'ramp.mp4', 'v1', 1.2, 0.4, 0),
      clip('s', 'still.png', 'v2', 1.4, 0.2),
      clip('t', 'tone.wav', 'a1', 0.2, 0.5),
    ],
  });
  const req = (presetId: ExportRequest['presetId'], name: string): ExportRequest => ({
    timeline: timeline(),
    presetId,
    width: W,
    height: H,
    outputPath: file(name),
  });

  it('renders every frame from the right source frame, with gaps black and V2 on top', async () => {
    const progress: number[] = [];
    const out = await exporter.run(req('h264', 'out.mp4'), (p) => progress.push(p));
    expect(out).toBe(file('out.mp4'));
    expect(existsSync(`${out}.part`)).toBe(false);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);

    const means = await frameMeans(out);
    expect(means).toHaveLength(40);
    const expected = (f: number) =>
      f < 20 ? 16 + 4 * (10 + f) : f < 30 ? 0 : f < 35 ? 16 + 4 * (f - 30) : 200;
    const off = means
      .map((m, f) => ({ f, got: Math.round(m), want: expected(f) }))
      .filter((x) => Math.abs(x.got - x.want) > 3);
    expect(off).toEqual([]);

    const probed = await media.probe(out);
    expect(probed.video).toMatchObject({
      codec: 'h264',
      width: W,
      height: H,
      fps: FPS,
      pixFmt: 'yuv420p',
    });
    expect(probed.audio).toMatchObject({ codec: 'aac', sampleRate: 48000, channels: 2 });
  }, 60_000);

  it('places audio at its timeline position and fills the rest with silence', async () => {
    const x = await samples(file('out.mp4'));
    expect(x.length / 48000).toBeCloseTo(1.6, 1);
    expect(rms(x, 0, 0.18)).toBeLessThan(0.002);
    expect(rms(x, 0.25, 0.65)).toBeGreaterThan(0.05);
    expect(rms(x, 0.75, 1.55)).toBeLessThan(0.002);
    const onset = x.findIndex((v) => Math.abs(v) > 0.02) / 48000;
    expect(Math.abs(onset - 0.2)).toBeLessThan(0.005);
  }, 60_000);

  it('exports ProRes and HEVC with the preset codecs', async () => {
    const prores = await media.probe(await exporter.run(req('prores', 'out.mov'), () => {}));
    expect(prores.video).toMatchObject({ codec: 'prores', pixFmt: 'yuv422p10le' });
    expect(prores.audio?.codec).toBe('pcm_s16le');

    const hevc = await media.probe(await exporter.run(req('hevc', 'out-hevc.mp4'), () => {}));
    expect(hevc.video?.codec).toBe('hevc');
    expect(hevc.durationUs! / S).toBeCloseTo(1.6, 1);
  }, 120_000);

  it('cancels, removes the partial file, and refuses overlapping exports', async () => {
    // A minute of 1080p HEVC is slow enough to cancel mid-way.
    const long: ExportRequest = {
      timeline: {
        ...emptyTimeline(),
        fps: FPS,
        width: 1920,
        height: 1080,
        clips: [clip('s', 'still.png', 'v1', 0, 60)],
      },
      presetId: 'hevc',
      width: 1920,
      height: 1080,
      outputPath: file('long.mp4'),
    };
    let started!: () => void;
    const begun = new Promise<void>((r) => (started = r));
    const job = exporter.run(long, (p) => p > 0 && started());
    await expect(exporter.run(req('h264', 'other.mp4'), () => {})).rejects.toThrow(
      /already running/,
    );
    await Promise.race([begun, new Promise((r) => setTimeout(r, 5000))]);
    exporter.cancel();
    await expect(job).rejects.toBeInstanceOf(ExportCancelled);
    expect(exporter.busy).toBe(false);
    const left = await readdir(dir);
    expect(left.filter((f) => f.startsWith('long'))).toEqual([]);
  }, 60_000);
});
