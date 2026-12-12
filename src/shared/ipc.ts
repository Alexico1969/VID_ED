import type { ExportRequest, PresetId } from './export';
import type { MediaInfo, Waveform } from './media';
import type { ProjectFile, RecoveryInfo } from './project';

/** IPC channel names shared by main, preload and renderer. */
/** A project in the "Open recent" list. */
export interface RecentProject {
  path: string;
  /** File name without the extension. */
  name: string;
  folder: string;
  /** False when the file has been moved or deleted since. */
  exists: boolean;
}

export const IpcChannels = {
  detectFfmpeg: 'ffmpeg:detect',
  openMediaDialog: 'media:open-dialog',
  probeMedia: 'media:probe',
  mediaThumbnail: 'media:thumbnail',
  mediaWaveform: 'media:waveform',
  ensureProxy: 'media:ensure-proxy',
  /** main → renderer event: { id, progress } while a proxy encodes. */
  proxyProgress: 'media:proxy-progress',
  chooseExportPath: 'export:choose-path',
  startExport: 'export:start',
  cancelExport: 'export:cancel',
  /** main → renderer event: { progress } while exporting. */
  exportProgress: 'export:progress',
  revealExport: 'export:reveal',
  gpuEncoders: 'export:gpu-encoders',
  takeLaunchFile: 'project:take-launch-file',
  /** main → renderer event: open this project (a second launch passed it). */
  openFile: 'project:open-file',
  pickMediaFile: 'media:pick-file',
  findSiblings: 'media:find-siblings',
  builtinClips: 'media:builtin-clips',
  stingers: 'media:stingers',
  openProjectDialog: 'project:open-dialog',
  recentProjects: 'project:recent',
  forgetRecent: 'project:forget-recent',
  saveProjectDialog: 'project:save-dialog',
  readProject: 'project:read',
  writeProject: 'project:write',
  autosave: 'project:autosave',
  checkRecovery: 'project:check-recovery',
  discardRecovery: 'project:discard-recovery',
  setProjectState: 'project:set-state',
  confirmDiscard: 'project:confirm-discard',
  closeWindowNow: 'project:close-now',
  /** main → renderer event: the user chose "Save" when closing; save, then close. */
  saveAndClose: 'project:save-and-close',
} as const;

/** A clip shipped with the app. */
export interface BuiltinClip {
  /** Display name (file name without extension). */
  name: string;
  path: string;
}

/** Saved media entries and where each was found now (path null = missing). */
export interface LoadedProject {
  project: ProjectFile;
  resolved: Array<{ id: string; path: string | null }>;
}

export type DiscardChoice = 'save' | 'discard' | 'cancel';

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
  /** Save dialog for an export; resolves to the chosen path, or null if cancelled. */
  chooseExportPath(suggestedName: string, presetId: PresetId): Promise<string | null>;
  /**
   * Renders the timeline to a file; resolves with the written path. Rejects with
   * "Export cancelled" when cancelled, or FFmpeg's error.
   */
  startExport(request: ExportRequest): Promise<string>;
  cancelExport(): Promise<void>;
  /** Subscribes to export progress (0–1); returns an unsubscribe function. */
  onExportProgress(listener: (progress: number) => void): () => void;
  /** Shows a finished export in Explorer/Finder. */
  revealExport(path: string): Promise<void>;
  /** Hardware encoders that work here (e.g. "h264_nvenc"), found by test encodes; cached. */
  gpuEncoders(): Promise<string[]>;
  /** The project file VideoEd was launched with, once (null afterwards or if none). */
  takeLaunchFile(): Promise<string | null>;
  /** Project files handed over by later launches. */
  onOpenFile(listener: (path: string) => void): () => void;
  /** Picks one media file (for relinking); null if cancelled. */
  pickMediaFile(title: string): Promise<string | null>;
  /** Clips shipped with VideoEd, for one-click use (sorted by name). */
  builtinClips(): Promise<BuiltinClip[]>;
  /** Stinger files that ship with the app and are present: stinger id → path. */
  stingers(): Promise<Record<string, string>>;
  /** Files in the same folder as `path` named like `names` (name → path). */
  findSiblings(path: string, names: string[]): Promise<Record<string, string>>;

  openProjectDialog(): Promise<string | null>;
  /** The last few projects saved or opened, newest first. */
  recentProjects(): Promise<RecentProject[]>;
  /** Drops a project from the recent list (e.g. it was deleted). */
  forgetRecent(path: string): Promise<void>;
  saveProjectDialog(suggestedName: string): Promise<string | null>;
  readProject(path: string): Promise<LoadedProject>;
  /** Saves atomically and clears the autosave. */
  writeProject(path: string, project: ProjectFile): Promise<void>;
  autosave(project: ProjectFile, projectPath: string | null): Promise<void>;
  /** An autosave left behind by a session that didn't finish cleanly, with media resolved. */
  checkRecovery(): Promise<(RecoveryInfo & Pick<LoadedProject, 'resolved'>) | null>;
  discardRecovery(): Promise<void>;
  /** Tells main whether there are unsaved changes (for the close prompt). */
  setProjectState(state: { dirty: boolean; name: string }): void;
  /** "Save changes to X?" — for New/Open with unsaved changes. */
  confirmDiscard(name: string): Promise<DiscardChoice>;
  /** Closes the window without asking again (after a save-and-close). */
  closeWindowNow(): void;
  onSaveAndClose(listener: () => void): () => void;

  /** Absolute path of a File from a drag-and-drop event ("" if it has none). */
  getPathForFile(file: File): string;
}
