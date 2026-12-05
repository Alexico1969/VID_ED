import { describe, expect, it } from 'vitest';
import { emptyTimeline, type Clip, type Timeline } from '@shared/timeline';
import {
  addMedia,
  addTitle,
  addTrack,
  appendMedia,
  clearRange,
  clipsOnTrack,
  deleteClips,
  findSnap,
  makeClip,
  moveClips,
  placeClips,
  quantize,
  setSpeed,
  snapPoints,
  splitAt,
  STILL_DURATION_US,
  timelineEnd,
  trimClip,
  updateClip,
  type MediaSource,
} from './ops';

const S = 1_000_000; // one second in µs
const fps25 = { num: 25, den: 1 };
const FRAME = 40_000; // 1/25 s

function ids() {
  let n = 0;
  return () => `n${++n}`;
}

const video: MediaSource = {
  mediaId: 'm1',
  name: 'a.mp4',
  kind: 'video',
  durationUs: 10 * S,
  fps: fps25,
};
const audio: MediaSource = {
  mediaId: 'm2',
  name: 'b.wav',
  kind: 'audio',
  durationUs: 4 * S,
  fps: null,
};
const still: MediaSource = {
  mediaId: 'm3',
  name: 'c.png',
  kind: 'image',
  durationUs: null,
  fps: null,
};

/** Timeline at 25 fps with clips given as [id, track, start, duration, in?] in seconds. */
function tl(...specs: Array<[string, string, number, number, number?]>): Timeline {
  const base = { ...emptyTimeline(), fps: fps25 };
  const clips: Clip[] = specs.map(([id, trackId, start, dur, inS = 0]) => ({
    id,
    trackId,
    mediaId: 'm1',
    name: id,
    kind: 'video',
    start: start * S,
    duration: dur * S,
    in: inS * S,
    sourceDuration: 10 * S,
  }));
  return { ...base, clips };
}

/** Compact view of a track: [id, start, end, in] in seconds. */
const lane = (t: Timeline, trackId = 'v1') =>
  clipsOnTrack(t, trackId).map((c) => [c.id, c.start / S, (c.start + c.duration) / S, c.in / S]);

describe('quantize', () => {
  it('snaps to frame boundaries, including NTSC rates', () => {
    expect(quantize(1_019_000, fps25)).toBe(1_000_000);
    expect(quantize(1_021_000, fps25)).toBe(1_040_000);
    const ntsc = { num: 30000, den: 1001 };
    expect(quantize(33_367, ntsc)).toBe(33_367); // 1 frame = 33366.67 µs
    expect(quantize(quantize(1_234_567, ntsc), ntsc)).toBe(quantize(1_234_567, ntsc));
  });
});

describe('clearRange (overwrite)', () => {
  const base = tl(['a', 'v1', 0, 4], ['b', 'v1', 5, 2], ['c', 'v1', 8, 4, 1]);

  it('trims, removes and splits what lies under the range', () => {
    const clips = clearRange(base.clips, 'v1', 2 * S, 9 * S, new Set(), ids());
    expect(lane({ ...base, clips })).toEqual([
      ['a', 0, 2, 0], // tail trimmed
      ['c', 9, 12, 2], // head trimmed, in advanced by 1 s
    ]);
  });

  it('splits a clip that covers the whole range', () => {
    const one = tl(['a', 'v1', 0, 10]);
    const clips = clearRange(one.clips, 'v1', 3 * S, 5 * S, new Set(), ids());
    expect(lane({ ...one, clips })).toEqual([
      ['a', 0, 3, 0],
      ['n1', 5, 10, 5],
    ]);
  });

  it('leaves other tracks and excluded clips alone', () => {
    const two = tl(['a', 'v1', 0, 4], ['b', 'v2', 0, 4]);
    const clips = clearRange(two.clips, 'v1', 0, 4 * S, new Set(['a']), ids());
    expect(clips).toEqual(two.clips);
  });
});

