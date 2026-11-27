import { describe, expect, it } from 'vitest';
import type { MediaInfo } from '@shared/media';
import { HISTORY_LIMIT, createTimelineStore } from './timeline';

const S = 1_000_000;

function info(id: string, kind: MediaInfo['kind'], seconds: number | null): MediaInfo {
  return {
    id,
    path: `/${id}`,
    name: `${id}.x`,
    sizeBytes: 1,
    kind,
    container: 'x',
    durationUs: seconds === null ? null : seconds * S,
    bitRate: null,
    video:
      kind === 'audio'
        ? null
        : {
            codec: 'h264',
            width: 2,
            height: 2,
            displayWidth: 2,
            displayHeight: 2,
            rotation: 0,
            fps: kind === 'image' ? null : { num: 25, den: 1 },
            pixFmt: null,
          },
    audio: null,
    proxyReason: null,
  };
}

function setup() {
  let n = 0;
  return createTimelineStore(() => `c${++n}`);
}

describe('timeline store', () => {
  it('appends media, selects it, and undoes/redoes', () => {
    const store = setup();
    store.getState().appendMedia(info('a', 'video', 4));
    store.getState().appendMedia(info('b', 'video', 2));
    let s = store.getState();
    expect(s.timeline.clips.map((c) => [c.id, c.start / S])).toEqual([
      ['c1', 0],
      ['c2', 4],
    ]);
    expect(s.selection).toEqual(['c2']);
    expect(s.timeline.fps).toEqual({ num: 25, den: 1 });

    s.undo();
    s = store.getState();
    expect(s.timeline.clips).toHaveLength(1);
    expect(s.selection).toEqual([]); // c2 no longer exists
    s.redo();
    expect(store.getState().timeline.clips).toHaveLength(2);
  });

  it('clears the redo stack on a new edit and ignores no-op commits', () => {
    const store = setup();
    store.getState().appendMedia(info('a', 'video', 4));
    store.getState().undo();
    expect(store.getState().future).toHaveLength(1);
    store.getState().appendMedia(info('b', 'video', 1));
    expect(store.getState().future).toHaveLength(0);

    const before = store.getState().past.length;
    store.getState().commit(store.getState().timeline);
    expect(store.getState().past.length).toBe(before);
  });

  it('splits at the playhead and deletes the selection', () => {
    const store = setup();
    store.getState().appendMedia(info('a', 'video', 4));
    store.getState().setPlayhead(1.01 * S); // snaps to the 25 fps grid
    expect(store.getState().playheadUs).toBe(1 * S);
    store.getState().splitAtPlayhead();
    expect(store.getState().timeline.clips.map((c) => c.duration / S)).toEqual([1, 3]);

    store.getState().select(['c1']);
    store.getState().deleteSelection();
    expect(store.getState().timeline.clips.map((c) => c.id)).toEqual(['c2']);
    expect(store.getState().selection).toEqual([]);
    store.getState().undo();
    expect(store.getState().timeline.clips).toHaveLength(2);
  });

  it('toggles selection and selects all', () => {
    const store = setup();
    store.getState().appendMedia(info('a', 'video', 1));
    store.getState().appendMedia(info('b', 'audio', 1));
    store.getState().select(['c1'], 'toggle');
    expect(store.getState().selection.sort()).toEqual(['c1', 'c2']);
    store.getState().select(['c2'], 'toggle');
    expect(store.getState().selection).toEqual(['c1']);
    store.getState().selectAll();
    expect(store.getState().selection).toHaveLength(2);
  });

  it('drops media onto a chosen track and time', () => {
    const store = setup();
    store.getState().dropMedia(info('p', 'image', null), 'v2', 3 * S);
    const [clip] = store.getState().timeline.clips;
    expect(clip).toMatchObject({ trackId: 'v2', start: 3 * S, kind: 'image' });
  });

  it('loads a timeline without history and remaps media ids across the history', () => {
    const store = setup();
    store.getState().appendMedia(info('a', 'video', 4));
    store.getState().appendMedia(info('b', 'video', 2));
    store.getState().remapMedia(new Map([['a', 'a2']]));
    const s = store.getState();
    expect(s.timeline.clips.map((c) => c.mediaId)).toEqual(['a2', 'b']);
    s.undo();
    expect(store.getState().timeline.clips.map((c) => c.mediaId)).toEqual(['a2']); // history too
    expect(store.getState().past).toHaveLength(1);

    const fresh = { ...store.getState().timeline, clips: [] };
    store.getState().select(['c1']);
    store.getState().load(fresh, 2_000_000);
    expect(store.getState()).toMatchObject({
      past: [],
      future: [],
      selection: [],
      playheadUs: 2_000_000,
    });
  });

  it('caps the undo history', () => {
    const store = setup();
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) store.getState().addTrack('audio');
    expect(store.getState().past).toHaveLength(HISTORY_LIMIT);
  });
});

describe('coalesced edits', () => {
  it('turns a slider drag into one undo step', () => {
    const store = setup();
    store.getState().appendMedia(info('a', 'video', 4));
    const before = store.getState().past.length;
    for (const db of [-1, -2, -3, -4]) store.getState().updateClip('c1', { gainDb: db }, 'c1:gain');
    expect(store.getState().timeline.clips[0]!.gainDb).toBe(-4);
    expect(store.getState().past.length).toBe(before + 1);
    store.getState().undo();
    expect(store.getState().timeline.clips[0]!.gainDb).toBeUndefined();
    // A different control starts a new step.
    store.getState().updateClip('c1', { gainDb: -5 }, 'c1:gain');
    store.getState().updateClip('c1', { fadeInUs: 1000 }, 'c1:fade');
    expect(store.getState().past.length).toBe(before + 2);
  });

  it('adds titles and selects them', () => {
    const store = setup();
    store.getState().addTitle();
    expect(store.getState().timeline.clips[0]).toMatchObject({ kind: 'title', trackId: 'v2' });
    expect(store.getState().selection).toEqual([store.getState().timeline.clips[0]!.id]);
  });
});
