import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaInfo } from '@shared/media';
import { mediaUrl } from '@shared/mediaUrl';
import { contentTypeFor, createMediaHandler, parseRange } from './mediaProtocol';

describe('parseRange', () => {
  it('parses open, closed and suffix ranges', () => {
    expect(parseRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
  });

  it('flags unsatisfiable ranges and ignores unsupported ones', () => {
    expect(parseRange('bytes=100-', 100)).toBe('invalid');
    expect(parseRange('bytes=20-10', 100)).toBe('invalid');
    expect(parseRange('bytes=-0', 100)).toBe('invalid');
    expect(parseRange('bytes=-', 100)).toBe('invalid');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
    expect(parseRange(null, 100)).toBeNull();
  });
});

describe('contentTypeFor', () => {
  it('maps common extensions case-insensitively', () => {
    expect(contentTypeFor('C:\\a\\CLIP.MP4')).toBe('video/mp4');
    expect(contentTypeFor('/a/b.mov')).toBe('video/mp4');
    expect(contentTypeFor('/a/b.wav')).toBe('audio/wav');
    expect(contentTypeFor('/a/b.xyz')).toBe('application/octet-stream');
  });
});

describe('createMediaHandler', () => {
  let dir: string;
  let file: string;
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  const infos = new Map<string, MediaInfo>();
  const handler = createMediaHandler((id) => infos.get(id));

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'videoed-proto-'));
    file = join(dir, 'clip.mp4');
    await writeFile(file, bytes);
    infos.set('abc', { id: 'abc', path: file } as MediaInfo);
    infos.set('gone', { id: 'gone', path: join(dir, 'deleted.mp4') } as MediaInfo);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const get = (url: string, headers: Record<string, string> = {}) =>
    handler(new Request(url, { headers }));

  it('serves the whole file', async () => {
    const res = await get(mediaUrl('abc'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-length')).toBe('256');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
  });

  it('serves byte ranges with 206', async () => {
    const res = await get(mediaUrl('abc'), { Range: 'bytes=16-31' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 16-31/256');
    expect(res.headers.get('content-length')).toBe('16');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes.subarray(16, 32));
  });

  it('rejects unsatisfiable ranges with 416', async () => {
    const res = await get(mediaUrl('abc'), { Range: 'bytes=999-' });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */256');
  });

  it('serves finished proxies on the proxy host', async () => {
    const withProxy = createMediaHandler(
      (id) => infos.get(id),
      async (id) => (id === 'abc' ? file : undefined),
    );
    const ok = await withProxy(new Request(mediaUrl('abc', { proxy: true })));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('*');
    const none = await withProxy(new Request(mediaUrl('gone', { proxy: true })));
    expect(none.status).toBe(404);
    // Without a proxy resolver the proxy host serves nothing.
    expect((await get(mediaUrl('abc', { proxy: true }))).status).toBe(404);
  });

  it('only serves probed ids on the clip host', async () => {
    expect((await get(mediaUrl('unknown'))).status).toBe(404);
    expect((await get('media://other/abc')).status).toBe(404);
    expect((await get(mediaUrl('gone'))).status).toBe(404);
  });
});
