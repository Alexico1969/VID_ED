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
