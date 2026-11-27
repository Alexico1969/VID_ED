import type { MediaInfo, Waveform } from '@shared/media';
import { runProcess } from './process';

export const WAVEFORM_SAMPLE_RATE = 8000;
export const PEAKS_PER_SECOND = 100;

/**
 * Reduces a stream of signed 16-bit little-endian mono PCM into peak buckets (0–255).
 * Chunks may split a sample across boundaries.
 */
export class PeakAccumulator {
  private readonly peaks: number[] = [];
  private current = 0;
  private count = 0;
  private carry: number | null = null;

  constructor(private readonly samplesPerPeak: number) {}

  push(chunk: Uint8Array): void {
    let i = 0;
    if (this.carry !== null && chunk.length > 0) {
      const word = (chunk[0]! << 8) | this.carry;
      this.add((word << 16) >> 16);
      this.carry = null;
      i = 1;
    }
    for (; i + 1 < chunk.length; i += 2) {
      const word = chunk[i]! | (chunk[i + 1]! << 8);
      this.add((word << 16) >> 16);
    }
    if (i < chunk.length) this.carry = chunk[i]!;
  }

  finish(): number[] {
    if (this.count > 0) this.flush();
    return this.peaks;
  }

  private add(sample: number): void {
    const amp = Math.abs(sample);
    if (amp > this.current) this.current = amp;
    if (++this.count === this.samplesPerPeak) this.flush();
  }

  private flush(): void {
    this.peaks.push(Math.min(255, Math.round((this.current / 32768) * 255)));
    this.current = 0;
    this.count = 0;
  }
}

/** Decodes the first audio stream to low-rate mono PCM and returns its peaks. */
export async function makeWaveform(ffmpeg: string, info: MediaInfo): Promise<Waveform> {
  const acc = new PeakAccumulator(WAVEFORM_SAMPLE_RATE / PEAKS_PER_SECOND);
  await runProcess(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      info.path,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(WAVEFORM_SAMPLE_RATE),
      '-f',
      's16le',
      '-',
    ],
    { onStdout: (chunk) => acc.push(chunk) },
  );
  return { peaksPerSecond: PEAKS_PER_SECOND, peaks: acc.finish() };
}
