import { describe, expect, it } from 'vitest';
import { MIN_DB } from '@shared/effects';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import { addTitle } from '../timeline/ops';
import {
  applyEffect,
  CLIP_EFFECTS,
  cutFor,
  effectById,
  LIBRARY_TABS,
  TEXT_PRESETS,
  BLOCK_PRESETS,
  type EffectContext,
} from './library';

const S = 1_000_000;

/** 25 fps timeline; clips as [id, track, start, duration, kind] in seconds, 10 s sources. */
function tl(...specs: Array<[string, string, number, number, Clip['kind']?]>): Timeline {
  const clips: Clip[] = specs.map(([id, trackId, start, dur, kind = 'video']) => ({
    id,
    trackId,
    mediaId: kind === 'title' ? '' : 'm',
    name: id,
    kind,
    start: start * S,
    duration: dur * S,
    in: S,
    sourceDuration: kind === 'image' || kind === 'title' ? null : 10 * S,
  }));
  return { ...emptyTimeline(), fps: { num: 25, den: 1 }, clips };
}
const ctx: EffectContext = { hasAudio: (c) => c.kind === 'audio' || c.kind === 'video' };
const get = (t: Timeline, id: string) => t.clips.find((c) => c.id === id)!;
const fx = (id: string) => effectById(id)!;

describe('library catalogue', () => {
  it('has unique ids and something in every tab', () => {
    const ids = CLIP_EFFECTS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const adds = [...TEXT_PRESETS, ...BLOCK_PRESETS].map((p) => p.id);
    expect(new Set(adds).size).toBe(adds.length);
    for (const tab of LIBRARY_TABS.map((t) => t.id)) {
      if (tab === 'media' || tab === 'key') continue; // the key tab is a panel, not presets
      const n =
        tab === 'text'
          ? TEXT_PRESETS.length
          : tab === 'blocks'
            ? BLOCK_PRESETS.length
            : CLIP_EFFECTS.filter((e) => e.tab === tab).length;
      expect(n, tab).toBeGreaterThan(0);
    }
  });

  it('keeps filter colours inside the ranges projects accept', () => {
    for (const e of CLIP_EFFECTS.filter((x) => x.color)) {
      const c = e.color!;
      for (const k of ['brightness', 'contrast', 'saturation'] as const) {
        expect(c[k]).toBeGreaterThanOrEqual(0);
        expect(c[k]).toBeLessThanOrEqual(2);
      }
      expect(c.sepia ?? 0).toBeLessThanOrEqual(1);
      expect(Math.abs(c.hue ?? 0)).toBeLessThanOrEqual(180);
    }
  });
});

describe('cut transitions', () => {
  const t = tl(['a', 'v1', 0, 2], ['b', 'v1', 2, 2], ['c', 'v1', 4, 2], ['lone', 'v2', 0, 1]);

  it('pick the cut on the requested side, falling back to the other', () => {
    expect(cutFor(t, get(t, 'b'), 'start')).toMatchObject({ out: { id: 'a' }, in: { id: 'b' } });
    expect(cutFor(t, get(t, 'b'), 'end')).toMatchObject({ out: { id: 'b' }, in: { id: 'c' } });
    expect(cutFor(t, get(t, 'a'), 'start')).toMatchObject({ out: { id: 'a' }, in: { id: 'b' } });
    expect(cutFor(t, get(t, 'lone'))).toBeUndefined();
  });

  it('crossfade sets the incoming clip’s transition', () => {
    const r = applyEffect(t, fx('crossfade-1'), ['b'], ctx, 'end');
    expect(r.applied).toBe(1);
    expect(get(r.timeline, 'c').transitionInUs).toBe(S);
    expect(get(r.timeline, 'b').transitionInUs).toBeUndefined();
  });

  it('logo goes on the cut, replaces a crossfade, and works on a clip with no neighbour', () => {
    const xf = applyEffect(t, fx('crossfade-1'), ['b'], ctx, 'start').timeline;
    const r = applyEffect(xf, fx('logo-2'), ['b'], ctx, 'start');
    expect(get(r.timeline, 'b')).toMatchObject({ logoInUs: 2 * S });
    expect(get(r.timeline, 'b').transitionInUs).toBeUndefined();
    expect(get(applyEffect(t, fx('logo-1'), ['b'], ctx, 'end').timeline, 'c').logoInUs).toBe(S);
    expect(get(applyEffect(t, fx('logo-1'), ['lone'], ctx).timeline, 'lone').logoInUs).toBe(S);
    // A crossfade set afterwards replaces the logo; Remove clears it.
    const back = applyEffect(r.timeline, fx('crossfade-1'), ['b'], ctx, 'start').timeline;
    expect(get(back, 'b').logoInUs).toBeUndefined();
    const cleared = applyEffect(r.timeline, fx('no-transition'), ['b'], ctx).timeline;
    expect(get(cleared, 'b').logoInUs).toBeUndefined();
  });

  it('3D logo goes on the cut and replaces the other transitions; Remove clears it', () => {
    const logo = applyEffect(t, fx('logo-1'), ['b'], ctx, 'start').timeline;
    const r = applyEffect(logo, fx('stinger-molloy-3d'), ['b'], ctx, 'start').timeline;
    expect(get(r, 'b')).toMatchObject({ stinger: 'molloy-3d' });
    expect(get(r, 'b').logoInUs).toBeUndefined();
    expect(
      get(applyEffect(r, fx('crossfade-1'), ['b'], ctx, 'start').timeline, 'b').stinger,
    ).toBeUndefined();
    expect(
      get(applyEffect(r, fx('no-transition'), ['b'], ctx).timeline, 'b').stinger,
    ).toBeUndefined();
  });

  it('F0rced Entry logos carry their brand until the logo is replaced or removed', () => {
    const r = applyEffect(t, fx('logo-forced-entry-1'), ['b'], ctx, 'start').timeline;
    expect(get(r, 'b')).toMatchObject({ logoInUs: S, logoBrand: 'forced-entry' });
    const on = (id: string) => get(applyEffect(r, fx(id), ['b'], ctx, 'start').timeline, 'b');
    expect(on('logo-1').logoInUs).toBe(S);
    for (const id of ['logo-1', 'crossfade-1', 'stinger-forced-entry-3d', 'no-transition'])
      expect(on(id).logoBrand).toBeUndefined();
    expect(on('stinger-forced-entry-3d').stinger).toBe('forced-entry-3d');
  });

  it('has everything F0rced Entry has for Slyce Alliance too', () => {
    const r = applyEffect(t, fx('logo-slyce-alliance-2'), ['b'], ctx, 'start').timeline;
    expect(get(r, 'b')).toMatchObject({ logoInUs: 2 * S, logoBrand: 'slyce-alliance' });
    const s = applyEffect(r, fx('stinger-slyce-alliance-3d'), ['b'], ctx, 'start').timeline;
    expect(get(s, 'b').stinger).toBe('slyce-alliance-3d');
    expect(get(s, 'b').logoBrand).toBeUndefined();
    const mine = (list: readonly { group?: string; label: string }[], group: string) =>
      list.filter((p) => p.group === group);
    for (const list of [CLIP_EFFECTS, TEXT_PRESETS, BLOCK_PRESETS])
      expect(mine(list, 'Slyce Alliance').length).toBeGreaterThanOrEqual(
        mine(list, 'F0rced Entry').length,
      );
    // Its text effects and blocks carry the brand; F0rced Entry's stay as they were saved before.
    for (const p of [...TEXT_PRESETS, ...BLOCK_PRESETS])
      if (p.style.block || p.style.template?.startsWith('fx-'))
        expect(p.style.brand, p.id).toBe(
          p.group === 'Slyce Alliance' ? 'slyce-alliance' : undefined,
        );
  });

  it('logo skips audio clips', () => {
    const a = tl(['s', 'a1', 0, 2, 'audio']);
    expect(applyEffect(a, fx('logo-1'), ['s'], ctx).applied).toBe(0);
  });

  it('dip to black fades out one side and in the other', () => {
    const r = applyEffect(t, fx('dip-black'), ['a'], ctx);
    expect(get(r.timeline, 'a').fadeOutUs).toBe(0.5 * S);
    expect(get(r.timeline, 'b').fadeInUs).toBe(0.5 * S);
  });

  it('skips clips with no neighbour, leaving the timeline untouched', () => {
    const r = applyEffect(t, fx('crossfade-0.5'), ['lone'], ctx);
    expect(r).toEqual({ timeline: t, applied: 0 });
  });
});

