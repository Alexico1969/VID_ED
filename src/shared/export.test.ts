import { describe, expect, it } from 'vitest';
import { even, PRESETS, sizeOptions } from './export';

describe('even', () => {
  it('rounds to even sizes of at least 2', () => {
    expect(even(1081)).toBe(1082);
    expect(even(1079)).toBe(1080);
    expect(even(0)).toBe(2);
  });
});

describe('sizeOptions', () => {
  it('offers the sequence size and smaller standard sizes, never upscaling', () => {
    expect(sizeOptions(1920, 1080).map((o) => [o.width, o.height])).toEqual([
      [1920, 1080],
      [1280, 720],
      [854, 480],
    ]);
    expect(sizeOptions(640, 360)).toHaveLength(1);
  });

  it('scales portrait sequences by their short edge', () => {
    const opts = sizeOptions(2160, 3840);
    expect(opts[0]).toMatchObject({ width: 2160, height: 3840 });
    expect(opts.map((o) => o.label)).toContain('1080p (1080×1920)');
  });

  it('keeps odd sequence sizes even', () => {
    expect(sizeOptions(1279, 721)[0]).toMatchObject({ width: 1280, height: 722 });
  });
});

describe('presets', () => {
  it('pair each container with a matching extension', () => {
    for (const p of Object.values(PRESETS)) expect(p.extension).toBe(p.format);
  });
});
