import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectFfmpeg } from './ffmpeg';
import { MediaService, type Tools } from './media';
import { runProcess } from './process';

const status = await detectFfmpeg();
const tools: Tools | null =
  status.ffmpeg && status.ffprobe
    ? { ffmpeg: status.ffmpeg.path, ffprobe: status.ffprobe.path }
    : null;

// Generates real media with FFmpeg's built-in test sources, then runs the full pipeline.
describe.skipIf(!tools)('MediaService with real FFmpeg', () => {
  let dir: string;
  let cache: string;
  let service: MediaService;
  const file = (name: string) => join(dir, name);

  beforeAll(async () => {
    const { ffmpeg } = tools!;
    dir = await mkdtemp(join(tmpdir(), 'videoed-test-'));
    cache = join(dir, 'cache');
    const q = ['-hide_banner', '-loglevel', 'error', '-y'];
    await Promise.all([
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=640x360:rate=25:duration=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        file('clip.mp4'),
      ]),
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:duration=3:sample_rate=48000',
        file('tone.wav'),
      ]),
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=800x600',
        '-frames:v',
        '1',
        file('still.png'),
      ]),
      // 4:2:2 10-bit ProRes at 1280×720 with PCM audio: needs a proxy on every count.
      runProcess(ffmpeg, [
        ...q,
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=25:duration=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=330:duration=2',
        '-c:v',
        'prores_ks',
        '-profile:v',
        '2',
        '-c:a',
        'pcm_s16le',
        '-shortest',
        file('master.mov'),
      ]),
      writeFile(file('notes.txt'), 'definitely not a video'),
    ]);
    service = new MediaService(cache, async () => tools!);
  }, 60_000);

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('probes, thumbnails and waveforms a video with audio', async () => {
    const info = await service.probe(file('clip.mp4'));
    expect(info.kind).toBe('video');
    expect(info.video).toMatchObject({
      codec: 'h264',
      width: 640,
      height: 360,
      fps: { num: 25, den: 1 },
    });
    expect(info.audio?.codec).toBe('aac');
    expect(info.durationUs).toBeGreaterThan(1_900_000);
    expect(info.durationUs).toBeLessThan(2_200_000);

    const thumb = await service.thumbnail(info.id);
    expect(thumb).toMatch(/^data:image\/jpeg;base64,\/9j\//); // JPEG magic bytes

    const wave = await service.waveform(info.id);
    expect(wave!.peaksPerSecond).toBe(100);
    expect(wave!.peaks.length).toBeGreaterThan(180);
    expect(Math.max(...wave!.peaks)).toBeGreaterThan(20);
  });

  it('handles audio-only files', async () => {
    const info = await service.probe(file('tone.wav'));
    expect(info.kind).toBe('audio');
    expect(info.audio).toMatchObject({ sampleRate: 48000, channels: 1 });
    expect(await service.thumbnail(info.id)).toBeNull();
    const wave = await service.waveform(info.id);
    expect(wave!.peaks.length).toBe(300);
  });

  it('handles still images', async () => {
    const info = await service.probe(file('still.png'));
    expect(info.kind).toBe('image');
    expect(info.durationUs).toBeNull();
    expect(await service.thumbnail(info.id)).toMatch(/^data:image\/jpeg/);
    expect(await service.waveform(info.id)).toBeNull();
  });

  it('caches derived files and deduplicates concurrent requests', async () => {
    const fresh = new MediaService(join(dir, 'cache2'), async () => tools!);
    const info = await fresh.probe(file('clip.mp4'));
    const [a, b] = await Promise.all([fresh.thumbnail(info.id), fresh.thumbnail(info.id)]);
    expect(a).toBe(b);
    const files = await readdir(join(dir, 'cache2', 'v1', info.id));
    expect(files).toEqual(['thumb.jpg']); // no leftover temp files
  });

  it('flags ProRes for a proxy and encodes a 540p H.264/AAC one with progress', async () => {
    const info = await service.probe(file('master.mov'));
    expect(info.proxyReason).toMatch(/ProRes/);
    expect(await service.proxyPath(info.id)).toBeUndefined();

    const progress: number[] = [];
    service.onProxyProgress = (id, f) => {
      if (id === info.id) progress.push(f);
    };
    await service.ensureProxy(info.id);

    const proxy = await service.proxyPath(info.id);
    expect(proxy).toBeDefined();
    const probed = await service.probe(proxy!);
    expect(probed.video).toMatchObject({
      codec: 'h264',
      height: 540,
      width: 960,
      pixFmt: 'yuv420p',
    });
    expect(probed.audio).toMatchObject({ codec: 'aac', channels: 2 });
    expect(probed.proxyReason).toBeNull();
    expect(Math.abs(probed.durationUs! - info.durationUs!)).toBeLessThan(100_000);

    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);
    expect([...progress].sort((x, y) => x - y)).toEqual(progress); // never goes backwards

    // A second request reuses the cached file.
    progress.length = 0;
    await service.ensureProxy(info.id);
    expect(progress).toEqual([1]);
  }, 60_000);

  it('rejects non-media, missing and relative paths with readable errors', async () => {
    await expect(service.probe(file('notes.txt'))).rejects.toThrow(/Unsupported or unreadable/);
    await expect(service.probe(file('missing.mp4'))).rejects.toThrow('File not found');
    await expect(service.probe('relative.mp4')).rejects.toThrow(/absolute path/);
    await expect(service.thumbnail('nope')).rejects.toThrow(/Unknown media id/);
  });
});