describe('makeClip / addMedia / appendMedia', () => {
  it('adopts the first video clip frame rate', () => {
    const { timeline, clip } = makeClip(emptyTimeline(), video, 'v1', 0, {}, ids());
    expect(timeline.fps).toEqual(fps25);
    expect(clip).toMatchObject({ start: 0, in: 0, duration: 10 * S, sourceDuration: 10 * S });
  });

  it('adopts the first video frame size, but not from audio or stills', () => {
    const sized = { ...video, size: { width: 1080, height: 1920 } };
    expect(makeClip(emptyTimeline(), sized, 'v1', 0, {}, ids()).timeline).toMatchObject({
      width: 1080,
      height: 1920,
    });
    const fromStill = makeClip(
      emptyTimeline(),
      { ...still, size: { width: 800, height: 600 } },
      'v1',
      0,
      {},
      ids(),
    );
    expect(fromStill.timeline).toMatchObject({ width: 1920, height: 1080 });
  });

  it('keeps the timeline rate once it has clips', () => {
    const t = tl(['a', 'v1', 0, 1]);
    const ntscVideo = { ...video, fps: { num: 30000, den: 1001 } };
    expect(makeClip(t, ntscVideo, 'v1', 0, {}, ids()).timeline.fps).toEqual(fps25);
  });

  it('uses marked ranges, snapped to whole frames inside the source', () => {
    const t = { ...emptyTimeline(), fps: fps25 };
    const { clip } = makeClip(t, video, 'v1', 1_010_000, { in: 2_030_000, out: 3_500_000 }, ids());
    expect(clip.start).toBe(1 * S);
    expect(clip.in).toBe(2_000_000);
    expect(clip.duration).toBe(1_480_000); // 37 whole frames fit in 3.5 - 2.0 = 1.5 s
  });

  it('gives stills a default duration and no source limit', () => {
    const { clip } = makeClip(tl(), still, 'v1', 0, {}, ids());
    expect(clip.duration).toBe(STILL_DURATION_US);
    expect(clip.sourceDuration).toBeNull();
  });

  it('appends after the last clip on V1 / A1', () => {
    const newId = ids();
    let t = tl(['a', 'v1', 0, 3], ['b', 'v2', 0, 7]);
    t = appendMedia(t, video, {}, newId)!.timeline;
    expect(lane(t)).toEqual([
      ['a', 0, 3, 0],
      ['n1', 3, 13, 0],
    ]);
    t = appendMedia(t, audio, {}, newId)!.timeline;
    expect(lane(t, 'a1')).toEqual([['n2', 0, 4, 0]]);
  });

  it('overwrites when dropped onto existing clips', () => {
    const t = tl(['a', 'v1', 0, 10]);
    const { timeline } = addMedia(t, { ...video, durationUs: 2 * S }, 'v1', 4 * S, {}, ids());
    expect(lane(timeline)).toEqual(
      [
        ['a', 0, 4, 0],
        ['n2', 6, 10, 6],
        ['n1', 4, 6, 0],
      ].sort((x, y) => (x[1] as number) - (y[1] as number)),
    );
  });
});

describe('moveClips', () => {
  it('moves in time, overwriting the destination', () => {
    const t = tl(['a', 'v1', 0, 2], ['b', 'v1', 5, 4]);
    expect(lane(moveClips(t, ['a'], 4 * S, 0, ids()))).toEqual([
      ['a', 4, 6, 0],
      ['b', 6, 9, 1],
    ]);
  });

  it('clamps so the earliest clip stops at 0', () => {
    const t = tl(['a', 'v1', 1, 2], ['b', 'v1', 5, 1]);
    expect(lane(moveClips(t, ['a', 'b'], -3 * S))).toEqual([
      ['a', 0, 2, 0],
      ['b', 4, 5, 0],
    ]);
  });

  it('moves to another track of the same kind, but not off the end', () => {
    const t = tl(['a', 'v1', 0, 2]);
    // Tracks in display order: v2, v1 → moving up (-1) lands on v2.
    expect(lane(moveClips(t, ['a'], 0, -1), 'v2')).toEqual([['a', 0, 2, 0]]);
    expect(moveClips(t, ['a'], 0, 1)).toBe(t); // no video track below V1
  });

  it('quantizes the delta to frames and is a no-op for zero', () => {
    const t = tl(['a', 'v1', 1, 1]);
    expect(moveClips(t, ['a'], 15_000)).toBe(t); // < half a frame
    expect(lane(moveClips(t, ['a'], 25_000))).toEqual([['a', 1.04, 2.04, 0]]);
  });
});

