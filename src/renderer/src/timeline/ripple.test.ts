import { describe, expect, it } from 'vitest';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import {
  addMarker,
  clipsOnTrack,
  markersOf,
  neighbourAt,
  removeMarker,
  rippleDelete,
  rippleTrim,
  rollEdit,
  snapPoints,
  updateMarker,
} from './ops';

const S = 1_000_000;
const FRAME = 40_000;

/** 25 fps timeline; clips as [id, track, start, duration, in] in seconds, 10 s sources. */
function tl(...specs: Array<[string, string, number, number, number?]>): Timeline {
  const clips: Clip[] = specs.map(([id, trackId, start, dur, inS = 0]) => ({
    id,
    trackId,
    mediaId: 'm',
    name: id,
    kind: 'video',
    start: start * S,
    duration: dur * S,
    in: inS * S,
    sourceDuration: 10 * S,
  }));
  return { ...emptyTimeline(), fps: { num: 25, den: 1 }, clips };
}
const lane = (t: Timeline, track = 'v1') =>
  clipsOnTrack(t, track).map((c) => [c.id, c.start / S, (c.start + c.duration) / S, c.in / S]);

describe('rippleDelete', () => {
  it('closes the gap on the deleted clip’s track only', () => {
    const t = tl(['a', 'v1', 0, 2], ['b', 'v1', 2, 3], ['c', 'v1', 6, 1], ['x', 'v2', 4, 2]);
    const r = rippleDelete(t, ['b']);
    expect(lane(r)).toEqual([
      ['a', 0, 2, 0],
      ['c', 3, 4, 0], // moved left by b's 3 s; the 1 s gap before it stays
    ]);
    expect(lane(r, 'v2')).toEqual([['x', 4, 6, 0]]);
  });

  it('handles several deletions on one track', () => {
    const t = tl(['a', 'v1', 0, 1], ['b', 'v1', 1, 1], ['c', 'v1', 2, 1], ['d', 'v1', 3, 1]);
    expect(lane(rippleDelete(t, ['b', 'c']))).toEqual([
      ['a', 0, 1, 0],
      ['d', 1, 2, 0],
    ]);
    expect(rippleDelete(t, ['zzz'])).toBe(t);
  });
});

describe('rippleTrim', () => {
  const t = tl(['a', 'v1', 0, 2, 1], ['b', 'v1', 2, 2], ['c', 'v1', 5, 1]);

  it('moves later clips with the end edge, in both directions', () => {
    expect(lane(rippleTrim(t, 'a', 'end', 1 * S))).toEqual([
      ['a', 0, 3, 1],
      ['b', 3, 5, 0],
      ['c', 6, 7, 0],
    ]);
    expect(lane(rippleTrim(t, 'a', 'end', -1 * S))).toEqual([
      ['a', 0, 1, 1],
      ['b', 1, 3, 0],
      ['c', 4, 5, 0],
    ]);
  });

  it('keeps the clip in place when rippling the head, moving its in point', () => {
    expect(lane(rippleTrim(t, 'a', 'start', 0.6 * S))).toEqual([
      ['a', 0, 1.4, 1.6],
      ['b', 1.4, 3.4, 0],
      ['c', 4.4, 5.4, 0],
    ]);
    // Extending the head is limited by the 1 s of source before the in point.
    expect(lane(rippleTrim(t, 'a', 'start', -5 * S))[0]).toEqual(['a', 0, 3, 0]);
  });

  it('respects the source end and a one-frame minimum', () => {
    expect(lane(rippleTrim(t, 'a', 'end', 50 * S))[0]).toEqual(['a', 0, 9, 1]); // 10 s source from 1 s
    expect(rippleTrim(t, 'a', 'end', -50 * S).clips.find((c) => c.id === 'a')!.duration).toBe(
      FRAME,
    );
  });
});

describe('rollEdit', () => {
  // a plays source 1–3 (7 s left after), b plays source 4–6 (4 s before).
  const t = tl(['a', 'v1', 0, 2, 1], ['b', 'v1', 2, 2, 4]);

  it('moves the cut, keeping the total length', () => {
    expect(lane(rollEdit(t, 'a', 'b', 0.6 * S))).toEqual([
      ['a', 0, 2.6, 1],
      ['b', 2.6, 4, 4.6],
    ]);
    expect(lane(rollEdit(t, 'a', 'b', -1 * S))).toEqual([
      ['a', 0, 1, 1],
      ['b', 1, 4, 3],
    ]);
  });

  it('stops a frame short of either end', () => {
    expect(lane(rollEdit(t, 'a', 'b', 10 * S))[1]![1]).toBe(4 - 0.04);
    expect(lane(rollEdit(t, 'a', 'b', -10 * S))[0]![2]).toBe(0.04);
  });

  it('is limited by the media on each side and only works on adjacent clips', () => {
    const tight = tl(['a', 'v1', 0, 2, 7.5], ['b', 'v1', 2, 2, 0.2]); // a has 0.5 s after; b 0.2 s before
    expect(lane(rollEdit(tight, 'a', 'b', 5 * S))[0]![2]).toBe(2.5);
    expect(lane(rollEdit(tight, 'a', 'b', -5 * S))[1]![1]).toBe(1.8);
    const gap = tl(['a', 'v1', 0, 2], ['b', 'v1', 3, 2]);
    expect(rollEdit(gap, 'a', 'b', S)).toBe(gap);
  });

  it('finds the neighbour on either side of a cut', () => {
    const [a, b] = t.clips;
    expect(neighbourAt(t, a!, 'end')?.id).toBe('b');
    expect(neighbourAt(t, b!, 'start')?.id).toBe('a');
    expect(neighbourAt(t, a!, 'start')).toBeUndefined();
  });
});

describe('markers', () => {
  it('adds on the frame grid, refuses duplicates, renames, moves and removes', () => {
    let n = 0;
    const id = () => `m${++n}`;
    let t = tl();
    t = addMarker(t, 1.01 * S, id).timeline;
    expect(addMarker(t, 1 * S, id).markerId).toBeNull(); // already one there
    t = addMarker(t, 3 * S, id).timeline;
    expect(markersOf(t)).toEqual([
      { id: 'm1', t: S, label: 'Marker 1' },
      // A refused duplicate doesn't use up an id.
      { id: 'm2', t: 3 * S, label: 'Marker 2' },
    ]);
    t = updateMarker(t, 'm1', { label: 'Intro', t: 4.01 * S });
    expect(markersOf(t).map((m) => [m.label, m.t])).toEqual([
      ['Marker 2', 3 * S],
      ['Intro', 4 * S],
    ]);
    t = removeMarker(removeMarker(t, 'm1'), 'm2');
    expect(t.markers).toBeUndefined();
  });

  it('are snap points', () => {
    const t = { ...tl(), markers: [{ id: 'x', t: 7 * S, label: '' }] };
    expect(snapPoints(t, 0, new Set())).toContain(7 * S);
  });
});
