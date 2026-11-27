import type { MediaInfo, Waveform } from './media';

/** IPC channel names shared by main, preload and renderer. */
export const IpcChannels = {
  detectFfmpeg: 'ffmpeg:detect',
  openMediaDialog: 'media:open-dialog',
  probeMedia: 'media:probe',
  mediaThumbnail: 'media:thumbnail',
  mediaWaveform: 'media:waveform',
} as const;

export interface ToolInfo {
  /** Absolute path or command name that was executed. */
  path: string;
  /** Version string, e.g. "9.0.1-full_build-www.gyan.dev". */
  version: string;
}

export interface FfmpegStatus {
  ffmpeg: ToolInfo | null;
  ffprobe: ToolInfo | null;
  /** Human-readable reasons for any tool that was not found. */
  errors: string[];
}

/** API exposed to the renderer as `window.api` by the preload script. */
export interface VideoEdApi {
  detectFfmpeg(): Promise<FfmpegStatus>;
  /** Shows the native file picker; resolves to the chosen absolute paths (empty if cancelled). */
  openMediaDialog(): Promise<string[]>;
  /** Reads stream info with ffprobe. Rejects if the file is missing or has no audio/video. */
  probeMedia(path: string): Promise<MediaInfo>;
  /** JPEG data URL of a representative frame, or null for audio-only media. */
  mediaThumbnail(id: string): Promise<string | null>;
  /** Audio peaks for drawing a waveform, or null when the media has no audio. */
  mediaWaveform(id: string): Promise<Waveform | null>;
  /** Absolute path of a File from a drag-and-drop event ("" if it has none). */
  getPathForFile(file: File): string;
}