describe('clip effects', () => {
  const t = tl(['v', 'v1', 0, 2], ['img', 'v1', 3, 2, 'image'], ['au', 'a1', 0, 2, 'audio']);

  it('apply fades and remove them again', () => {
    let r = applyEffect(t, fx('fade-in-out'), ['v', 'au'], ctx).timeline;
    expect(get(r, 'v')).toMatchObject({ fadeInUs: 0.5 * S, fadeOutUs: 0.5 * S });
    r = applyEffect(r, fx('no-transition'), ['v'], ctx).timeline;
    expect(get(r, 'v').fadeInUs).toBeUndefined();
    expect(applyEffect(t, fx('no-transition'), ['v'], ctx).applied).toBe(0);
  });

  it('filters replace the colour and skip audio clips', () => {
    const r = applyEffect(t, fx('filter-sepia'), ['v', 'img', 'au'], ctx);
    expect(r.applied).toBe(2);
    expect(get(r.timeline, 'v').color).toEqual({
      brightness: 1,
      contrast: 1,
      saturation: 1,
      sepia: 1,
    });
    expect(get(r.timeline, 'au').color).toBeUndefined();
    const back = applyEffect(r.timeline, fx('filter-none'), ['v'], ctx).timeline;
    expect(get(back, 'v').color).toBeUndefined();
  });

  it('speed works on timed clips only', () => {
    const r = applyEffect(t, fx('speed-2'), ['v', 'img'], ctx);
    expect(r.applied).toBe(1);
    expect(get(r.timeline, 'v')).toMatchObject({ speed: 2, duration: S });
  });

  it('audio levels replace keyframes and need sound', () => {
    const withKf = {
      ...t,
      clips: t.clips.map((c) => (c.id === 'au' ? { ...c, keyframes: [{ t: 0, db: -3 }] } : c)),
    };
    const r = applyEffect(withKf, fx('audio-mute'), ['au', 'img'], ctx);
    expect(r.applied).toBe(1);
    expect(get(r.timeline, 'au')).toMatchObject({ gainDb: MIN_DB });
    expect(get(r.timeline, 'au').keyframes).toBeUndefined();
  });
});

describe('text presets', () => {
  it('add a styled title on the chosen video track', () => {
    const preset = TEXT_PRESETS.find((p) => p.id === 'lower-third')!;
    const { timeline, clipId } = addTitle(tl(), 2 * S, () => 'x', {
      trackId: 'v1',
      style: preset.style,
      name: preset.label,
    });
    expect(get(timeline, clipId)).toMatchObject({
      trackId: 'v1',
      start: 2 * S,
      name: 'Lower third',
      title: { position: 'lower-third', background: true, text: 'Name Surname' },
    });
  });
});
