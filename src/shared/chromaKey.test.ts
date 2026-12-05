import { describe, expect, it } from 'vitest';
import {
  applyKey,
  DEFAULT_KEY,
  keyAlpha,
  keyFilters,
  normalizeKey,
  rgbToHex,
  spillChannel,
} from './chromaKey';

describe('chroma key', () => {
  it('clamps settings into range', () => {
    expect(normalizeKey({ color: '#00FF00', similarity: 0, blend: 2, spill: -1 })).toEqual({
      color: '#00ff00',
      similarity: 0.01,
      blend: 0.5,
      spill: 0,
    });
    expect(normalizeKey({ ...DEFAULT_KEY, color: 'green' }).color).toBe(DEFAULT_KEY.color);
  });

  it('removes spill only from green or blue keys', () => {
    expect(spillChannel('#00b140')).toBe('green');
    expect(spillChannel('#1040e0')).toBe('blue');
    expect(spillChannel('#000000')).toBeNull();
    expect(spillChannel('#ff0000')).toBeNull();
    expect(spillChannel('#808080')).toBeNull();
  });

  it('keys within tolerance, ramps over the softness, keeps the rest', () => {
    const k: [number, number, number] = [0, 255, 0];
    expect(keyAlpha(0, 250, 0, k, 0.2, 0.1)).toBe(0);
    expect(keyAlpha(255, 0, 255, k, 0.2, 0.1)).toBe(255);
    const mid = keyAlpha(0, 255 - 0.25 * 255 * Math.sqrt(3), 0, k, 0.2, 0.1);
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(155);
    expect(keyAlpha(0, 200, 0, k, 0.2, 0)).toBe(0); // hard edge
  });

  it('keys pixels in place, and shows the matte on request', () => {
    const px = () => new Uint8ClampedArray([0, 177, 64, 255, 200, 40, 40, 255]);
    const a = px();
    applyKey(a, DEFAULT_KEY);
    expect(a[3]).toBe(0);
    expect(a[7]).toBe(255);
    expect([...a.slice(4, 7)]).toEqual([200, 40, 40]);
    const m = px();
    applyKey(m, DEFAULT_KEY, true);
    expect([...m]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  });

  it('pulls green spill out of kept pixels', () => {
    const p = new Uint8ClampedArray([180, 220, 160, 255]); // greenish skin tone
    applyKey(p, { ...DEFAULT_KEY, spill: 1 });
    expect(p[1]).toBeLessThan(220);
    expect([p[0], p[2]]).toEqual([180, 160]);
  });

  it('becomes FFmpeg filters', () => {
    expect(keyFilters(DEFAULT_KEY)).toEqual([
      'format=rgba',
      'colorkey=color=0x00b140:similarity=0.250000:blend=0.080000',
      'despill=type=green:mix=0.5:expand=0:red=0:green=-0.500000:blue=0:brightness=0:alpha=0',
    ]);
    expect(keyFilters({ ...DEFAULT_KEY, color: '#000000' })).toHaveLength(2);
    expect(keyFilters({ ...DEFAULT_KEY, spill: 0 })).toHaveLength(2);
  });

  it('formats picked colours', () => {
    expect(rgbToHex(0, 177.4, 300)).toBe('#00b1ff');
  });
});
