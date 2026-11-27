import type { MediaKind } from './media';
import type { Timeline } from './timeline';

export const PROJECT_FORMAT = 'videoed-project';
export const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = 'vedproj';

/** What a project remembers about each media file, enough to find and check it again. */
export interface SavedMedia {
  /** Media id when saved; clips refer to it. Recomputed (and remapped) on load. */
  id: string;
  /** Absolute path when saved. */
  path: string;
  /** Path relative to the project file, so moving a whole project folder keeps working. */
  relativePath?: string;
  name: string;
  kind: MediaKind;
  durationUs: number | null;
  sizeBytes: number;
  markIn?: number;
  markOut?: number;
}

export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  savedAt: string;
  timeline: Timeline;
  media: SavedMedia[];
  ui: { playheadUs: number };
}

/** A recovered autosave, plus which project file (if any) it belonged to. */
export interface RecoveryInfo {
  project: ProjectFile;
  projectPath: string | null;
  savedAt: string;
}

export class ProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectError';
  }
}

// --- Validation ---------------------------------------------------------------

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function fail(where: string, what: string): never {
  throw new ProjectError(`Invalid project file: ${where} ${what}`);
}

function int(v: unknown, where: string, min = 0): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min) {
    fail(
      where,
      min > 0 ? `must be a whole number ≥ ${min}` : 'must be a non-negative whole number',
    );
  }
  return v;
}

function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.length === 0) fail(where, 'must be a non-empty string');
  return v;
}

const KINDS = new Set(['video', 'audio', 'image']);

function validateTimeline(t: unknown, mediaIds: ReadonlySet<string>): Timeline {
  if (!isObj(t)) fail('timeline', 'is missing');
  const fps = t['fps'];
  if (!isObj(fps)) fail('timeline.fps', 'is missing');
  int(fps['num'], 'timeline.fps.num', 1);
  int(fps['den'], 'timeline.fps.den', 1);
  int(t['width'], 'timeline.width', 2);
  int(t['height'], 'timeline.height', 2);

  if (!Array.isArray(t['tracks'])) fail('timeline.tracks', 'must be a list');
  const trackIds = new Set<string>();
  t['tracks'].forEach((tr: unknown, i: number) => {
    const w = `timeline.tracks[${i}]`;
    if (!isObj(tr)) fail(w, 'must be an object');
    trackIds.add(str(tr['id'], `${w}.id`));
    if (tr['kind'] !== 'video' && tr['kind'] !== 'audio')
      fail(`${w}.kind`, 'must be "video" or "audio"');
    str(tr['name'], `${w}.name`);
  });

  if (!Array.isArray(t['clips'])) fail('timeline.clips', 'must be a list');
  const clipIds = new Set<string>();
  t['clips'].forEach((c: unknown, i: number) => {
    const w = `timeline.clips[${i}]`;
    if (!isObj(c)) fail(w, 'must be an object');
    const id = str(c['id'], `${w}.id`);
    if (clipIds.has(id)) fail(`${w}.id`, `"${id}" is used twice`);
    clipIds.add(id);
    if (!trackIds.has(str(c['trackId'], `${w}.trackId`)))
      fail(`${w}.trackId`, 'refers to a missing track');
    if (!mediaIds.has(str(c['mediaId'], `${w}.mediaId`)))
      fail(`${w}.mediaId`, 'refers to missing media');
    str(c['name'], `${w}.name`);
    if (!KINDS.has(c['kind'] as string)) fail(`${w}.kind`, 'is not a media kind');
    int(c['start'], `${w}.start`);
    int(c['in'], `${w}.in`);
    int(c['duration'], `${w}.duration`, 1);
    if (c['sourceDuration'] !== null) int(c['sourceDuration'], `${w}.sourceDuration`, 1);
  });
  return t as unknown as Timeline;
}

function validateMedia(list: unknown): SavedMedia[] {
  if (!Array.isArray(list)) fail('media', 'must be a list');
  return list.map((m: unknown, i: number) => {
    const w = `media[${i}]`;
    if (!isObj(m)) fail(w, 'must be an object');
    str(m['id'], `${w}.id`);
    str(m['path'], `${w}.path`);
    str(m['name'], `${w}.name`);
    if (!KINDS.has(m['kind'] as string)) fail(`${w}.kind`, 'is not a media kind');
    if (m['durationUs'] !== null) int(m['durationUs'], `${w}.durationUs`);
    int(m['sizeBytes'], `${w}.sizeBytes`);
    if (m['relativePath'] !== undefined) str(m['relativePath'], `${w}.relativePath`);
    if (m['markIn'] !== undefined) int(m['markIn'], `${w}.markIn`);
    if (m['markOut'] !== undefined) int(m['markOut'], `${w}.markOut`);
    return m as unknown as SavedMedia;
  });
}

/**
 * Upgrades older project versions in place, one step at a time. Index `n` turns version n+1
 * into n+2. Empty while version 1 is the only one; add a step when the format changes.
 */
const MIGRATIONS: Array<(p: Json) => Json> = [];

/** Parses, migrates and validates project JSON. Throws ProjectError with a readable message. */
export function parseProject(text: string): ProjectFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectError('This is not a VideoEd project (the file is not valid JSON).');
  }
  if (!isObj(raw) || raw['format'] !== PROJECT_FORMAT) {
    throw new ProjectError('This is not a VideoEd project file.');
  }
  let version = int(raw['version'], 'version', 1);
  if (version > PROJECT_VERSION) {
    throw new ProjectError(
      `This project was saved by a newer version of VideoEd (format ${version}; this version reads up to ${PROJECT_VERSION}).`,
    );
  }
  let p: Json = raw;
  while (version < PROJECT_VERSION) {
    p = MIGRATIONS[version - 1]!(p);
    version++;
  }

  const media = validateMedia(p['media']);
  const ids = new Set(media.map((m) => m.id));
  if (ids.size !== media.length) fail('media', 'lists the same id twice');
  const timeline = validateTimeline(p['timeline'], ids);
  const ui = isObj(p['ui']) ? p['ui'] : {};
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: typeof p['savedAt'] === 'string' ? p['savedAt'] : '',
    timeline,
    media,
    ui: {
      playheadUs:
        typeof ui['playheadUs'] === 'number' && ui['playheadUs'] >= 0 ? ui['playheadUs'] : 0,
    },
  };
}

export function serializeProject(p: ProjectFile): string {
  return JSON.stringify(p, null, 2) + '\n';
}

/** Display name of a project path ("My edit" for ".../My edit.vedproj"), or "Untitled". */
export function projectName(path: string | null): string {
  if (!path) return 'Untitled';
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(new RegExp(`\\.${PROJECT_EXTENSION}$`, 'i'), '');
}
