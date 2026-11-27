import type { MediaInfo, Waveform } from './media';

/** IPC channel names shared by main, preload and renderer. */
export const IpcChannels = {
  detectFfmpeg: 'ffmpeg:detect',
  openMediaDialog: 'media:open-dialog',
  probeMedia: 'media:probe',
  mediaThumbnail: 'media:thumbnail',
  mediaWaveform: 'media:waveform',
  ensureProxy: 'media:ensure-proxy',
  /** main → renderer event: { id, progress } while a proxy encodes. */
  proxyProgress: 'media:proxy-progress',
} as const;

export interface ProxyProgress {
  id: string;
  /** 0–1; 1 means finished. */
  progress: number;
}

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
  /** Makes the preview proxy (or reuses a cached one); resolves when it's ready. */
  ensureProxy(id: string): Promise<void>;
  /** Subscribes to proxy encode progress; returns an unsubscribe function. */
  onProxyProgress(listener: (p: ProxyProgress) => void): () => void;
  /** Absolute path of a File from a drag-and-drop event ("" if it has none). */
  getPathForFile(file: File): string;
}
