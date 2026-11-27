export type MediaKind = 'video' | 'audio' | 'image';

export interface Rational {
  num: number;
  den: number;
}

export interface VideoStreamInfo {
  codec: string;
  /** Coded size as stored in the file. */
  width: number;
  height: number;
  /** Size as shown on screen, after applying rotation. */
  displayWidth: number;
  displayHeight: number;
  /** Clockwise display rotation in degrees: 0, 90, 180 or 270. */
  rotation: number;
  fps: Rational | null;
  pixFmt: string | null;
}

export interface AudioStreamInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  channelLayout: string | null;
}

export interface MediaInfo {
  /** Stable id derived from path, size and modification time. */
  id: string;
  path: string;
  name: string;
  sizeBytes: number;
  kind: MediaKind;
  container: string;
  /** Integer microseconds; null for still images. */
  durationUs: number | null;
  bitRate: number | null;
  video: VideoStreamInfo | null;
  audio: AudioStreamInfo | null;
  /** Why the preview must use a transcoded proxy instead of the original, or null. */
  proxyReason: string | null;
}

export interface Waveform {
  peaksPerSecond: number;
  /** Peak amplitude per bucket, 0–255. */
  peaks: number[];
}

/** Extensions offered in the import dialog. Drag-and-drop accepts anything ffprobe can read. */
export const MEDIA_EXTENSIONS = {
  video: [
    'mp4',
    'mov',
    'm4v',
    'mkv',
    'webm',
    'avi',
    'mts',
    'm2ts',
    'mxf',
    'mpg',
    'mpeg',
    'wmv',
    'flv',
    '3gp',
    'gif',
  ],
  audio: ['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'wma', 'aif', 'aiff'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'],
} as const;
