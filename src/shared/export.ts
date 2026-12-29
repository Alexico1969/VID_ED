import type { Timeline } from './timeline';
import type { StingerTable } from './stinger';

export type PresetId = 'h264' | 'hevc' | 'prores';

export interface ExportPreset {
  id: PresetId;
  label: string;
  description: string;
  /** File extension, without the dot. */
  extension: 'mp4' | 'mov';
  /** FFmpeg muxer name. */
  format: 'mp4' | 'mov';
  video: string[];
  audio: string[];
  /** Extra output options (muxer flags). */
  extra: string[];
}

export const PRESETS: Record<PresetId, ExportPreset> = {
  h264: {
    id: 'h264',
    label: 'H.264 (MP4)',
    description: 'Plays everywhere. Best for sharing and uploading.',
    extension: 'mp4',
    format: 'mp4',
    video: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p'],
    audio: ['-c:a', 'aac', '-b:a', '320k'],
    extra: ['-movflags', '+faststart'],
  },
  hevc: {
    id: 'hevc',
    label: 'H.265 / HEVC (MP4)',
    description: 'About half the size of H.264 at similar quality; slower to encode.',
    extension: 'mp4',
    format: 'mp4',
    // hvc1 tagging lets Apple players open the file.
    video: [
      '-c:v',
      'libx265',
      '-preset',
      'medium',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-tag:v',
      'hvc1',
    ],
    audio: ['-c:a', 'aac', '-b:a', '320k'],
    extra: ['-movflags', '+faststart'],
  },
  prores: {
    id: 'prores',
    label: 'ProRes 422 HQ (MOV)',
    description: 'Large, near-lossless master for further editing or grading.',
    extension: 'mov',
    format: 'mov',
    video: ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0'],
    audio: ['-c:a', 'pcm_s16le'],
    extra: [],
  },
};

export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];

/** Video encoder family: the CPU (libx264/libx265/prores_ks) or a GPU's hardware encoder. */
export type EncoderId = 'software' | 'nvenc' | 'qsv' | 'amf';

export const ENCODER_LABELS: Record<EncoderId, string> = {
  software: 'Software (best quality per size)',
  nvenc: 'NVIDIA NVENC (GPU)',
  qsv: 'Intel Quick Sync (GPU)',
  amf: 'AMD AMF (GPU)',
};

/** FFmpeg encoder name for a GPU family and preset, or null if that combination doesn't exist. */
export function gpuEncoderName(presetId: PresetId, encoder: EncoderId): string | null {
  if (encoder === 'software' || presetId === 'prores') return null;
  return `${presetId === 'h264' ? 'h264' : 'hevc'}_${encoder}`;
}

/**
 * Video codec options for a preset on an encoder. GPU settings aim at the same visual quality
 * as the software presets (constant-quality modes), trading some size for speed.
 */
export function videoArgs(presetId: PresetId, encoder: EncoderId = 'software'): string[] {
  const name = gpuEncoderName(presetId, encoder);
  if (!name) return PRESETS[presetId].video;
  const hevc = presetId === 'hevc';
  const tag = hevc ? ['-tag:v', 'hvc1'] : [];
  switch (encoder) {
    case 'nvenc':
      return [
        '-c:v',
        name,
        '-preset',
        'p5',
        '-tune',
        'hq',
        '-rc',
        'vbr',
        '-cq',
        hevc ? '23' : '19',
        '-b:v',
        '0',
        '-pix_fmt',
        'yuv420p',
        ...tag,
      ];
    case 'qsv':
      return [
        '-c:v',
        name,
        '-preset',
        'medium',
        '-global_quality',
        hevc ? '24' : '20',
        '-pix_fmt',
        'nv12',
        ...tag,
      ];
    case 'amf':
      return [
        '-c:v',
        name,
        '-quality',
        'quality',
        '-rc',
        'cqp',
        '-qp_i',
        hevc ? '22' : '18',
        '-qp_p',
        hevc ? '24' : '20',
        '-pix_fmt',
        'yuv420p',
        ...tag,
      ];
    default:
      return PRESETS[presetId].video;
  }
}

export const GPU_FAMILIES: EncoderId[] = ['nvenc', 'qsv', 'amf'];

export interface ExportRequest {
  timeline: Timeline;
  presetId: PresetId;
  /** Output frame size; both must be even. */
  width: number;
  height: number;
  /** Absolute path of the file to write. */
  outputPath: string;
  /** Title clips rendered by the app at sequence size: clip id → PNG bytes. */
  titles?: Record<string, Uint8Array>;
  /**
   * Animated titles (see @shared/banner and @shared/textFx): intro and outro frames as PNGs, at
   * sequence size. `hold` is one turn of a middle that moves; a still one comes in `titles`.
   */
  banners?: Record<string, { intro: Uint8Array[]; hold?: Uint8Array[]; outro: Uint8Array[] }>;
  /**
   * Logo transitions rendered by the app at the output size: clip id → the first sequence frame
   * they cover and one PNG per frame from there.
   */
  logos?: Record<string, { first: number; frames: Uint8Array[] }>;
  /** Stinger media the timeline's stingers use (see @shared/stinger). */
  stingers?: StingerTable;
  /** Video encoder; defaults to software. */
  encoder?: EncoderId;
}

/** FFmpeg metadata file that turns markers into chapters (each runs to the next, or the end). */
export function chaptersMetadata(
  markers: Array<{ t: number; label: string }>,
  endUs: number,
): string | null {
  const sorted = markers.filter((m) => m.t < endUs).sort((a, b) => a.t - b.t);
  if (sorted.length === 0) return null;
  const escape = (s: string) => s.replace(/[=;#\\\n]/g, (c) => `\\${c}`);
  const lines = [';FFMETADATA1'];
  sorted.forEach((m, i) => {
    lines.push(
      '[CHAPTER]',
      'TIMEBASE=1/1000000',
      `START=${Math.round(m.t)}`,
      `END=${Math.round(sorted[i + 1]?.t ?? endUs)}`,
      `title=${escape(m.label)}`,
    );
  });
  return lines.join('\n') + '\n';
}

export interface ExportProgress {
  /** 0–1. */
  progress: number;
}

/** Rounds to the nearest even number, at least 2 (4:2:0 and 4:2:2 need even sizes). */
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export interface SizeOption {
  label: string;
  width: number;
  height: number;
}

/**
 * Output sizes for a sequence: its own size, then standard heights below it (never upscaled),
 * keeping the aspect ratio and even dimensions.
 */
export function sizeOptions(width: number, height: number): SizeOption[] {
  const base = {
    label: `Sequence (${even(width)}×${even(height)})`,
    width: even(width),
    height: even(height),
  };
  // Size by the short edge so portrait sequences get 1080×1920, 720×1280, ...
  const short = Math.min(width, height);
  const options = [base];
  for (const target of [2160, 1440, 1080, 720, 480]) {
    if (target >= short) continue;
    const scale = target / short;
    const w = even(width * scale);
    const h = even(height * scale);
    options.push({ label: `${target}p (${w}×${h})`, width: w, height: h });
  }
  return options;
}
