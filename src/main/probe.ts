import type { AudioStreamInfo, MediaInfo, Rational, VideoStreamInfo } from '@shared/media';
import { proxyReason } from '@shared/proxy';
import { runCapture } from './process';

/** The subset of `ffprobe -print_format json -show_format -show_streams` output we read. */
export interface FfprobeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: Array<{ side_data_type?: string; rotation?: number }>;
}

export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string };
}

type BaseInfo = Pick<MediaInfo, 'id' | 'path' | 'name' | 'sizeBytes'>;

/** Demuxers that read single still images ("image2", "png_pipe", "jpeg_pipe", ...). */
const IMAGE_FORMAT = /(^|,)(image2|[a-z0-9]+_pipe)(,|$)/;

export function parseRational(value: string | undefined): Rational | null {
  const m = value ? /^(\d+)\/(\d+)$/.exec(value) : null;
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  return num > 0 && den > 0 ? { num, den } : null;
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Clockwise display rotation, normalised to 0/90/180/270. */
function rotationOf(s: FfprobeStream): number {
  // A display matrix stores the counter-clockwise rotation; the legacy "rotate" tag stores clockwise.
  const matrix = s.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation;
  const clockwise = matrix !== undefined ? -matrix : (toNumber(s.tags?.['rotate']) ?? 0);
  const snapped = Math.round(clockwise / 90) * 90;
  return ((snapped % 360) + 360) % 360;
}

function videoInfo(s: FfprobeStream, still: boolean): VideoStreamInfo | null {
  if (!s.width || !s.height) return null;
  const rotation = rotationOf(s);
  const swap = rotation === 90 || rotation === 270;
  return {
    codec: s.codec_name ?? 'unknown',
    width: s.width,
    height: s.height,
    displayWidth: swap ? s.height : s.width,
    displayHeight: swap ? s.width : s.height,
    rotation,
    fps: still ? null : (parseRational(s.avg_frame_rate) ?? parseRational(s.r_frame_rate)),
    pixFmt: s.pix_fmt ?? null,
  };
}

function audioInfo(s: FfprobeStream): AudioStreamInfo {
  return {
    codec: s.codec_name ?? 'unknown',
    sampleRate: toNumber(s.sample_rate) ?? 0,
    channels: s.channels ?? 0,
    channelLayout: s.channel_layout ?? null,
  };
}

/** Turns raw ffprobe output into MediaInfo. Throws if there is nothing playable. */
export function parseProbe(raw: FfprobeOutput, base: BaseInfo): MediaInfo {
  const streams = raw.streams ?? [];
  // Cover art in audio files shows up as a one-frame "attached picture" video stream.
  const v = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const a = streams.find((s) => s.codec_type === 'audio');
  const container = raw.format?.format_name ?? 'unknown';

  const still = !!v && !a && IMAGE_FORMAT.test(container) && v.codec_name !== 'gif';
  const video = v ? videoInfo(v, still) : null;
  const audio = a ? audioInfo(a) : null;
  if (!video && !audio) throw new Error('No video or audio streams found');

  const seconds = still ? null : toNumber(raw.format?.duration);
  const kind = still ? 'image' : video ? 'video' : 'audio';
  return {
    ...base,
    kind,
    container,
    durationUs: seconds !== null && seconds > 0 ? Math.round(seconds * 1_000_000) : null,
    bitRate: toNumber(raw.format?.bit_rate),
    video,
    audio,
    proxyReason: proxyReason({ kind, container, video, audio }),
  };
}

export async function runFfprobe(ffprobe: string, path: string): Promise<FfprobeOutput> {
  const json = await runCapture(ffprobe, [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    path,
  ]);
  return JSON.parse(json) as FfprobeOutput;
}
