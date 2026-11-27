import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FfmpegStatus, ToolInfo } from '@shared/ipc';

type ToolName = 'ffmpeg' | 'ffprobe';

/** Env vars that override where each tool is looked up. */
export const OVERRIDE_ENV: Record<ToolName, string> = {
  ffmpeg: 'VIDEOED_FFMPEG',
  ffprobe: 'VIDEOED_FFPROBE',
};

/**
 * Extracts the version from the first line of `ffmpeg -version` / `ffprobe -version`,
 * e.g. "ffmpeg version 9.0.1-full_build-www.gyan.dev Copyright ..." → "9.0.1-full_build-www.gyan.dev".
 */
export function parseVersion(tool: ToolName, output: string): string | null {
  const firstLine = output.split(/\r?\n/, 1)[0] ?? '';
  const match = new RegExp(`^${tool} version (\\S+)`).exec(firstLine.trim());
  return match?.[1] ?? null;
}

export type Runner = (cmd: string, args: string[]) => Promise<string>;

const defaultRunner: Runner = (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });

async function probeTool(
  tool: ToolName,
  env: NodeJS.ProcessEnv,
  run: Runner,
): Promise<ToolInfo | string> {
  const exe = process.platform === 'win32' ? `${tool}.exe` : tool;
  const bundled = bundledDir ? join(bundledDir, exe) : null;
  const cmd = env[OVERRIDE_ENV[tool]]?.trim() || (bundled && existsSync(bundled) ? bundled : tool);
  try {
    const output = await run(cmd, ['-version']);
    const version = parseVersion(tool, output);
    if (!version) return `${tool}: unrecognised output from "${cmd} -version"`;
    return { path: cmd, version };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return `${tool}: could not run "${cmd}" (${reason}). Install FFmpeg and add it to PATH, or set ${OVERRIDE_ENV[tool]}.`;
  }
}

/** A folder shipped with the app that may hold ffmpeg/ffprobe (checked after the env overrides). */
let bundledDir: string | null = null;
export function setBundledFfmpegDir(dir: string | null): void {
  bundledDir = dir;
}

/**
 * Finds ffmpeg and ffprobe: the VIDEOED_FFMPEG / VIDEOED_FFPROBE overrides first, then a copy
 * shipped next to the app (see setBundledFfmpegDir), then PATH.
 */
export async function detectFfmpeg(
  env: NodeJS.ProcessEnv = process.env,
  run: Runner = defaultRunner,
): Promise<FfmpegStatus> {
  const [ffmpeg, ffprobe] = await Promise.all([
    probeTool('ffmpeg', env, run),
    probeTool('ffprobe', env, run),
  ]);
  const errors = [ffmpeg, ffprobe].filter((r): r is string => typeof r === 'string');
  return {
    ffmpeg: typeof ffmpeg === 'string' ? null : ffmpeg,
    ffprobe: typeof ffprobe === 'string' ? null : ffprobe,
    errors,
  };
}
