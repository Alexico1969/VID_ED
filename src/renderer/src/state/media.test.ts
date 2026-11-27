import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoEdApi } from '@shared/ipc';
import type { MediaInfo } from '@shared/media';
import { useMediaStore } from './media';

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
  };
}

function installApi(overrides: Partial<VideoEdApi> = {}) {
  const api = {
    probeMedia: vi.fn(async (path: string) => {
      if (path.endsWith('.txt'))
        throw new Error("Error invoking remote method 'media:probe': Error: Unsupported");
      return info(path, path.endsWith('.wav') ? 'audio' : 'video');
    }),
    mediaThumbnail: vi.fn(async (id: string) => `data:${id}`),
    mediaWaveform: vi.fn(async () => ({ peaksPerSecond: 100, peaks: [1, 2, 3] })),
    ...overrides,
  };
  (globalThis as unknown as { window: { api: Partial<VideoEdApi> } }).window = { api };
  return api;
}

describe('media store', () => {
  beforeEach(() => {
    useMediaStore.setState({ items: [], selectedPath: null });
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

  it('removes items and clears the selection', async () => {
    installApi();
    await useMediaStore.getState().importPaths(['/a.mp4', '/c.mp4']);
    useMediaStore.getState().remove('/a.mp4');
    expect(useMediaStore.getState().items.map((i) => i.path)).toEqual(['/c.mp4']);
    expect(useMediaStore.getState().selectedPath).toBeNull();
  });
});
