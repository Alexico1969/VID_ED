import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type ProjectFile,
  type SavedMedia,
} from '@shared/project';
import { emptyTimeline } from '@shared/timeline';
import {
  Autosave,
  candidatePaths,
  findSiblings,
  readProject,
  withRelativePaths,
  writeProject,
} from './project';

const win = process.platform === 'win32';

function project(media: SavedMedia[]): ProjectFile {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: '',
    timeline: emptyTimeline(),
    media,
    ui: { playheadUs: 0 },
  };
}
const saved = (id: string, path: string): SavedMedia => ({
  id,
  path,
  name: path.split(/[\\/]/).pop()!,
  kind: 'video',
  durationUs: 1,
  sizeBytes: 1,
});

describe('relative paths', () => {
  it('stores media paths relative to the project, with forward slashes', () => {
    const root = win ? 'C:\\Work' : '/work';
    const sep = win ? '\\' : '/';
    const p = withRelativePaths(
      project([saved('a', `${root}${sep}footage${sep}a.mp4`), saved('b', `${root}${sep}b.mp4`)]),
      `${root}${sep}edits${sep}cut.vedproj`,
    );
    expect(p.media.map((m) => m.relativePath)).toEqual(['../footage/a.mp4', '../b.mp4']);
  });

  it.runIf(win)('leaves media on another drive absolute-only', () => {
    const p = withRelativePaths(project([saved('a', 'D:\\a.mp4')]), 'C:\\edits\\cut.vedproj');
    expect(p.media[0]!.relativePath).toBeUndefined();
  });

  it('tries the saved path, then the project-relative one', () => {
    const m = { ...saved('a', '/old/footage/a.mp4'), relativePath: 'footage/a.mp4' };
    const c = candidatePaths(m, join('/new', 'cut.vedproj'));
    expect(c[0]).toBe('/old/footage/a.mp4');
    expect(c[1]).toBe(resolve('/new', 'footage', 'a.mp4'));
    expect(candidatePaths(m, null)).toEqual(['/old/footage/a.mp4']);
  });
});

describe('project files on disk', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'videoed-proj-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('saves atomically and reloads, finding media moved along with the project folder', async () => {
    const before = join(dir, 'job');
    await mkdir(join(before, 'footage'), { recursive: true });
    const media = join(before, 'footage', 'a.mp4');
    await writeFile(media, 'x');
    const projPath = join(before, 'cut.vedproj');
    await writeProject(
      projPath,
      project([saved('m1', media), saved('gone', join(dir, 'nowhere.mp4'))]),
    );

    expect((await readdir(before)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(JSON.parse(await readFile(projPath, 'utf8')).media[0].relativePath).toBe(
      'footage/a.mp4',
    );

    // Move the whole folder: the absolute path breaks, the relative one still works.
    const after = join(dir, 'job-moved');
    await rename(before, after);
    const loaded = await readProject(join(after, 'cut.vedproj'));
    expect(loaded.resolved).toEqual([
      { id: 'm1', path: join(after, 'footage', 'a.mp4') },
      { id: 'gone', path: null },
    ]);
  });

  it('reports unreadable and invalid files clearly', async () => {
    await expect(readProject(join(dir, 'missing.vedproj'))).rejects.toThrow(/Could not read/);
    const bad = join(dir, 'bad.vedproj');
    await writeFile(bad, '{"format":"nope"}');
    await expect(readProject(bad)).rejects.toThrow(/not a VideoEd project/);
  });

  it('finds same-named files in a folder for relinking', async () => {
    const folder = join(dir, 'relink');
    await mkdir(folder);
    await writeFile(join(folder, 'B.MOV'), 'x');
    await writeFile(join(folder, 'c.wav'), 'x');
    const found = await findSiblings(folder, ['B.MOV', 'c.wav', 'd.mp4']);
    expect(found).toEqual({ 'B.MOV': join(folder, 'B.MOV'), 'c.wav': join(folder, 'c.wav') });
    if (win)
      expect(await findSiblings(folder, ['b.mov'])).toEqual({ 'b.mov': join(folder, 'B.MOV') });
    expect(await findSiblings(join(dir, 'no-such-dir'), ['x'])).toEqual({});
  });
});

describe('Autosave', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'videoed-autosave-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('writes, reads back and clears one slot', async () => {
    const a = new Autosave(join(dir, 'slot'));
    expect(await a.read()).toBeNull();
    const p = project([saved('m1', '/x.mp4')]);
    await Promise.all([a.write(p, null), a.write(p, 'C:\\cut.vedproj')]); // serialised, last wins
    const r = await a.read();
    expect(r?.projectPath).toBe('C:\\cut.vedproj');
    expect(r?.project.media[0]!.id).toBe('m1');
    expect(r?.savedAt).toMatch(/^\d{4}-/);
    await a.clear();
    expect(await a.read()).toBeNull();
  });

  it('drops a corrupt autosave instead of offering it', async () => {
    const slot = join(dir, 'corrupt');
    await mkdir(slot, { recursive: true });
    await writeFile(join(slot, 'autosave.json'), '{"project": {"format": "nope"}}');
    const a = new Autosave(slot);
    expect(await a.read()).toBeNull();
    expect(await readdir(slot)).toEqual([]);
  });
});
