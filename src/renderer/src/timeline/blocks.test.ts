import { describe, expect, it } from 'vitest';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import { applyEffect, BLOCK_PRESETS, CLIP_EFFECTS } from '../lib/library';
import { addTitle, blockSlot, BLOCK_DURATION_US, tracksOfKind } from './ops';

const S = 1_000_000;
let n = 0;
const newId = () => `id${++n}`;
const video = (trackId: string, start: number, duration: number): Clip => ({
  id: newId(),
  trackId,
  mediaId: 'm',
  name: 'clip',
  kind: 'video',
  start: start * S,
  in: 0,
  duration: duration * S,
  sourceDuration: 100 * S,
});
const base = (): Timeline => ({ ...emptyTimeline(), fps: { num: 30, den: 1 } });
const style = BLOCK_PRESETS[0]!.style;

describe('adding blocks', () => {
  it('covers the rest of the footage, on the track above it', () => {
    const tl = base();
    const [top, bottom] = tracksOfKind(tl, 'video').slice(-2);
    tl.clips = [video(bottom!.id, 0, 10)];
    expect(blockSlot(tl, 4 * S)).toEqual({ start: 4 * S, duration: 6 * S, trackId: top!.id });
  });

  it('gives each further block its own track and never cuts what is there', () => {
    let tl = base();
    tl.clips = [video(tracksOfKind(tl, 'video').at(-1)!.id, 0, 10)];
    for (let i = 0; i < 4; i++) tl = addTitle(tl, 0, newId, { style }).timeline;
    const blocks = tl.clips.filter((c) => c.title?.block);
    expect(blocks).toHaveLength(4);
    expect(new Set(blocks.map((c) => c.trackId)).size).toBe(4);
    expect(new Set(blocks.map((c) => c.title!.block!.x)).size).toBe(4); // not stacked exactly
    expect(blocks.every((c) => c.duration === 10 * S)).toBe(true);
    expect(tl.clips.filter((c) => c.kind === 'video')).toHaveLength(1);
    // Every block is above the footage.
    const order = tl.tracks.map((t) => t.id);
    const under = order.indexOf(tl.clips.find((c) => c.kind === 'video')!.trackId);
    expect(blocks.every((c) => order.indexOf(c.trackId) < under)).toBe(true);
  });

  it('works without footage', () => {
    const tl = base();
    const slot = blockSlot(tl, 0);
    expect(slot.duration).toBe(BLOCK_DURATION_US);
    expect(slot.trackId).toBe(tracksOfKind(tl, 'video').at(-2)!.id); // V1 stays free
  });

  it('refuses transitions', () => {
    const { timeline, clipId } = addTitle(base(), 0, newId, { style });
    for (const e of CLIP_EFFECTS.filter((x) => x.tab === 'transitions'))
      expect(applyEffect(timeline, e, [clipId], { hasAudio: () => false }).applied).toBe(0);
  });
});
