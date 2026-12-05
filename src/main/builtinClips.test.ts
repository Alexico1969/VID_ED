import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { listBuiltinClips } from './builtinClips';

describe('listBuiltinClips', () => {
  let dir = '';
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('lists media files by name and ignores everything else', async () => {
    dir = await mkdtemp(join(tmpdir(), 'videoed-clips-'));
    for (const f of ['b Intro.mp4', 'a Logo.PNG', 'readme.txt', 'desktop.ini']) {
      await writeFile(join(dir, f), '');
    }
    expect(await listBuiltinClips(dir)).toEqual([
      { name: 'a Logo', path: join(dir, 'a Logo.PNG') },
      { name: 'b Intro', path: join(dir, 'b Intro.mp4') },
    ]);
  });

  it('returns nothing when the folder is missing', async () => {
    expect(await listBuiltinClips(join(tmpdir(), 'videoed-no-such-dir'))).toEqual([]);
  });

  it('finds the clips shipped in this checkout', async () => {
    const names = (await listBuiltinClips(join(process.cwd(), 'assets', 'clips'))).map(
      (c) => c.name,
    );
    expect(names).toEqual([
      'Molloy CS Mini Intro',
      'Molloy Cybersecurity Intro',
      'Molloy Intro (Claude Made)',
    ]);
  });
});
