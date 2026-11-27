import { describe, expect, it } from 'vitest';
import { bucketMax } from './waveform';
import {
  errorMessage,
  fileName,
  formatBitRate,
  formatBytes,
  formatDuration,
  formatFps,
} from './format';

describe('formatDuration', () => {
  it('formats short, long and precise durations', () => {
    expect(formatDuration(5_000_000)).toBe('0:05');
    expect(formatDuration(754_900_000)).toBe('12:34');
    expect(formatDuration(3_723_000_000)).toBe('1:02:03');
    expect(formatDuration(5_033_400, true)).toBe('0:05.033');
    expect(formatDuration(null)).toBe('—');
  });
});

describe('formatFps', () => {
  it('shows integer and NTSC rates', () => {
    expect(formatFps({ num: 30, den: 1 })).toBe('30');
    expect(formatFps({ num: 30000, den: 1001 })).toBe('29.97');
    expect(formatFps({ num: 24000, den: 1001 })).toBe('23.976');
    expect(formatFps(null)).toBe('—');
  });
});

describe('misc formatters', () => {
  it('formats sizes and bit rates', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(250 * 1024 * 1024)).toBe('250 MB');
    expect(formatBitRate(8_000_000)).toBe('8.0 Mb/s');
    expect(formatBitRate(128_000)).toBe('128 kb/s');
  });

  it('extracts file names from Windows and POSIX paths', () => {
    expect(fileName('C:\\Videos\\clip.mp4')).toBe('clip.mp4');
    expect(fileName('/home/me/a b.mov')).toBe('a b.mov');
  });

  it('strips the Electron IPC error prefix', () => {
    const err = new Error("Error invoking remote method 'media:probe': Error: File not found");
    expect(errorMessage(err)).toBe('File not found');
    expect(errorMessage('plain')).toBe('plain');
  });
});

describe('bucketMax', () => {
  it('downsamples by max and upsamples by repetition', () => {
    expect(bucketMax([1, 5, 2, 8, 3, 0], 3)).toEqual([5, 8, 3]);
    expect(bucketMax([4, 9], 4)).toEqual([4, 4, 9, 9]);
    expect(bucketMax([], 3)).toEqual([0, 0, 0]);
  });
});
