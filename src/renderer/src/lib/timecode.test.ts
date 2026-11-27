import { describe, expect, it } from 'vitest';
import {
  formatTimecode,
  frameAt,
  frameCount,
  frameTime,
  lastFrameIndex,
  nextShuttleRate,
} from './timecode';

const f25 = { num: 25, den: 1 };
const ntsc = { num: 30000, den: 1001 };

describe('frame math', () => {
  it('maps times to frames and back without drifting', () => {
    for (const fps of [f25, ntsc, { num: 24000, den: 1001 }]) {
      for (const n of [0, 1, 2, 29, 30, 1799, 107_892]) {
        expect(frameAt(frameTime(n, fps), fps)).toBe(n);
      }
    }
  });

  it('treats exact frame boundaries as the new frame despite float error', () => {
    // 3 * (1001/30000) is 0.1001 but evaluates to 0.10009999999999999.
    expect(frameAt((3 * 1001) / 30000, ntsc)).toBe(3);
    expect(frameAt(0, ntsc)).toBe(0);
    expect(frameAt(-1, ntsc)).toBe(0);
  });

  it('counts frames and finds the last one', () => {
    expect(frameCount(2, f25)).toBe(50);
    expect(lastFrameIndex(2, f25)).toBe(49);
    expect(frameCount(8.008, ntsc)).toBe(240);
    expect(lastFrameIndex(0, f25)).toBe(0);
  });
});

describe('formatTimecode', () => {
  it('formats HH:MM:SS:FF', () => {
    expect(formatTimecode(0, f25)).toBe('00:00:00:00');
    expect(formatTimecode(24, f25)).toBe('00:00:00:24');
    expect(formatTimecode(25, f25)).toBe('00:00:01:00');
    expect(formatTimecode(25 * 3661 + 7, f25)).toBe('01:01:01:07');
  });

  it('counts 29.97 fps at a nominal 30 (non-drop-frame)', () => {
    expect(formatTimecode(29, ntsc)).toBe('00:00:00:29');
    expect(formatTimecode(30, ntsc)).toBe('00:00:01:00');
  });
});

describe('nextShuttleRate', () => {
  it('ramps forward and reverse, and K stops', () => {
    const seq = (keys: string, start = 0) =>
      [...keys].reduce<number[]>((acc, k) => {
        acc.push(nextShuttleRate(acc.at(-1) ?? start, k as 'j' | 'k' | 'l'));
        return acc;
      }, []);
    expect(seq('lllll')).toEqual([1, 2, 4, 8, 8]);
    expect(seq('jjjjj')).toEqual([-1, -2, -4, -8, -8]);
    expect(seq('llj')).toEqual([1, 2, -1]);
    expect(seq('jjl')).toEqual([-1, -2, 1]);
    expect(seq('llk')).toEqual([1, 2, 0]);
  });
});
