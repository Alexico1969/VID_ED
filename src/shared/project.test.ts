import { DEFAULT_TITLE } from './effects';
import { isTextFxTemplate } from './textFx';
import { describe, expect, it } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  parseProject,
  projectName,
  serializeProject,
  type ProjectFile,
} from './project';
import { emptyTimeline } from './timeline';

function sample(): ProjectFile {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: '2026-11-26T12:00:00.000Z',
    timeline: {
      ...emptyTimeline(),
      clips: [
        {
          id: 'c1',
          trackId: 'v1',
          mediaId: 'm1',
          name: 'a.mp4',
          kind: 'video',
          start: 0,
          in: 400_000,
          duration: 2_000_000,
          sourceDuration: 10_000_000,
        },
        {
          id: 'c2',
          trackId: 'v2',
          mediaId: 'm2',
          name: 'p.png',
          kind: 'image',
          start: 1_000_000,
          in: 0,
          duration: 5_000_000,
          sourceDuration: null,
        },
      ],
    },
    media: [
      {
        id: 'm1',
        path: 'C:\\m\\a.mp4',
        name: 'a.mp4',
        kind: 'video',
        durationUs: 10_000_000,
        sizeBytes: 5,
        markIn: 1,
      },
      {
        id: 'm2',
        path: 'C:\\m\\p.png',
        name: 'p.png',
        kind: 'image',
        durationUs: null,
        sizeBytes: 3,
      },
    ],
    ui: { playheadUs: 1_500_000 },
  };
}

// Tests poke at arbitrary JSON paths, so this helper is deliberately untyped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mutate = (f: (p: Record<string, any>) => void) => {
  const p = JSON.parse(serializeProject(sample()));
  f(p);
  return JSON.stringify(p);
};

describe('parseProject', () => {
  it('round-trips a valid project', () => {
    const p = sample();
    expect(parseProject(serializeProject(p))).toEqual(p);
  });

  it('defaults a missing or bad playhead to 0', () => {
    expect(parseProject(mutate((p) => delete p.ui)).ui.playheadUs).toBe(0);
    expect(parseProject(mutate((p) => (p.ui.playheadUs = -5))).ui.playheadUs).toBe(0);
  });

  it('rejects things that are not projects', () => {
    expect(() => parseProject('not json')).toThrow(/not valid JSON/);
    expect(() => parseProject('{"format":"something-else"}')).toThrow(/not a VideoEd project/);
    expect(() => parseProject('[]')).toThrow(/not a VideoEd project/);
  });

  it('refuses projects from a newer version', () => {
    expect(() => parseProject(mutate((p) => (p.version = PROJECT_VERSION + 1)))).toThrow(
      /newer version/,
    );
  });

  it('points at the first broken field', () => {
    expect(() => parseProject(mutate((p) => (p.timeline.clips[1].mediaId = 'zzz')))).toThrow(
      'timeline.clips[1].mediaId refers to missing media',
    );
    expect(() => parseProject(mutate((p) => (p.timeline.clips[0].trackId = 'v9')))).toThrow(
      'timeline.clips[0].trackId refers to a missing track',
    );
    expect(() => parseProject(mutate((p) => (p.timeline.clips[0].start = -1)))).toThrow(
      'timeline.clips[0].start must be a non-negative whole number',
    );
    expect(() => parseProject(mutate((p) => (p.timeline.clips[0].duration = 0)))).toThrow(
      'timeline.clips[0].duration must be a whole number ≥ 1',
    );
    expect(() => parseProject(mutate((p) => (p.timeline.clips[1].id = 'c1')))).toThrow(
      /used twice/,
    );
    expect(() => parseProject(mutate((p) => (p.media[1].id = 'm1')))).toThrow(/same id twice/);
    expect(() => parseProject(mutate((p) => (p.timeline.fps.den = 0)))).toThrow('timeline.fps.den');
    expect(() => parseProject(mutate((p) => (p.media[0].kind = 'pdf')))).toThrow('media[0].kind');
  });
});

describe('projectName', () => {
  it('strips folders and the extension', () => {
    expect(projectName('C:\\Users\\me\\My edit.vedproj')).toBe('My edit');
    expect(projectName('/a/b/Cut.VEDPROJ')).toBe('Cut');
    expect(projectName(null)).toBe('Untitled');
  });
});

describe('format 2', () => {
  it('upgrades version-1 projects', () => {
    const v1 = mutate((p) => (p.version = 1));
    expect(parseProject(v1).version).toBe(PROJECT_VERSION);
  });

  it('accepts effects and titles, and checks their ranges', () => {
    const ok = mutate((p) => {
      Object.assign(p.timeline.clips[0], {
        speed: 2,
        gainDb: -6,
        fadeInUs: 500000,
        transitionInUs: 1000000,
        color: { brightness: 1.2, contrast: 0.9, saturation: 0 },
        keyframes: [
          { t: 0, db: 0 },
          { t: 100, db: -12 },
        ],
      });
      p.timeline.clips.push({
        id: 't',
        trackId: 'v2',
        mediaId: '',
        name: 'Title',
        kind: 'title',
        start: 0,
        in: 0,
        duration: 1000000,
        sourceDuration: null,
        title: {
          text: 'Hi',
          size: 0.08,
          color: '#ffffff',
          position: 'center',
          bold: true,
          background: false,
        },
      });
    });
    const p = parseProject(ok);
    expect(p.timeline.clips[0]!.speed).toBe(2);
    expect(p.timeline.clips[2]!.title?.text).toBe('Hi');

    expect(() => parseProject(mutate((p) => (p.timeline.clips[0].speed = 10)))).toThrow(
      'speed must be a number from 0.25 to 4',
    );
    expect(() =>
      parseProject(
        mutate((p) => (p.timeline.clips[0].color = { brightness: 3, contrast: 1, saturation: 1 })),
      ),
    ).toThrow('color.brightness');
    expect(() =>
      parseProject(mutate((p) => (p.timeline.clips[0].keyframes = [{ t: -5, db: 0 }]))),
    ).toThrow('keyframes[0].t');
    expect(() =>
      parseProject(
        mutate((p) =>
          p.timeline.clips.push({ ...p.timeline.clips[1], id: 'x', kind: 'title', mediaId: '' }),
        ),
      ),
    ).toThrow('title is missing');
  });
});