describe('trimClip', () => {
  const t = tl(['a', 'v1', 0, 2], ['b', 'v1', 4, 2, 3], ['c', 'v1', 7, 1, 9]);

  it('trims the start, moving the in point with it', () => {
    expect(lane(trimClip(t, 'b', 'start', 1 * S))).toContainEqual(['b', 5, 6, 4]);
  });

  it('extends the start only as far as the previous clip and the source head', () => {
    expect(lane(trimClip(t, 'b', 'start', -10 * S))).toContainEqual(['b', 2, 6, 1]);
    const head = tl(['x', 'v1', 5, 1, 1]);
    expect(lane(trimClip(head, 'x', 'start', -10 * S))).toEqual([['x', 4, 6, 0]]);
  });

  it('extends the end only as far as the next clip and the source tail', () => {
    expect(lane(trimClip(t, 'b', 'end', 10 * S))).toContainEqual(['b', 4, 7, 3]);
    // c starts at 9 s into a 10 s source: only 1 s available, already used.
    expect(trimClip(t, 'c', 'end', 5 * S)).toBe(t);
  });

  it('never shrinks below one frame', () => {
    const r = trimClip(t, 'a', 'end', -10 * S);
    expect(r.clips.find((c) => c.id === 'a')!.duration).toBe(FRAME);
    const s = trimClip(t, 'a', 'start', 10 * S);
    expect(s.clips.find((c) => c.id === 'a')).toMatchObject({
      start: 2 * S - FRAME,
      duration: FRAME,
    });
  });

  it('lets stills extend without a source limit', () => {
    const { timeline } = addMedia(tl(), still, 'v1', 0, {}, ids());
    const id = timeline.clips[0]!.id;
    const longer = trimClip(timeline, id, 'end', 60 * S);
    expect(longer.clips[0]!.duration).toBe(STILL_DURATION_US + 60 * S);
    expect(longer.clips[0]!.in).toBe(0);
  });
});

describe('splitAt', () => {
  const t = tl(['a', 'v1', 0, 4, 1], ['b', 'v2', 2, 4]);

  it('splits every clip under the playhead by default', () => {
    const { timeline, created } = splitAt(t, 3 * S, [], ids());
    expect(created).toEqual(['n1', 'n2']);
    expect(lane(timeline)).toEqual([
      ['a', 0, 3, 1],
      ['n1', 3, 4, 4],
    ]);
    expect(lane(timeline, 'v2')).toEqual([
      ['b', 2, 3, 0],
      ['n2', 3, 6, 1],
    ]);
  });

  it('only splits selected clips when any are under the playhead', () => {
    const { timeline } = splitAt(t, 3 * S, ['b'], ids());
    expect(lane(timeline)).toEqual([['a', 0, 4, 1]]);
    expect(lane(timeline, 'v2')).toHaveLength(2);
  });

  it('ignores clip edges and empty space', () => {
    expect(splitAt(t, 0, [], ids()).timeline).toBe(t);
    expect(splitAt(t, 4 * S, ['a'], ids()).created).toEqual(['n1']); // b is under 4 s, a ends there
    expect(splitAt(t, 50 * S, [], ids()).timeline).toBe(t);
  });
});

