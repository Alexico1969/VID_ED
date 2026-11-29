import { readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { BuiltinClip } from '@shared/ipc';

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
