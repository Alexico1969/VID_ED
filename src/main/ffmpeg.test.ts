import { describe, expect, it } from 'vitest';
import { detectFfmpeg, parseVersion, type Runner } from './ffmpeg';

describe('parseVersion', () => {
  it('parses gyan.dev Windows builds', () => {
    const out =
      'ffmpeg version 9.0.1-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers\nbuilt with gcc';
    expect(parseVersion('ffmpeg', out)).toBe('9.0.1-full_build-www.gyan.dev');
  });

  it('parses plain and git builds', () => {
    expect(parseVersion('ffprobe', 'ffprobe version 7.1 Copyright')).toBe('7.1');
    expect(parseVersion('ffmpeg', 'ffmpeg version N-118000-gabc123 Copyright')).toBe(
      'N-118000-gabc123',
    );
  });

  it('handles CRLF and rejects the wrong tool or junk', () => {
    expect(parseVersion('ffmpeg', 'ffmpeg version 6.0\r\nmore')).toBe('6.0');
    expect(parseVersion('ffmpeg', 'ffprobe version 6.0')).toBeNull();
    expect(parseVersion('ffmpeg', '')).toBeNull();
  });
});

describe('detectFfmpeg', () => {
  const fakeRunner =
    (available: Record<string, string>): Runner =>
    async (cmd) => {
      const out = available[cmd];
      if (out === undefined) throw new Error('spawn ENOENT');
      return out;
    };

  it('finds both tools on PATH', async () => {
    const status = await detectFfmpeg(
      {},
      fakeRunner({ ffmpeg: 'ffmpeg version 9.0 x', ffprobe: 'ffprobe version 9.0 x' }),
    );
    expect(status.ffmpeg).toEqual({ path: 'ffmpeg', version: '9.0' });
    expect(status.ffprobe).toEqual({ path: 'ffprobe', version: '9.0' });
    expect(status.errors).toEqual([]);
  });

  it('prefers env overrides', async () => {
    const status = await detectFfmpeg(
      { VIDEOED_FFMPEG: 'C:\\ff\\ffmpeg.exe', VIDEOED_FFPROBE: 'C:\\ff\\ffprobe.exe' },
      fakeRunner({
        'C:\\ff\\ffmpeg.exe': 'ffmpeg version 8.0 x',
        'C:\\ff\\ffprobe.exe': 'ffprobe version 8.0 x',
      }),
    );
    expect(status.ffmpeg?.path).toBe('C:\\ff\\ffmpeg.exe');
    expect(status.ffprobe?.version).toBe('8.0');
  });

  it('reports a missing tool without failing the other', async () => {
    const status = await detectFfmpeg({}, fakeRunner({ ffmpeg: 'ffmpeg version 9.0 x' }));
    expect(status.ffmpeg?.version).toBe('9.0');
    expect(status.ffprobe).toBeNull();
    expect(status.errors).toHaveLength(1);
    expect(status.errors[0]).toMatch(/ffprobe.*VIDEOED_FFPROBE/);
  });

  it('detects the real FFmpeg install when present', async () => {
    const status = await detectFfmpeg();
    // Informational only: CI machines may not have FFmpeg.
    if (status.ffmpeg) expect(status.ffmpeg.version.length).toBeGreaterThan(0);
  });
});
