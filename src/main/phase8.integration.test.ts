import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaInfo } from '@shared/media';
import { emptyTimeline, type Clip } from '@shared/timeline';
import { familiesFor, probeGpuEncoders, tryEncoder } from './encoders';
import { Exporter } from './exporter';
import { detectFfmpeg, setBundledFfmpegDir, type Runner } from './ffmpeg';
import { MediaService, type Tools } from './media';
import { runCapture, runProcess } from './process';

const status = await detectFfmpeg();
const tools: Tools | null =
  status.ffmpeg && status.ffprobe
    ? { ffmpeg: status.ffmpeg.path, ffprobe: status.ffprobe.path }
    : null;
const S = 1_000_000;

describe('bundled FFmpeg', () => {
  it('prefers a copy shipped with the app over PATH, but not over the env overrides', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'videoed-bundled-'));
    const exe = (t: string) => join(dir, process.platform === 'win32' ? `${t}.exe` : t);
    await writeFile(exe('ffmpeg'), '');
    await writeFile(exe('ffprobe'), '');
    const seen: string[] = [];
    const run: Runner = async (cmd) => {
      seen.push(cmd);
      return `${cmd.includes('probe') ? 'ffprobe' : 'ffmpeg'} version 1.0 x`;
    };
    try {
      setBundledFfmpegDir(dir);
      const s = await detectFfmpeg({}, run);
      expect(s.ffmpeg?.path).toBe(exe('ffmpeg'));
      const o = await detectFfmpeg({ VIDEOED_FFMPEG: 'C:\\x\\ffmpeg.exe' }, run);
      expect(o.ffmpeg?.path).toBe('C:\\x\\ffmpeg.exe');
      setBundledFfmpegDir(join(dir, 'missing'));
      expect((await detectFfmpeg({}, run)).ffmpeg?.path).toBe('ffmpeg');
    } finally {
      setBundledFfmpegDir(null);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('encoder families', () => {
  it('offers software first, then only GPU families that work for the preset', () => {
    expect(familiesFor('h264', ['h264_nvenc', 'hevc_qsv'])).toEqual(['software', 'nvenc']);
    expect(familiesFor('hevc', ['h264_nvenc', 'hevc_qsv'])).toEqual(['software', 'qsv']);
    expect(familiesFor('prores', ['h264_nvenc'])).toEqual(['software']);
  });
});

describe.skipIf(!tools)('with real FFmpeg', () => {
  let dir: string;
  let media: MediaService;
  let exporter: Exporter;
  let info: MediaInfo;
  let working: string[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'videoed-p8-'));
    await mkdir(dir, { recursive: true });
    await runProcess(tools!.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x240:rate=25:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      join(dir, 'clip.mp4'),
    ]);
    media = new MediaService(join(dir, 'cache'), async () => tools!);
    info = await media.probe(join(dir, 'clip.mp4'));
    exporter = new Exporter(
      async () => tools!.ffmpeg,
      (id) => media.get(id),
    );
    working = await probeGpuEncoders(tools!.ffmpeg);
  }, 60_000);

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  const clip: () => Clip = () => ({
    id: 'c',
    trackId: 'v1',
    mediaId: info.id,
    name: 'clip.mp4',
    kind: 'video',
    start: 0,
    duration: 3 * S,
    in: 0,
    sourceDuration: info.durationUs,
  });
  const timeline = () => ({
    ...emptyTimeline(),
    fps: { num: 25, den: 1 },
    width: 320,
    height: 240,
    clips: [clip()],
    markers: [
      { id: 'a', t: 0, label: 'Opening' },
      { id: 'b', t: 2 * S, label: 'Ending' },
    ],
  });

  it('rejects encoders that are not there', async () => {
    expect(await tryEncoder(tools!.ffmpeg, 'definitely_not_an_encoder')).toBe(false);
  });

  it('writes markers as chapters', async () => {
    const out = await exporter.run(
      {
        timeline: timeline(),
        presetId: 'h264',
        width: 320,
        height: 240,
        outputPath: join(dir, 'ch.mp4'),
      },
      () => {},
    );
    const json = JSON.parse(
      await runCapture(tools!.ffprobe, [
        '-v',
        'error',
        '-show_chapters',
        '-print_format',
        'json',
        out,
      ]),
    ) as { chapters: Array<{ start_time: string; end_time: string; tags: { title: string } }> };
    expect(
      json.chapters.map((c) => [Number(c.start_time), Number(c.end_time), c.tags.title]),
    ).toEqual([
      [0, 2, 'Opening'],
      [2, 3, 'Ending'],
    ]);
  }, 60_000);

  it('exports with each working GPU encoder', async () => {
    for (const name of working) {
      const [codec, family] = name.split('_') as ['h264' | 'hevc', 'nvenc' | 'qsv' | 'amf'];
      const out = await exporter.run(
        {
          timeline: timeline(),
          presetId: codec,
          encoder: family,
          width: 320,
          height: 240,
          outputPath: join(dir, `${name}.mp4`),
        },
        () => {},
      );
      const probed = await media.probe(out);
      expect(probed.video?.codec).toBe(codec);
      expect(probed.durationUs! / S).toBeCloseTo(3, 1);
    }
  }, 120_000);
});
