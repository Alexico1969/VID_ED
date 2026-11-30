import { access, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { BuiltinClip } from '@shared/ipc';
import { STINGERS } from '@shared/stinger';

/** File types listed as built-in clips. */
const CLIP_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.mkv',
  '.webm',
  '.mp3',
  '.wav',
  '.png',
  '.jpg',
]);

/**
 * The clips shipped with VideoEd (`resources/clips` in the installed app, `assets/clips` in a
 * checkout), sorted by name. A missing folder means none.
 */
export async function listBuiltinClips(dir: string): Promise<BuiltinClip[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => CLIP_EXTENSIONS.has(extname(n).toLowerCase()))
    .sort((a, b) => a.localeCompare(b))
    .map((n) => ({ name: n.slice(0, -extname(n).length), path: join(dir, n) }));
}

/** The stingers whose files are in `dir`: id → path. */
export async function listStingers(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const s of STINGERS) {
    const path = join(dir, s.file);
    try {
      await access(path);
      out[s.id] = path;
    } catch {
      // Not shipped in this build.
    }
  }
  return out;
}
