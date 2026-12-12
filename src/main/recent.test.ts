import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pushRecent, RecentProjects, RECENT_LIMIT } from './recent';

describe('pushRecent', () => {
  it('puts the newest first, without duplicates, up to the limit', () => {
    let list: string[] = [];
    for (const p of ['a', 'b', 'c', 'd', 'e', 'f']) list = pushRecent(list, `C:\\p\\${p}.vedproj`);
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]).toBe('C:\\p\\f.vedproj');
    expect(list).not.toContain('C:\\p\\a.vedproj');
    list = pushRecent(list, 'C:\\p\\d.vedproj');
    expect(list[0]).toBe('C:\\p\\d.vedproj');
    expect(list.filter((p) => p.endsWith('d.vedproj'))).toHaveLength(1);
  });
});

describe('RecentProjects', () => {
  let dir = '';
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('remembers the last folder and the recent projects across restarts', async () => {
    dir = await mkdtemp(join(tmpdir(), 'videoed-recent-'));
    const file = join(dir, 'recent.json');
    const one = join(dir, 'one.vedproj');
    const two = join(dir, 'sub', 'two.vedproj');
    await writeFile(one, '{}');

    const r = new RecentProjects(file);
    expect(await r.lastFolder()).toBeNull();
    expect(await r.list()).toEqual([]);
    await r.note(one);
    await r.note(two);

    // A fresh instance (the next launch) reads the same.
    const again = new RecentProjects(file);
    expect(await again.lastFolder()).toBe(join(dir, 'sub'));
    expect(await again.list()).toEqual([
      { path: two, name: 'two', folder: join(dir, 'sub'), exists: false },
      { path: one, name: 'one', folder: dir, exists: true },
    ]);
    await again.forget(two);
    expect((await new RecentProjects(file).list()).map((p) => p.name)).toEqual(['one']);
  });

  it('starts empty when the file is unreadable', async () => {
    const file = join(dir, 'bad.json');
    await writeFile(file, 'not json');
    const r = new RecentProjects(file);
    expect(await r.list()).toEqual([]);
    await r.note(join(dir, 'x.vedproj'));
    expect(JSON.parse(await readFile(file, 'utf8')).recent).toHaveLength(1);
  });
});
