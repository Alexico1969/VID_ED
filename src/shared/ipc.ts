/** IPC channel names shared by main, preload and renderer. */
export const IpcChannels = {
  detectFfmpeg: 'ffmpeg:detect',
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
}
