import type { MediaInfo } from './media';

/** Codecs Chromium's built-in pipeline decodes reliably on every platform. */
const PLAYABLE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1']);
const PLAYABLE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
/** PCM only plays inside WAV. */
const PCM = /^pcm_(s16le|s24le|s32le|f32le|u8)$/;
/** Pixel formats Chromium decodes for H.264 (no 10-bit, 4:2:2 or 4:4:4). */
const H264_PIX_FMTS = new Set(['yuv420p', 'yuvj420p', 'nv12']);
/** Containers (ffprobe format names) the preview can open. */
const PLAYABLE_CONTAINERS = new Set([
  'mov',
  'mp4',
  'm4a',
  'webm',
  'matroska',
  'ogg',
  'wav',
  'mp3',
  'flac',
  'aac',
]);
/** Above roughly 1080p, decoding several streams at once gets heavy; preview a proxy instead. */
const MAX_PREVIEW_PIXELS = 1920 * 1088;

const CODEC_NAMES: Record<string, string> = {
  prores: 'ProRes',
  hevc: 'HEVC',
  dnxhd: 'DNxHD',
  mpeg2video: 'MPEG-2',
  mpeg4: 'MPEG-4 Part 2',
  gif: 'GIF',
  mjpeg: 'Motion JPEG',
};
const label = (codec: string) => CODEC_NAMES[codec] ?? codec;

/**
 * Why `info` needs a proxy for preview playback, or null if the original plays directly.
 * Stills never need one.
 */
export function proxyReason(
  info: Pick<MediaInfo, 'kind' | 'container' | 'video' | 'audio'>,
): string | null {
  if (info.kind === 'image') return null;
  const { video, audio } = info;

  const containers = info.container.split(',');
  if (!containers.some((c) => PLAYABLE_CONTAINERS.has(c))) {
    return `${containers[0]} files can't be previewed directly`;
  }
  if (video) {
    if (!PLAYABLE_VIDEO.has(video.codec))
      return `${label(video.codec)} video can't be previewed directly`;
    if (video.codec === 'h264' && video.pixFmt && !H264_PIX_FMTS.has(video.pixFmt)) {
      return `H.264 in ${video.pixFmt} can't be previewed directly`;
    }
    if (video.displayWidth * video.displayHeight > MAX_PREVIEW_PIXELS) {
      return `${video.displayWidth}×${video.displayHeight} is larger than 1080p`;
    }
  }
  if (audio) {
    const pcmOk = PCM.test(audio.codec) && containers.includes('wav');
    if (!PLAYABLE_AUDIO.has(audio.codec) && !pcmOk) {
      return `${label(audio.codec)} audio can't be previewed directly`;
    }
  }
  return null;
}
