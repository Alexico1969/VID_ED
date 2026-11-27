import { describe, expect, it } from 'vitest';
import { PeakAccumulator } from './waveform';

function pcm(samples: number[]): Uint8Array {
  const buf = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => buf.writeInt16LE(s, i * 2));
  return buf;
}

describe('PeakAccumulator', () => {
  it('takes the absolute max per bucket and scales to 0–255', () => {
    const acc = new PeakAccumulator(4);
    acc.push(pcm([0, 100, -16384, 50, 32767, 0, 0, 0, -32768, 1]));
    // Buckets: [0,100,-16384,50] [32767,0,0,0] [-32768,1] (partial)
    expect(acc.finish()).toEqual([128, 255, 255]);
  });

  it('handles samples split across chunk boundaries', () => {
    const whole = pcm([1000, -2000, 3000, -32768, 12345, 7]);
    const expected = (() => {
      const a = new PeakAccumulator(2);
      a.push(whole);
      return a.finish();
    })();

    for (const splitAt of [1, 3, 5, 7, 11]) {
      const acc = new PeakAccumulator(2);
      acc.push(whole.subarray(0, splitAt));
      acc.push(whole.subarray(splitAt));
      expect(acc.finish(), `split at ${splitAt}`).toEqual(expected);
    }
  });

  it('returns no peaks for no input', () => {
    expect(new PeakAccumulator(80).finish()).toEqual([]);
  });
});
