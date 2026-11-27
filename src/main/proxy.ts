import type { MediaInfo } from '@shared/media';
import { runProcess } from './process';

/** Proxy frame height. 540p keeps several simultaneous streams cheap to decode. */
export const PROXY_HEIGHT = 540;
/** Short GOPs without B-frames make seeking and scrubbing proxies fast. */
export const PROXY_GOP = 15;

/**
 * Reads FFmpeg's `-progress pipe:1` key=value stream and reports completion 0–1.
 * Lines may be split across chunks.
 */
export class ProgressParser {
  private carry = '';
  private last = 0;

  constructor(
    private readonly durationUs: number | null,
    private readonly onProgress: (fraction: number) => void,
  ) {}

  push(chunk: Buffer | string): void {
    const text = this.carry + chunk.toString();
    const lines = text.split(/\r?\n/);
    this.carry = lines.pop() ?? '';
    for (const line of lines) this.line(line.trim());
  }

  private line(line: string): void {
    if (line === 'progress=end') return this.report(1);
    const m = /^out_time_(?:us|ms)=(\d+)$/.exec(line);
    if (!m || !this.durationUs) return;
    // FFmpeg reports out_time_ms in microseconds too (a long-standing naming quirk).
    this.report(Math.min(0.999, Number(m[1]) / this.durationUs));
  }

  private report(fraction: number): void {
    if (fraction <= this.last && fraction !== 1) return;
    this.last = fraction;
    this.onProgress(fraction);
  }
}

export function proxyArgs(info: MediaInfo, out: string): string[] {
  const video = info.video
    ? [
        '-map',
        '0:v:0',
        '-vf',
        `scale=-2:'trunc(min(${PROXY_HEIGHT},ih)/2)*2'`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-g',
        String(PROXY_GOP),
        '-bf',
        '0',
      ]
    : [];
  const audio = info.audio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k', '-ac', '2'] : [];
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-progress',
    'pipe:1',
    '-y',
    '-i',
    info.path,
    ...video,
    ...audio,
    '-movflags',
    '+faststart',
    out,
  ];
}

/** Transcodes `info` into a preview-friendly H.264/AAC MP4 at `out`. */
export async function makeProxy(
  ffmpeg: string,
  info: MediaInfo,
  out: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const parser = new ProgressParser(info.durationUs, onProgress);
  await runProcess(ffmpeg, proxyArgs(info, out), { onStdout: (c) => parser.push(c), signal });
}
