import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { LoadedProject } from '@shared/ipc';
import {
  parseProject,
  ProjectError,
  serializeProject,
  type ProjectFile,
  type RecoveryInfo,
  type SavedMedia,
} from '@shared/project';

/** Where each saved media entry was found on disk now (null if nowhere). */
export type ResolvedMedia = LoadedProject['resolved'][number];

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Adds each media file's path relative to the project (when on the same drive). */
export function withRelativePaths(p: ProjectFile, projectPath: string): ProjectFile {
  const dir = dirname(projectPath);
  return {
    ...p,
    media: p.media.map((m) => {
      const rel = relative(dir, m.path);
      // Across drives, relative() returns an absolute path: nothing useful to store.
      const relativePath = rel && !isAbsolute(rel) ? rel.split('\\').join('/') : undefined;
      const { relativePath: _old, ...rest } = m;
      void _old;
      return relativePath ? { ...rest, relativePath } : rest;
    }),
  };
}

/** Places to look for a saved media file: where it was, then relative to the project. */
export function candidatePaths(m: SavedMedia, projectPath: string | null): string[] {
  const out = [m.path];
  if (projectPath && m.relativePath) out.push(resolve(dirname(projectPath), m.relativePath));
  return [...new Set(out)];
}

export async function resolveMedia(
  p: ProjectFile,
  projectPath: string | null,
): Promise<ResolvedMedia[]> {
  return Promise.all(
    p.media.map(async (m) => {
      for (const c of candidatePaths(m, projectPath))
        if (await isFile(c)) return { id: m.id, path: c };
      return { id: m.id, path: null };
    }),
  );
}

/** Writes via a temp file + rename so a crash mid-save never leaves a half-written project. */
export async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  await writeFile(tmp, text, 'utf8');
  try {
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export async function writeProject(path: string, p: ProjectFile): Promise<void> {
  if (!isAbsolute(path)) throw new ProjectError('Project path must be absolute');
  await writeAtomic(path, serializeProject(withRelativePaths(p, path)));
}

export async function readProject(path: string): Promise<LoadedProject> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new ProjectError(`Could not read ${basename(path)}.`);
  }
  const project = parseProject(text);
  return { project, resolved: await resolveMedia(project, path) };
}

/**
 * For each name, a file with that name in `dir` (case-insensitive on Windows), if one exists.
 * Used to relink a whole folder of moved media after the user finds one file.
 */
export async function findSiblings(dir: string, names: string[]): Promise<Record<string, string>> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return {};
  }
  const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const byName = new Map(entries.map((e) => [fold(e), e]));
  const found: Record<string, string> = {};
  for (const name of names) {
    const hit = byName.get(fold(name));
    if (hit && (await isFile(join(dir, hit)))) found[name] = join(dir, hit);
  }
  return found;
}

/**
 * One autosave slot. It exists only while there are unsaved changes, so finding it at startup
 * means the last session ended without saving or discarding them (a crash or a kill).
 */
export class Autosave {
  private readonly file: string;
  /** Serialise writes so a slow disk can't interleave two saves. */
  private queue: Promise<void> = Promise.resolve();

  constructor(dir: string) {
    this.file = join(dir, 'autosave.json');
  }

  write(project: ProjectFile, projectPath: string | null): Promise<void> {
    const job = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const payload = { projectPath, savedAt: new Date().toISOString(), project };
      await writeAtomic(this.file, JSON.stringify(payload));
    });
    this.queue = job.catch(() => {});
    return job;
  }

  async read(): Promise<RecoveryInfo | null> {
    await this.queue;
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      return null;
    }
    try {
      const raw = JSON.parse(text) as {
        projectPath?: unknown;
        savedAt?: unknown;
        project?: unknown;
      };
      const project = parseProject(JSON.stringify(raw.project));
      return {
        project,
        projectPath: typeof raw.projectPath === 'string' ? raw.projectPath : null,
        savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '',
      };
    } catch {
      // A corrupt autosave is useless; don't keep offering it.
      await this.clear();
      return null;
    }
  }

  async clear(): Promise<void> {
    await this.queue;
    await rm(this.file, { force: true });
  }
}
