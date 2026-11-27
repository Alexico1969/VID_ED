import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoEdApi } from '@shared/ipc';
import type { MediaInfo } from '@shared/media';
import { emptyTimeline } from '@shared/timeline';
import { itemForMedia, playbackUrl, useMediaStore } from './media';
import { useTimelineStore } from './timeline';

function info(path: string, kind: MediaInfo['kind']): MediaInfo {
  return {
    id: `id:${path}`,
    path,
    name: path,
    sizeBytes: 1,
    kind,
    container: 'x',
    durationUs: kind === 'image' ? null : 1_000_000,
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
            fps: null,
            pixFmt: null,
          },
    audio:
      kind === 'image'
        ? null
        : { codec: 'aac', sampleRate: 48000, channels: 2, channelLayout: null },
    // .mov fixtures stand in for media that needs a proxy.
    proxyReason: path.endsWith('.mov') ? 'ProRes video can’t be previewed directly' : null,
  };
}

function installApi(overrides: Partial<VideoEdApi> = {}) {
  const progressListeners = new Set<(p: { id: string; progress: number }) => void>();
  const api = {
    probeMedia: vi.fn(async (path: string) => {
      if (path.endsWith('.txt'))
        throw new Error("Error invoking remote method 'media:probe': Error: Unsupported");
      return info(path, path.endsWith('.wav') ? 'audio' : 'video');
    }),
    mediaThumbnail: vi.fn(async (id: string) => `data:${id}`),
    mediaWaveform: vi.fn(async () => ({ peaksPerSecond: 100, peaks: [1, 2, 3] })),
    ensureProxy: vi.fn(async (id: string) => {
      for (const l of progressListeners) l({ id, progress: 0.5 });
    }),
    onProxyProgress: vi.fn((l: (p: { id: string; progress: number }) => void) => {
      progressListeners.add(l);
      return () => progressListeners.delete(l);
    }),
    ...overrides,
  };
  (globalThis as unknown as { window: { api: Partial<VideoEdApi> } }).window = { api };
  return api;
}