describe('misc', () => {
  it('deletes clips and reports the end', () => {
    const t = tl(['a', 'v1', 0, 2], ['b', 'v2', 1, 5]);
    expect(timelineEnd(t)).toBe(6 * S);
    const d = deleteClips(t, ['b']);
    expect(timelineEnd(d)).toBe(2 * S);
    expect(deleteClips(t, ['zzz'])).toBe(t);
  });

  it('adds video tracks on top and audio tracks at the bottom', () => {
    let t = addTrack(emptyTimeline(), 'video', () => 'v3');
    t = addTrack(t, 'audio', () => 'a3');
    expect(t.tracks.map((x) => x.name)).toEqual(['V3', 'V2', 'V1', 'A1', 'A2', 'A3']);
  });

  it('placeClips replaces by id', () => {
    const t = tl(['a', 'v1', 0, 2]);
    const moved = placeClips(t, [{ ...t.clips[0]!, start: 3 * S }], ids());
    expect(lane(moved)).toEqual([['a', 3, 5, 0]]);
  });
});

describe('snapping', () => {
  const t = tl(['a', 'v1', 0, 2], ['b', 'v1', 5, 2]);

  it('collects edges, 0 and the playhead, excluding dragged clips', () => {
    expect(snapPoints(t, 3 * S, new Set(['b'])).sort((x, y) => x - y)).toEqual([0, 2 * S, 3 * S]);
  });

  it('picks the nearest edge within the threshold', () => {
    const pts = [0, 2 * S, 5 * S];
    expect(findSnap([2.1 * S, 4.05 * S], pts, 0.2 * S)).toEqual({ shift: -0.1 * S, at: 2 * S });
    expect(findSnap([3 * S], pts, 0.2 * S)).toBeNull();
    // End edge closer than start edge.
    expect(findSnap([1.5 * S, 4.95 * S], pts, 0.2 * S)).toEqual({ shift: 0.05 * S, at: 5 * S });
  });
});

describe('speed-aware editing', () => {
  const fast = (): Timeline => {
    const t = tl(['f', 'v1', 0, 4, 2]);
    return { ...t, clips: [{ ...t.clips[0]!, speed: 2 }] }; // plays source 2–10 s
  };
  const one = (t: Timeline, id = 'f') => t.clips.find((c) => c.id === id)!;

  it('advances the source twice as fast when splitting and overwriting a 2× clip', () => {
    const { timeline } = splitAt(fast(), 1 * S, [], ids());
    expect(
      clipsOnTrack(timeline, 'v1').map((c) => [c.start / S, c.in / S, c.duration / S]),
    ).toEqual([
      [0, 2, 1],
      [1, 4, 3],
    ]);
    const cleared = clearRange(fast().clips, 'v1', 0, 1 * S, new Set(), ids());
    expect(cleared[0]).toMatchObject({ start: S, in: 4 * S, duration: 3 * S });
  });

  it('limits trims by the source at speed', () => {
    // Source is 10 s; from in 2 s at 2× there's 4 s of timeline available in total.
    expect(one(trimClip(fast(), 'f', 'end', 10 * S)).duration).toBe(4 * S);
    expect(one(trimClip(fast(), 'f', 'start', -10 * S))).toMatchObject({ start: 0, in: 2 * S });
    const later = { ...fast(), clips: [{ ...fast().clips[0]!, start: 5 * S }] };
    expect(one(trimClip(later, 'f', 'start', -10 * S))).toMatchObject({ start: 4 * S, in: 0 });
  });

  it('changes duration with speed, keeping the source range, but stops at the next clip', () => {
    let t = setSpeed(tl(['a', 'v1', 0, 4], ['b', 'v1', 10, 1]), 'a', 0.5);
    expect(one(t, 'a')).toMatchObject({ speed: 0.5, duration: 8 * S, in: 0 });
    t = setSpeed(t, 'a', 0.25); // would be 16 s; only 10 s until b
    expect(one(t, 'a').duration).toBe(10 * S);
    t = setSpeed(t, 'a', 1);
    expect(one(t, 'a').speed).toBeUndefined();
    expect(setSpeed(t, 'a', 9).clips[0]!.speed).toBe(4); // clamped
  });
});

