import { describe, expect, it } from 'vitest';
import { TEXT_FX, textFxAt, textFxDef, textFxFrames } from './textFx';
import type { TextFxTemplate, TitleStyle } from './timeline';

const S = 1_000_000;
const style = (template: TextFxTemplate, text = 'ACCESS GRANTED'): TitleStyle => ({
  text,
  size: 0.1,
  color: '#ffffff',
  position: 'center',
  bold: true,
  background: false,
  template,
});
const ids = Object.keys(TEXT_FX) as TextFxTemplate[];

describe('text effects', () => {
  it.each(ids)('%s covers every frame: in, a repeating hold, out', (id) => {
    for (const fps of [
      { num: 30, den: 1 },
      { num: 24000, den: 1001 },
    ]) {
      const f = textFxFrames(style(id), 6 * S, fps);
      expect(f.inCount).toBeGreaterThan(0);
      expect(f.outStart).toBeGreaterThan(f.inCount);
      expect(f.total).toBeGreaterThan(f.outStart);
      expect(textFxAt(0, f)).toEqual({ part: 'in', u: 0, t: 0 });
      expect(textFxAt(f.inCount, f)).toEqual({ part: 'hold', u: 0, t: 0 });
      expect(textFxAt(f.outStart, f)).toEqual({ part: 'out', u: 0, t: 0 });
      // The export renders one turn of the loop and repeats it.
      for (let k = f.inCount; k + f.loop < f.outStart; k++)
        expect(textFxAt(k + f.loop, f)).toEqual(textFxAt(k, f));
    }
  });

  it('takes longer to type longer text', () => {
    const fps = { num: 30, den: 1 };
    const n = (text: string) => textFxFrames(style('fx-terminal', text), 9 * S, fps).inCount;
    expect(n('A much longer line of text')).toBeGreaterThan(n('Hi'));
  });

  it('squeezes the animation into short clips', () => {
    const f = textFxFrames(style('fx-torch'), 0.5 * S, { num: 30, den: 1 });
    expect(f.total).toBe(15);
    expect(f.inCount).toBeLessThanOrEqual(f.outStart);
    expect(f.outStart).toBeLessThanOrEqual(15);
  });

  it('are not plain titles', () => {
    expect(textFxDef({ ...style('fx-lock'), template: undefined })).toBeUndefined();
    const slyce = textFxDef({ ...style('fx-torch'), brand: 'slyce-alliance' })!;
    expect(slyce.label).toBe('Laser cut');
    expect(slyce.outUs).toBe(TEXT_FX['fx-torch'].outUs); // same timing, other colours
    expect(textFxDef({ ...style('fx-lock'), template: 'molloy-banner' })).toBeUndefined();
  });
});
