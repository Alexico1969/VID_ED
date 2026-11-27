import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import type { MediaInfo } from '@shared/media';
import { MEDIA_HOST, MEDIA_SCHEME } from '@shared/mediaUrl';

export { MEDIA_SCHEME };

export interface ByteRange {
  start: number;
  /** Inclusive. */
  end: number;
}

/**
 * Parses a single-range HTTP Range header against a file of `size` bytes.
 * Returns null when there is no (usable) header, or 'invalid' when the range can't be satisfied.
 */
export function parseRange(header: string | null, size: number): ByteRange | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // Multi-range or other units: fall back to the whole file.
  const [, rawStart = '', rawEnd = ''] = m;
  if (rawStart === '' && rawEnd === '') return 'invalid';

  let start: number;
  let end: number;
  if (rawStart === '') {
    // Suffix range: the last N bytes.
    const suffix = Number(rawEnd);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  // Chromium's MP4 demuxer reads QuickTime files; it rejects the video/quicktime type.
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Handler for `media://clip/<id>`. Only serves files that were probed (looked up by id),
 * so the renderer can't use it to read arbitrary paths.
 */
export function createMediaHandler(lookup: (id: string) => MediaInfo | undefined) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const info = url.host === MEDIA_HOST ? lookup(id) : undefined;
    if (!info) return new Response('Not found', { status: 404 });

    let size: number;
    try {
      size = (await stat(info.path)).size;
    } catch {
      return new Response('File is no longer available', { status: 404 });
    }

    const headers = new Headers({
      'Content-Type': contentTypeFor(info.path),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    const range = parseRange(request.headers.get('range'), size);
    if (range === 'invalid') {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    if (size === 0) {
      headers.set('Content-Length', '0');
      return new Response(null, { status: 200, headers });
    }

    const { start, end } = range ?? { start: 0, end: size - 1 };
    headers.set('Content-Length', String(end - start + 1));
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    const body = Readable.toWeb(createReadStream(info.path, { start, end })) as ReadableStream;
    return new Response(request.method === 'HEAD' ? null : body, {
      status: range ? 206 : 200,
      headers,
    });
  };
}
