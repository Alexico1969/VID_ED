import { stat } from 'node:fs/promises';
import type { MediaInfo } from '@shared/media';
import { runProcess } from './process';

export const THUMB_MAX_WIDTH = 320;

async function nonEmpty(file: string): Promise<boolean> {
  try {
    return (await stat(file)).size > 0;
  } catch {
    return false;
  }
}

function thumbArgs(path: string, out: string, seekSeconds: number): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(seekSeconds > 0 ? ['-ss', seekSeconds.toFixed(3)] : []),
    '-i',
    path,
    '-map',
    '0:v:0',
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${THUMB_MAX_WIDTH},iw)':-2`,
    '-q:v',
    '4',
    '-y',
    out,
  ];
}

/**
 * Writes a JPEG thumbnail of `info` to `out` (which must end in .jpg).
 * Video thumbnails come from ~10% in (capped at 1 s) to skip black lead-in frames.
 */
export async function makeThumbnail(ffmpeg: string, info: MediaInfo, out: string): Promise<void> {
  const seek =
    info.kind === 'video' && info.durationUs ? Math.min(1, (info.durationUs / 1e6) * 0.1) : 0;
  await runProcess(ffmpeg, thumbArgs(info.path, out, seek));
  if (seek > 0 && !(await nonEmpty(out))) {
    // Seeking can land past the last frame of very short or oddly-muxed clips.
    await runProcess(ffmpeg, thumbArgs(info.path, out, 0));
  }
  if (!(await nonEmpty(out))) throw new Error('ffmpeg produced no thumbnail frame');
}
