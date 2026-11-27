import { describe, expect, it } from 'vitest';
import type { MediaInfo } from '@shared/media';
import type { SavedMedia } from '@shared/project';
import { emptyTimeline } from '@shared/timeline';
import type { MediaItem } from './media';
import { buildProject, contentKey, matchLoaded, savedMedia } from './project';

const S = 1_000_000;

function info(
  id: string,
  path: string,
  kind: MediaInfo['kind'] = 'video',
  seconds: number | null = 10,
): MediaInfo {
  return {
    id,
    path,
    name: path.split('/').pop()!,
    sizeBytes: 100,
    kind,
    container: 'mp4',
    durationUs: seconds === null ? null : seconds * S,
    bitRate: null,
    video: null,
    audio: null,
    proxyReason: null,
  };
}
const saved = (
  id: string,
  path: string,
  kind: MediaInfo['kind'] = 'video',
  seconds: number | null = 10,
): SavedMedia => ({
  id,
  path,
  name: path.split('/').pop()!,
  kind,
  durationUs: seconds === null ? null : seconds * S,
  sizeBytes: 100,
});

describe('savedMedia / contentKey', () => {
  const items: MediaItem[] = [
    {
      path: '/a.mp4',
      name: 'a.mp4',
      status: 'ready',
      info: info('a', '/a.mp4'),
      markIn: 5,
      thumbnail: 'data:…',
    },
    {
      path: '/gone.mov',
      name: 'gone.mov',
      status: 'missing',
      saved: { ...saved('g', '/gone.mov'), relativePath: 'x' },
    },
    { path: '/loading.mp4', name: 'loading.mp4', status: 'probing' },
    { path: '/bad.txt', name: 'bad.txt', status: 'error', error: 'nope' },
  ];

  it('saves ready and missing items (with marks), skips loading and failed ones', () => {
    expect(savedMedia(items)).toEqual([
      {
        id: 'a',
        path: '/a.mp4',
        name: 'a.mp4',
        kind: 'video',
        durationUs: 10 * S,
        sizeBytes: 100,
        markIn: 5,
      },
      {
        id: 'g',
        path: '/gone.mov',
        name: 'gone.mov',
        kind: 'video',
        durationUs: 10 * S,
        sizeBytes: 100,
      },
    ]);
  });

  it('ignores previews, proxies and the playhead, but not marks or edits', () => {
    const tl = emptyTimeline();
    const base = contentKey(tl, items);
    const withPreview = items.map((i) => ({
      ...i,
      waveform: null,
      proxy: { status: 'ready' as const, progress: 1 },
    }));
    expect(contentKey(tl, withPreview)).toBe(base);
    expect(
      contentKey(
        tl,
        items.map((i) => (i.path === '/a.mp4' ? { ...i, markIn: 6 } : i)),
      ),
    ).not.toBe(base);
    expect(contentKey({ ...tl, fps: { num: 25, den: 1 } }, items)).not.toBe(base);
    expect(buildProject(tl, items, 42).ui.playheadUs).toBe(42);
  });
});

describe('matchLoaded', () => {
  it('maps found files to their new ids and reports the rest missing', () => {
    const list = [saved('old-a', '/a.mp4'), saved('old-b', '/b.mp4'), saved('old-c', '/c.mp4')];
    const resolved = [
      { id: 'old-a', path: '/a.mp4' },
      { id: 'old-b', path: '/moved/b.mp4' }, // found next to the project
      { id: 'old-c', path: null },
    ];
    const probed = new Map([
      ['/a.mp4', info('new-a', '/a.mp4')],
      ['/moved/b.mp4', info('new-b', '/moved/b.mp4')],
    ]);
    const m = matchLoaded(list, resolved, probed);
    expect([...m.idMap]).toEqual([
      ['old-a', 'new-a'],
      ['old-b', 'new-b'],
    ]);
    expect(m.missing.map((x) => x.id)).toEqual(['old-c']);
    expect(m.notices).toEqual([expect.stringMatching(/Found b\.mp4 in its new location/)]);
  });

  it('treats unreadable files as missing and flags changed ones', () => {
    const m = matchLoaded(
      [saved('x', '/x.mp4'), saved('y', '/y.mp4', 'video', 10), saved('z', '/z.mp4', 'video')],
      [
        { id: 'x', path: '/x.mp4' },
        { id: 'y', path: '/y.mp4' },
        { id: 'z', path: '/z.mp4' },
      ],
      new Map([
        ['/x.mp4', undefined], // probe failed
        ['/y.mp4', info('y2', '/y.mp4', 'video', 7)], // re-rendered, shorter
        ['/z.mp4', info('z2', '/z.mp4', 'audio')], // replaced by something else entirely
      ]),
    );
    expect(m.missing.map((s) => s.id)).toEqual(['x', 'z']);
    expect(m.idMap.get('y')).toBe('y2');
    expect(m.notices.join(' ')).toMatch(/y\.mp4 has changed/);
    expect(m.notices.join(' ')).toMatch(/z\.mp4 is now audio/);
  });

  it('accepts tiny duration differences and stills', () => {
    const m = matchLoaded(
      [saved('s', '/s.png', 'image', null), saved('v', '/v.mp4', 'video', 10)],
      [
        { id: 's', path: '/s.png' },
        { id: 'v', path: '/v.mp4' },
      ],
      new Map([
        ['/s.png', info('s2', '/s.png', 'image', null)],
        ['/v.mp4', { ...info('v2', '/v.mp4'), durationUs: 10 * S + 20_000 }],
      ]),
    );
    expect(m.notices).toEqual([]);
    expect(m.missing).toEqual([]);
  });
});