describe('media store', () => {
  beforeEach(() => {
    useMediaStore.setState({ items: [], selectedPath: null });
    useTimelineStore.getState().load(emptyTimeline());
  });

  it('imports files, selects the first, and loads previews', async () => {
    const api = installApi();
    await useMediaStore.getState().importPaths(['/a.mp4', '/b.wav']);
    const { items, selectedPath } = useMediaStore.getState();

    expect(selectedPath).toBe('/a.mp4');
    expect(items.map((i) => [i.name, i.status])).toEqual([
      ['a.mp4', 'ready'],
      ['b.wav', 'ready'],
    ]);
    expect(items[0]!.thumbnail).toBe('data:id:/a.mp4');
    expect(items[1]!.thumbnail).toBeNull(); // audio-only: no thumbnail requested
    expect(api.mediaThumbnail).toHaveBeenCalledTimes(1);
    expect(items[1]!.waveform?.peaks).toEqual([1, 2, 3]);
  });

  it('skips duplicates, including within one drop', async () => {
    const api = installApi();
    await useMediaStore.getState().importPaths(['/a.mp4', '/a.mp4']);
    await useMediaStore.getState().importPaths(['/a.mp4', '']);
    expect(useMediaStore.getState().items).toHaveLength(1);
    expect(api.probeMedia).toHaveBeenCalledTimes(1);
  });

  it('shows probe errors without the IPC prefix', async () => {
    installApi();
    await useMediaStore.getState().importPaths(['/notes.txt']);
    const [item] = useMediaStore.getState().items;
    expect(item).toMatchObject({ status: 'error', error: 'Unsupported' });
  });

  it('keeps the item when a thumbnail fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    installApi({ mediaThumbnail: vi.fn(async () => Promise.reject(new Error('decode failed'))) });
    await useMediaStore.getState().importPaths(['/a.mp4']);
    expect(useMediaStore.getState().items[0]).toMatchObject({ status: 'ready', thumbnail: null });
  });

  it('sets marks and drops the other mark when they cross', async () => {
    installApi();
    await useMediaStore.getState().importPaths(['/a.mp4']);
    const { setMarks } = useMediaStore.getState();
    setMarks('/a.mp4', { markIn: 100, markOut: 500 });
    expect(useMediaStore.getState().items[0]).toMatchObject({ markIn: 100, markOut: 500 });
    setMarks('/a.mp4', { markIn: 600 }); // past the out: out is dropped
    expect(useMediaStore.getState().items[0]).toMatchObject({ markIn: 600, markOut: undefined });
    setMarks('/a.mp4', { markOut: 200 }); // before the in: in is dropped
    expect(useMediaStore.getState().items[0]).toMatchObject({ markIn: undefined, markOut: 200 });
    setMarks('/a.mp4', { markIn: undefined, markOut: undefined });
    expect(useMediaStore.getState().items[0]!.markOut).toBeUndefined();
  });

  it('makes proxies automatically for media that needs one', async () => {
    const api = installApi();
    await useMediaStore.getState().importPaths(['/clip.mov', '/ok.mp4']);
    await vi.waitFor(() => expect(useMediaStore.getState().items[0]!.proxy?.status).toBe('ready'));
    expect(api.ensureProxy).toHaveBeenCalledTimes(1);
    expect(api.ensureProxy).toHaveBeenCalledWith('id:/clip.mov');
    const [mov, mp4] = useMediaStore.getState().items;
    expect(playbackUrl(mov)).toBe('media://proxy/id%3A%2Fclip.mov');
    expect(playbackUrl(mp4)).toBe('media://clip/id%3A%2Fok.mp4');
    expect(mp4!.proxy).toBeUndefined();
  });

  it('has no playable URL while a needed proxy is pending or failed', async () => {
    installApi({ ensureProxy: vi.fn(() => Promise.reject(new Error('encoder exploded'))) });
    await useMediaStore.getState().importPaths(['/clip.mov']);
    await vi.waitFor(() => expect(useMediaStore.getState().items[0]!.proxy?.status).toBe('error'));
    const [item] = useMediaStore.getState().items;
    expect(item!.proxy?.error).toBe('encoder exploded');
    expect(playbackUrl(item)).toBeNull();
  });

  it('requests a proxy on demand (decode failure) and retries after an error', async () => {
    let fail = true;
    const api = installApi({
      ensureProxy: vi.fn(async () => {
        if (fail) throw new Error('no');
      }),
    });
    await useMediaStore.getState().importPaths(['/a.mp4']);
    await useMediaStore.getState().requestProxy('/a.mp4');
    expect(useMediaStore.getState().items[0]!.proxy?.status).toBe('error');
    fail = false;
    await useMediaStore.getState().requestProxy('/a.mp4');
    expect(useMediaStore.getState().items[0]!.proxy?.status).toBe('ready');
    await useMediaStore.getState().requestProxy('/a.mp4'); // already ready: no new encode
    expect(api.ensureProxy).toHaveBeenCalledTimes(2);
  });

  it('refuses to remove media that timeline clips use', async () => {
    installApi();
    await useMediaStore.getState().importPaths(['/a.mp4']);
    const [item] = useMediaStore.getState().items;
    useTimelineStore.getState().appendMedia(item!.info!);
    expect(useMediaStore.getState().remove('/a.mp4')).toBe(false);
    expect(useMediaStore.getState().items).toHaveLength(1);
    useTimelineStore.getState().load(emptyTimeline());
    expect(useMediaStore.getState().remove('/a.mp4')).toBe(true);
  });

  it('relinks a missing item to a new file, keeping its marks', async () => {
    installApi();
    useMediaStore.getState().addMissing({
      id: 'old',
      path: '/gone/a.mp4',
      name: 'a.mp4',
      kind: 'video',
      durationUs: 1_000_000,
      sizeBytes: 1,
      markIn: 100,
    });
    expect(useMediaStore.getState().items[0]).toMatchObject({ status: 'missing', markIn: 100 });
    expect(itemForMedia(useMediaStore.getState().items, 'old')?.path).toBe('/gone/a.mp4');

    const info = await useMediaStore.getState().relinkItem('/gone/a.mp4', '/found/a.mp4');
    expect(info.id).toBe('id:/found/a.mp4');
    expect(useMediaStore.getState().items).toEqual([
      expect.objectContaining({ path: '/found/a.mp4', status: 'ready', markIn: 100 }),
    ]);
  });

  it('puts the missing placeholder back when the chosen file is unreadable', async () => {
    installApi();
    useMediaStore.getState().addMissing({
      id: 'old',
      path: '/gone/a.mp4',
      name: 'a.mp4',
      kind: 'video',
      durationUs: 1,
      sizeBytes: 1,
    });
    await expect(useMediaStore.getState().relinkItem('/gone/a.mp4', '/notes.txt')).rejects.toThrow(
      'Unsupported',
    );
    expect(useMediaStore.getState().items).toEqual([
      expect.objectContaining({ path: '/gone/a.mp4', status: 'missing' }),
    ]);
  });

  it('removes items and clears the selection', async () => {
    installApi();
    await useMediaStore.getState().importPaths(['/a.mp4', '/c.mp4']);
    useMediaStore.getState().remove('/a.mp4');
    expect(useMediaStore.getState().items.map((i) => i.path)).toEqual(['/c.mp4']);
    expect(useMediaStore.getState().selectedPath).toBeNull();
  });
});
