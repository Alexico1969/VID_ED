import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import type { MediaInfo, Waveform } from '@shared/media';
import { createLimiter } from './limit';
import { parseProbe, runFfprobe } from './probe';
import { makeProxy } from './proxy';
import { makeThumbnail } from './thumbnail';
import { makeWaveform } from './waveform';

export interface Tools {
  ffmpeg: string;
  ffprobe: string;
}

/** Bump when the cached file formats change so old caches are ignored. */
const CACHE_VERSION = 'v1';

export function mediaId(path: string, size: number, mtimeMs: number): string {
  return createHash('sha1').update(`${path}|${size}|${mtimeMs}`).digest('hex').slice(0, 16);
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes media files and produces thumbnails/waveforms, cached on disk under
 * `<cacheRoot>/<version>/<mediaId>/`. Only files that were probed can be asked for derived assets.
 */
export class MediaService {
  private readonly registry = new Map<string, MediaInfo>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  /** FFmpeg decodes are CPU-heavy; keep a couple running at a time. */
  private readonly limit = createLimiter(2);
  /** Proxy encodes are long and use every core; run them one at a time. */
  private readonly proxyLimit = createLimiter(1);
  private readonly shutdown = new AbortController();

  /** Called with (mediaId, 0–1) while proxies encode. */
  onProxyProgress: (id: string, fraction: number) => void = () => {};

  constructor(
    private readonly cacheRoot: string,
    private readonly getTools: () => Promise<Tools>,
  ) {}

  /** Kills running FFmpeg jobs (call on app quit). */
  abortAll(): void {
    this.shutdown.abort();
  }

  async probe(path: string): Promise<MediaInfo> {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Expected an absolute path');
    let st;
    try {
      st = await stat(path);
    } catch {
      throw new Error('File not found');
    }
    if (!st.isFile()) throw new Error('Not a file');

    const { ffprobe } = await this.getTools();
    let raw;
    try {
      raw = await runFfprobe(ffprobe, path);
    } catch (err) {
      // ffprobe's message is "<path>: <reason>"; keep just the reason.
      const detail = err instanceof Error ? err.message.split(': ').pop() : String(err);
      throw new Error(`Unsupported or unreadable media (${detail})`, { cause: err });
    }
    const info = parseProbe(raw, {
      id: mediaId(path, st.size, st.mtimeMs),
      path,
      name: basename(path),
      sizeBytes: st.size,
    });
    this.registry.set(info.id, info);
    return info;
  }

  async thumbnail(id: string): Promise<string | null> {
    const info = this.lookup(id);
    if (!info.video) return null;
    const file = await this.cached(info, 'thumb.jpg', async (tmp) => {
      const { ffmpeg } = await this.getTools();
      await makeThumbnail(ffmpeg, info, tmp);
    });
    return `data:image/jpeg;base64,${(await readFile(file)).toString('base64')}`;
  }

  async waveform(id: string): Promise<Waveform | null> {
    const info = this.lookup(id);
    if (!info.audio) return null;
    const file = await this.cached(info, 'waveform.json', async (tmp) => {
      const { ffmpeg } = await this.getTools();
      await writeFile(tmp, JSON.stringify(await makeWaveform(ffmpeg, info)));
    });
    return JSON.parse(await readFile(file, 'utf8')) as Waveform;
  }

  /** Makes (or reuses) the preview proxy for a probed file. Resolves once it's on disk. */
  async ensureProxy(id: string): Promise<void> {
    const info = this.lookup(id);
    if (info.kind === 'image') throw new Error('Stills do not need proxies');
    await this.cached(
      info,
      'proxy.mp4',
      async (tmp) => {
        const { ffmpeg } = await this.getTools();
        this.onProxyProgress(id, 0);
        await makeProxy(
          ffmpeg,
          info,
          tmp,
          (f) => this.onProxyProgress(id, f),
          this.shutdown.signal,
        );
      },
      this.proxyLimit,
    );
    this.onProxyProgress(id, 1);
  }

  /** Path of a finished proxy, or undefined if there is none yet. */
  async proxyPath(id: string): Promise<string | undefined> {
    if (!this.registry.has(id)) return undefined;
    const file = join(this.cacheRoot, CACHE_VERSION, id, 'proxy.mp4');
    return (await exists(file)) ? file : undefined;
  }

  /** Info for a previously probed file, or undefined. */
  get(id: string): MediaInfo | undefined {
    return this.registry.get(id);
  }

  private lookup(id: string): MediaInfo {
    const info = this.registry.get(id);
    if (!info) throw new Error('Unknown media id; probe the file first');
    return info;
  }

  /** Returns the cache file path, generating it once (deduplicating concurrent requests). */
  private async cached(
    info: MediaInfo,
    fileName: string,
    generate: (tmpPath: string) => Promise<void>,
    limit = this.limit,
  ): Promise<string> {
    const dir = join(this.cacheRoot, CACHE_VERSION, info.id);
    const file = join(dir, fileName);
    if (await exists(file)) return file;

    const key = `${info.id}/${fileName}`;
    let job = this.inflight.get(key);
    if (!job) {
      job = limit(async () => {
        await mkdir(dir, { recursive: true });
        // Keep the extension last so ffmpeg can infer the output format.
        const tmp = join(dir, `tmp-${process.pid}-${Date.now()}-${fileName}`);
        try {
          await generate(tmp);
          await rename(tmp, file);
        } finally {
          await rm(tmp, { force: true });
        }
      }).finally(() => this.inflight.delete(key));
      this.inflight.set(key, job);
    }
    await job;
    return file;
  }
}