describe('format 5', () => {
  it('upgrades version-4 projects and keeps chroma keys', () => {
    expect(parseProject(mutate((p) => (p.version = 4))).version).toBe(PROJECT_VERSION);
    const key = { color: '#00b140', similarity: 0.3, blend: 0.1, spill: 0.5 };
    const p = parseProject(mutate((p) => (p.timeline.clips[1].chromaKey = key)));
    expect(p.timeline.clips[1]!.chromaKey).toEqual(key);
  });

  it('checks chroma key fields', () => {
    const bad = (k: unknown) => () =>
      parseProject(mutate((p) => (p.timeline.clips[1].chromaKey = k)));
    expect(bad('green')).toThrow('chromaKey must be an object');
    expect(bad({ color: 'green', similarity: 0.3, blend: 0, spill: 0 })).toThrow('chromaKey.color');
    expect(bad({ color: '#00ff00', similarity: 3, blend: 0, spill: 0 })).toThrow(
      'chromaKey.similarity',
    );
  });
});

describe('format 6', () => {
  it('keeps banner titles and refuses unknown designs', () => {
    const title = {
      id: 't',
      trackId: 'v2',
      mediaId: '',
      name: 'Banner',
      kind: 'title',
      start: 0,
      in: 0,
      duration: 1000000,
      sourceDuration: null,
      title: {
        text: 'Hi',
        size: 0.05,
        color: '#1b3150',
        position: 'lower-third',
        bold: true,
        background: false,
        template: 'molloy-banner',
      },
    };
    expect(parseProject(mutate((p) => (p.version = 5))).version).toBe(PROJECT_VERSION);
    const p = parseProject(mutate((p) => p.timeline.clips.push(title)));
    expect(p.timeline.clips[2]!.title?.template).toBe('molloy-banner');
    expect(() =>
      parseProject(
        mutate((p) =>
          p.timeline.clips.push({ ...title, title: { ...title.title, template: 'x' } }),
        ),
      ),
    ).toThrow('title.template');
  });

  it('format 10: keeps Slyce Alliance branding and rejects unknown brands', () => {
    expect(parseProject(mutate((p) => (p.version = 9))).version).toBe(PROJECT_VERSION);
    const withTitle = (extra: object) =>
      mutate((p) => {
        Object.assign(p.timeline.clips[0]!, {
          kind: 'title',
          logoInUs: 1000000,
          logoBrand: 'slyce-alliance',
          title: { ...DEFAULT_TITLE, ...extra },
        });
      });
    const c = parseProject(withTitle({ template: 'fx-warp', brand: 'slyce-alliance' })).timeline
      .clips[0]!;
    expect(c).toMatchObject({ logoBrand: 'slyce-alliance', title: { brand: 'slyce-alliance' } });
    const banner = parseProject(withTitle({ template: 'slyce-alliance-banner' }));
    expect(banner.timeline.clips[0]!.title!.template).toBe('slyce-alliance-banner');
    for (const brand of ['acme', 'toString', 3])
      expect(() => parseProject(withTitle({ brand }))).toThrow('title.brand');
  });

  it('format 9: checks blocks', () => {
    const withBlock = (block: unknown) =>
      mutate((p) => {
        const c = p.timeline.clips[0];
        c.kind = 'title';
        c.title = { ...DEFAULT_TITLE, block };
      });
    const block = { style: 'steel', x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    expect(parseProject(withBlock(block)).timeline.clips[0]!.title!.block).toEqual(block);
    expect(() => parseProject(withBlock({ ...block, style: 'glass' }))).toThrow(/block style/);
    expect(() => parseProject(withBlock({ ...block, w: 2 }))).toThrow(/block\.w/);
  });

  it('format 8: keeps text effects', () => {
    expect(parseProject(mutate((p) => (p.version = 7))).version).toBe(PROJECT_VERSION);
    expect(isTextFxTemplate('fx-terminal') && isTextFxTemplate('fx-warp')).toBe(true);
    expect(isTextFxTemplate('toString')).toBe(false);
  });

  it('format 7: keeps F0rced Entry branding and rejects unknown logos', () => {
    expect(parseProject(mutate((p) => (p.version = 6))).version).toBe(PROJECT_VERSION);
    const p = parseProject(
      mutate((p) => {
        Object.assign(p.timeline.clips[0]!, { logoInUs: 1000000, logoBrand: 'forced-entry' });
      }),
    );
    expect(p.timeline.clips[0]!.logoBrand).toBe('forced-entry');
    expect(() =>
      parseProject(mutate((p) => Object.assign(p.timeline.clips[0]!, { logoBrand: 'acme' }))),
    ).toThrow('logoBrand');
  });
});