describe('effects editing', () => {
  it('clamps and normalises inspector edits', () => {
    let t = tl(['a', 'v1', 0, 4]);
    t = updateClip(t, 'a', {
      gainDb: 40,
      fadeInUs: 10 * S,
      color: { brightness: 5, contrast: 1, saturation: -1 },
    });
    expect(t.clips[0]).toMatchObject({
      gainDb: 12,
      fadeInUs: 4 * S,
      color: { brightness: 2, saturation: 0 },
    });
    t = updateClip(t, 'a', { color: { brightness: 1, contrast: 1, saturation: 1 }, fadeInUs: 0 });
    expect(t.clips[0]!.color).toBeUndefined();
    expect(t.clips[0]!.fadeInUs).toBeUndefined();
    t = updateClip(t, 'a', {
      keyframes: [
        { t: 9 * S, db: -99 },
        { t: -1, db: 0 },
      ],
    });
    expect(t.clips[0]!.keyframes).toEqual([
      { t: 0, db: 0 },
      { t: 4 * S, db: -60 },
    ]);
  });

  it('sets, clamps and removes a chroma key', () => {
    let t = tl(['a', 'v1', 0, 4]);
    t = updateClip(t, 'a', {
      chromaKey: { color: '#00FF00', similarity: 5, blend: 0.1, spill: 0.5 },
    });
    expect(t.clips[0]!.chromaKey).toEqual({
      color: '#00ff00',
      similarity: 1,
      blend: 0.1,
      spill: 0.5,
    });
    // Other edits leave it alone; split halves both keep it.
    t = updateClip(t, 'a', { fadeInUs: S });
    expect(t.clips[0]!.chromaKey?.color).toBe('#00ff00');
    const halves = clipsOnTrack(splitAt(t, 2 * S, [], ids()).timeline, 'v1');
    expect(halves.map((c) => c.chromaKey?.color)).toEqual(['#00ff00', '#00ff00']);
    t = updateClip(t, 'a', { chromaKey: null });
    expect('chromaKey' in t.clips[0]!).toBe(false);
  });

  it('splits fades and keyframes between the two halves', () => {
    let t = tl(['a', 'v1', 0, 4]);
    t = updateClip(t, 'a', {
      fadeInUs: S,
      fadeOutUs: S,
      transitionInUs: S,
      logoInUs: 0,
      keyframes: [
        { t: 0, db: 0 },
        { t: 4 * S, db: -40 },
      ],
    });
    const { timeline } = splitAt(t, 2 * S, [], ids());
    const [left, right] = clipsOnTrack(timeline, 'v1');
    expect(left).toMatchObject({ fadeInUs: S, transitionInUs: S });
    expect(left!.fadeOutUs).toBeUndefined();
    expect(right).toMatchObject({ fadeOutUs: S });
    expect(right!.fadeInUs).toBeUndefined();
    expect(right!.transitionInUs).toBeUndefined();
    const logo = updateClip(t, 'a', { logoInUs: S });
    const halves = clipsOnTrack(splitAt(logo, 2 * S, [], ids()).timeline, 'v1');
    expect(halves[0]!.logoInUs).toBe(S);
    expect(halves[1]!.logoInUs).toBeUndefined();
    const stung = updateClip(t, 'a', { stinger: 'molloy-3d' });
    const parts = clipsOnTrack(splitAt(stung, 2 * S, [], ids()).timeline, 'v1');
    expect(parts[0]!.stinger).toBe('molloy-3d');
    expect(parts[1]!.stinger).toBeUndefined();
    expect(left!.keyframes).toEqual([
      { t: 0, db: 0 },
      { t: 2 * S, db: -20 },
    ]);
    expect(right!.keyframes).toEqual([
      { t: 0, db: -20 },
      { t: 2 * S, db: -40 },
    ]);
  });

  it('adds titles on the top video track at the playhead', () => {
    const { timeline, clipId } = addTitle(tl(), 1.01 * S, () => 't1');
    expect(clipId).toBe('t1');
    expect(timeline.clips[0]).toMatchObject({
      kind: 'title',
      trackId: 'v2',
      start: S,
      mediaId: '',
      sourceDuration: null,
    });
    expect(timeline.clips[0]!.title?.text).toBe('Title');
  });
});
