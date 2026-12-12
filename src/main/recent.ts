import { access, mkdir, readFile } from 'node:fs/promises';
import { dirname, normalize } from 'node:path';
import type { RecentProject } from '@shared/ipc';
import { projectName } from '@shared/project';
import { writeAtomic } from './project';

/** How many projects "Open recent" lists. */
export const RECENT_LIMIT = 5;

interface Stored {
  /** Folder of the last project saved or opened; dialogs start there. */
  lastFolder: string | null;
  /** Project paths, newest first. */
  recent: string[];
}

/** Windows paths are case-insensitive: one entry per file however it's spelled. */
const same = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** `path` moved to the front of `list`, without duplicates, at most RECENT_LIMIT long. */
export function pushRecent(list: readonly string[], path: string): string[] {
  return [path, ...list.filter((p) => !same(p, path))].slice(0, RECENT_LIMIT);
}

/**
 * Remembers where projects live between sessions: the last folder used and the last few
 * projects saved or opened. Kept in a small JSON file in the app's data folder.
 */
export class RecentProjects {
  private data: Stored = { lastFolder: null, recent: [] };
  private loaded: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  private load(): Promise<void> {
    this.loaded ??= readFile(this.file, 'utf8')
      .then((text) => {
        const raw = JSON.parse(text) as Partial<Stored>;
        this.data = {
          lastFolder: typeof raw.lastFolder === 'string' ? raw.lastFolder : null,
          recent: Array.isArray(raw.recent)
            ? raw.recent.filter((p): p is string => typeof p === 'string').slice(0, RECENT_LIMIT)
            : [],
        };
      })
      .catch(() => {}); // first run, or unreadable: start empty
    return this.loaded;
  }

  private save(): Promise<void> {
    const text = JSON.stringify(this.data, null, 2);
    const job = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      await writeAtomic(this.file, text);
    });
    this.queue = job.catch(() => {});
    return job;
  }

  async lastFolder(): Promise<string | null> {
    await this.load();
    return this.data.lastFolder;
  }

  /** A project was saved or opened at `path`. */
  async note(file: string): Promise<void> {
    const path = normalize(file);
    await this.load();
    this.data = { lastFolder: dirname(path), recent: pushRecent(this.data.recent, path) };
    await this.save();
  }

  async forget(file: string): Promise<void> {
    const path = normalize(file);
    await this.load();
    this.data = { ...this.data, recent: this.data.recent.filter((p) => !same(p, path)) };
    await this.save();
  }

  /** The recent projects, newest first, with whether each file is still there. */
  async list(): Promise<RecentProject[]> {
    await this.load();
    return Promise.all(
      this.data.recent.map(async (path) => ({
        path,
        name: projectName(path),
        folder: dirname(path),
        exists: await access(path).then(
          () => true,
          () => false,
        ),
      })),
    );
  }
}
