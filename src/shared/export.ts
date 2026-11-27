import type { Timeline } from './timeline';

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
