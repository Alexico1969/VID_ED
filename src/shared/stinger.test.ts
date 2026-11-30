import { describe, expect, it } from 'vitest';
import { STINGER_TRACK, stingerSegments, stingerWindow, type StingerTable } from './stinger';
import { emptyTimeline, type Clip } from './timeline';

const S = 1_000_000;
const clip = (id: string, start: number, dur: number, extra: Partial<Clip> = {}): Clip => ({
  id,
  trackId: 'v1',
  mediaId: 'm',
  name: id,
  kind: 'video',
  start: start * S,
  duration: dur * S,
  in: 0,
  sourceDuration: 10 * S,
  ...extra,
});
const table: StingerTable = { 'molloy-3d': { mediaId: 'st', durationUs: 3 * S, cutUs: 2 * S } };

describe('stingers', () => {
  it('play on a pseudo-track so the cut lands on the incoming clip’s start', () => {
    const tl = {
      ...emptyTimeline(),
      clips: [clip('a', 0, 4), clip('b', 4, 4, { stinger: 'molloy-3d' })],
    };
    const [seg] = stingerSegments(tl, table);
    expect(seg).toMatchObject({ start: 2 * S, end: 5 * S, srcStart: 0, videoIn: 0, audioOut: 0 });
    expect(seg!.clip).toMatchObject({ trackId: STINGER_TRACK, mediaId: 'st', kind: 'video' });
    expect(stingerWindow(tl.clips[1]!, table)).toEqual({ start: 2 * S, end: 5 * S });
  });

  it('skip the part before the timeline start', () => {
    const tl = { ...emptyTimeline(), clips: [clip('a', 1, 4, { stinger: 'molloy-3d' })] };
    const [seg] = stingerSegments(tl, table);
    expect(seg).toMatchObject({ start: 0, end: 2 * S, srcStart: S });
  });

  it('need their media, a known id and a video track', () => {
    const tl = {
      ...emptyTimeline(),
      clips: [
        clip('a', 4, 4, { stinger: 'molloy-3d' }),
        clip('b', 9, 4, { stinger: 'nope' }),
        clip('c', 4, 4, { trackId: 'a1', kind: 'audio', stinger: 'molloy-3d' }),
      ],
    };
    expect(stingerSegments(tl, undefined)).toEqual([]);
    expect(stingerSegments(tl, table).map((s) => s.clip.id)).toEqual(['stinger:a']);
    // Before the file is probed, the timeline is drawn from the shipped definition.
    expect(stingerWindow(tl.clips[0]!)?.end).toBeGreaterThan(4 * S);
  });
});
