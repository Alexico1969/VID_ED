import { isBannerTemplate } from './banner';
import { isLogoBrand } from './brand';
import { isTextFxTemplate } from './textFx';
import { isBlockStyle } from './block';
import type { MediaKind } from './media';
import type { Timeline } from './timeline';
import { isHexColor } from './chromaKey';

export const PROJECT_FORMAT = 'videoed-project';
export const PROJECT_VERSION = 10;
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

  if (t['markers'] !== undefined) {
    if (!Array.isArray(t['markers'])) fail('timeline.markers', 'must be a list');
    t['markers'].forEach((m: unknown, i: number) => {
      const w = `timeline.markers[${i}]`;
      if (!isObj(m)) fail(w, 'must be an object');
      str(m['id'], `${w}.id`);
      int(m['t'], `${w}.t`);
      if (typeof m['label'] !== 'string') fail(`${w}.label`, 'must be text');
    });
  }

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
    const kind = c['kind'] as string;
    if (kind === 'title') {
      validateTitle(c['title'], `${w}.title`);
    } else {
      if (!KINDS.has(kind)) fail(`${w}.kind`, 'is not a media kind');
      if (!mediaIds.has(str(c['mediaId'], `${w}.mediaId`)))
        fail(`${w}.mediaId`, 'refers to missing media');
    }
    str(c['name'], `${w}.name`);
    int(c['start'], `${w}.start`);
    int(c['in'], `${w}.in`);
    int(c['duration'], `${w}.duration`, 1);
    if (c['sourceDuration'] !== null) int(c['sourceDuration'], `${w}.sourceDuration`, 1);
    validateEffects(c, w);
  });
  return t as unknown as Timeline;
}

function num(v: unknown, where: string, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) {
    fail(where, `must be a number from ${lo} to ${hi}`);
  }
  return v;
}

function validateTitle(t: unknown, w: string) {
  if (!isObj(t)) fail(w, 'is missing');
  if (typeof t['text'] !== 'string') fail(`${w}.text`, 'must be text');
  num(t['size'], `${w}.size`, 0.005, 1);
  if (typeof t['color'] !== 'string' || !/^#[0-9a-f]{6}$/i.test(t['color']))
    fail(`${w}.color`, 'must be #rrggbb');
  if (!['center', 'lower-third', 'top'].includes(t['position'] as string))
    fail(`${w}.position`, 'is not a position');
  if (typeof t['bold'] !== 'boolean') fail(`${w}.bold`, 'must be true or false');
  if (typeof t['background'] !== 'boolean') fail(`${w}.background`, 'must be true or false');
  if (
    t['template'] !== undefined &&
    !isBannerTemplate(t['template']) &&
    !isTextFxTemplate(t['template'])
  )
    fail(`${w}.template`, 'is not a title design');
  if (t['brand'] !== undefined && !isLogoBrand(t['brand'])) fail(`${w}.brand`, 'is not a brand');
  if (t['block'] !== undefined) {
    const b = t['block'];
    if (!isObj(b)) fail(`${w}.block`, 'must be an object');
    if (!isBlockStyle(b['style'])) fail(`${w}.block.style`, 'is not a block style');
    for (const k of ['x', 'y']) num(b[k], `${w}.block.${k}`, 0, 1);
    for (const k of ['w', 'h']) num(b[k], `${w}.block.${k}`, 0.001, 1);
  }
}

/** Effect fields added in format 2. All optional. */
function validateEffects(c: Json, w: string) {
  if (c['speed'] !== undefined) num(c['speed'], `${w}.speed`, 0.25, 4);
  if (c['gainDb'] !== undefined) num(c['gainDb'], `${w}.gainDb`, -60, 12);
  for (const k of ['fadeInUs', 'fadeOutUs', 'transitionInUs', 'logoInUs']) {
    if (c[k] !== undefined) int(c[k], `${w}.${k}`);
  }
  if (c['logoBrand'] !== undefined && !isLogoBrand(c['logoBrand']))
    fail(`${w}.logoBrand`, 'is not a logo');
  if (
    c['stinger'] !== undefined &&
    (typeof c['stinger'] !== 'string' || !/^[a-z0-9-]{1,40}$/.test(c['stinger']))
  )
    fail(`${w}.stinger`, 'is not a stinger id');
  if (c['color'] !== undefined) {
    const col = c['color'];
    if (!isObj(col)) fail(`${w}.color`, 'must be an object');
    for (const k of ['brightness', 'contrast', 'saturation']) num(col[k], `${w}.color.${k}`, 0, 2);
    if (col['sepia'] !== undefined) num(col['sepia'], `${w}.color.sepia`, 0, 1);
    if (col['hue'] !== undefined) num(col['hue'], `${w}.color.hue`, -180, 180);
  }
  if (c['chromaKey'] !== undefined) {
    const k = c['chromaKey'];
    if (!isObj(k)) fail(`${w}.chromaKey`, 'must be an object');
    if (!isHexColor(k['color'])) fail(`${w}.chromaKey.color`, 'must be #rrggbb');
    num(k['similarity'], `${w}.chromaKey.similarity`, 0, 1);
    num(k['blend'], `${w}.chromaKey.blend`, 0, 1);
    num(k['spill'], `${w}.chromaKey.spill`, 0, 1);
  }
  if (c['keyframes'] !== undefined) {
    if (!Array.isArray(c['keyframes'])) fail(`${w}.keyframes`, 'must be a list');
    c['keyframes'].forEach((k: unknown, j: number) => {
      if (!isObj(k)) fail(`${w}.keyframes[${j}]`, 'must be an object');
      int(k['t'], `${w}.keyframes[${j}].t`);
      num(k['db'], `${w}.keyframes[${j}].db`, -60, 12);
    });
  }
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
 * Upgrades older project versions, one step at a time. Index `n` turns version n+1 into n+2.
 */
const MIGRATIONS: Array<(p: Json) => Json> = [
  // 1 → 2: clip effects (speed, colour, volume, fades, transitions) and titles were added.
  // All new fields are optional, so v1 data is already valid v2. The bump exists so older
  // builds refuse v2 files instead of silently dropping the effects when re-saving.
  (p) => ({ ...p, version: 2 }),
  // 2 → 3: timeline markers. Optional, so again only the version changes.
  (p) => ({ ...p, version: 3 }),
  // 3 → 4: logo transitions (`logoInUs`) and stingers (`stinger`). Optional; only the version changes.
  (p) => ({ ...p, version: 4 }),
  // 4 → 5: chroma key (`chromaKey`). Optional; only the version changes.
  (p) => ({ ...p, version: 5 }),
  // 5 → 6: animated title designs (`title.template`). Optional; only the version changes.
  (p) => ({ ...p, version: 6 }),
  // 6 → 7: F0rced Entry branding (`logoBrand`, a second banner). Optional; only the version changes.
  (p) => ({ ...p, version: 7 }),
  // 7 → 8: animated text effects (more `title.template` values). Only the version changes.
  (p) => ({ ...p, version: 8 }),
  // 8 → 9: blocks (`title.block`). Only the version changes.
  (p) => ({ ...p, version: 9 }),
  // 9 → 10: Slyce Alliance branding (more `logoBrand` and banner values, `title.brand`). Only the
  // version changes.
  (p) => ({ ...p, version: 10 }),
];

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
