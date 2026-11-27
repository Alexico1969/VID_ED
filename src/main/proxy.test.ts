import { describe, expect, it } from 'vitest';
import type { MediaInfo } from '@shared/media';
import { PROXY_GOP, ProgressParser, proxyArgs } from './proxy';

describe('ProgressParser', () => {
  it('reports increasing fractions from out_time_us, split across chunks, then 1 at the end', () => {
    const seen: number[] = [];
    const p = new ProgressParser(10_000_000, (f) => seen.push(f));
    p.push('frame=10\nout_time_us=2500');
    p.push('000\nspeed=4x\nout_time_us=5000000\r\n');
    p.push('out_time_us=4000000\n'); // going backwards is ignored
    p.push('out_time_ms=7500000\nprogress=continue\n');
    p.push('progress=end\n');
    expect(seen).toEqual([0.25, 0.5, 0.75, 1]);
  });

  it('caps at 0.999 until FFmpeg says it is done, and copes with unknown duration', () => {
    const seen: number[] = [];
    new ProgressParser(1_000_000, (f) => seen.push(f)).push('out_time_us=5000000\n');
    expect(seen).toEqual([0.999]);

    const noDur: number[] = [];
    const p = new ProgressParser(null, (f) => noDur.push(f));
    p.push('out_time_us=5000000\nprogress=end\n');
    expect(noDur).toEqual([1]);
  });
});

describe('proxyArgs', () => {
  const base = { path: 'C:\\in.mov', durationUs: 1 } as MediaInfo;

  it('encodes video and audio with short GOPs and no B-frames', () => {
    const args = proxyArgs(
      { ...base, video: {} as MediaInfo['video'], audio: {} as MediaInfo['audio'] },
      'out.mp4',
    );
    const s = args.join(' ');
    expect(s).toContain('-map 0:v:0');
    expect(s).toContain('-map 0:a:0');
    expect(s).toContain(`-g ${PROXY_GOP} -bf 0`);
    expect(s).toContain('libx264');
    expect(args.at(-1)).toBe('out.mp4');
    expect(args[args.indexOf('-i') + 1]).toBe('C:\\in.mov');
  });

  it('skips missing streams', () => {
    const s = proxyArgs({ ...base, video: null, audio: {} as MediaInfo['audio'] }, 'o.mp4').join(
      ' ',
    );
    expect(s).not.toContain('0:v:0');
    expect(s).toContain('0:a:0');
  });
});
