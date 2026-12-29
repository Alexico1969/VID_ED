/**
 * Pure timeline edits. Every function returns a new Timeline and never mutates its input,
 * which is what makes snapshot undo/redo and live drag previews cheap.
 *
 * Editing rule: a track never holds overlapping clips. Placing a clip over others overwrites
 * them (trims, splits or removes what is underneath), like an NLE's default overwrite edit.
 */
import type { MediaKind, Rational } from '@shared/media';
import type {
  Clip,
  LogoBrand,
  Marker,
  Timeline,
  TitleStyle,
  Track,
  TrackKind,
  Us,
} from '@shared/timeline';
import { trackKindFor } from '@shared/timeline';
import { MAX_LOGO_US } from '@shared/logoTransition';
import { isBanner } from '@shared/banner';
import { textFxDef } from '@shared/textFx';
import { clampRect } from '@shared/block';
import { normalizeKey, type ChromaKey } from '@shared/chromaKey';
import {
  clamp,
  cropKeyframes,
  DEFAULT_TITLE,
  segments,
  isNeutralColor,
  MAX_DB,
  MAX_SPEED,
  MIN_DB,
  MIN_SPEED,
  speedOf,
} from '@shared/effects';

export type IdFactory = () => string;
export const randomId: IdFactory = () => crypto.randomUUID();

/** Default length of a still image dropped on the timeline. */
export const STILL_DURATION_US = 5_000_000;

// --- Frame grid ----------------------------------------------------------

export function frameDuration(fps: Rational): number {
  return (1e6 * fps.den) / fps.num;
}

/** Snaps a time to the nearest frame boundary of the sequence. */
export function quantize(us: number, fps: Rational): Us {
  const f = frameDuration(fps);
  return Math.round(Math.round(us / f) * f);
}

/** Largest whole number of frames that fits in `us` (never rounds past the source). */
export function floorToFrame(us: number, fps: Rational): Us {
  const f = frameDuration(fps);
  return Math.round(Math.floor(us / f + 1e-6) * f);
}

export const clipEnd = (c: Clip): Us => c.start + c.duration;
export const timelineEnd = (tl: Timeline): Us => Math.max(0, ...tl.clips.map(clipEnd));

export function clipsOnTrack(tl: Timeline, trackId: string): Clip[] {
  return tl.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
}

/** Tracks of one kind in display order. */
export function tracksOfKind(tl: Timeline, kind: TrackKind): Track[] {
  return tl.tracks.filter((t) => t.kind === kind);
}

/** The track media is appended to by default: V1 (bottom video track) or A1 (top audio track). */
export function primaryTrack(tl: Timeline, kind: TrackKind): Track | undefined {
  const tracks = tracksOfKind(tl, kind);
  return kind === 'video' ? tracks.at(-1) : tracks[0];
}

// --- Overwrite core --------------------------------------------------------

// --- Clip reshaping (speed-, keyframe- and fade-aware) -------------------------

/** Keeps fades inside the clip. */
function clampFades(c: Clip): Clip {
  const out = { ...c };
  if (out.fadeInUs !== undefined) out.fadeInUs = Math.min(out.fadeInUs, out.duration);
  if (out.fadeOutUs !== undefined) out.fadeOutUs = Math.min(out.fadeOutUs, out.duration);
  return out;
}

/** Removes `shift` from the clip's head (negative extends it), moving its source in point. */
export function trimHead(c: Clip, shift: Us): Clip {
  const duration = c.duration - shift;
  return clampFades({
    ...c,
    start: c.start + shift,
    in: c.sourceDuration === null ? 0 : Math.round(c.in + shift * speedOf(c)),
    duration,
    keyframes: cropKeyframes(c.keyframes, c, shift, duration),
  });
}

/** Sets the clip's length from its head. */
export function trimTail(c: Clip, duration: Us): Clip {
  return clampFades({ ...c, duration, keyframes: cropKeyframes(c.keyframes, c, 0, duration) });
}

/** Cuts a clip `cut` µs after its start. The fade-out moves to the right part; the left keeps the fade-in. */
export function splitClip(c: Clip, cut: Us, rightId: string): [Clip, Clip] {
  const left = trimTail(c, cut);
  delete left.fadeOutUs;
  const right = { ...trimHead(c, cut), id: rightId };
  delete right.fadeInUs;
  delete right.transitionInUs;
  delete right.logoInUs;
  delete right.logoBrand;
  delete right.stinger;
  return [left, right];
}

/** Removes [start, end) from every clip on `trackId` except `exclude`, splitting where needed. */
export function clearRange(
  clips: readonly Clip[],
  trackId: string,
  start: Us,
  end: Us,
  exclude: ReadonlySet<string>,
  newId: IdFactory,
): Clip[] {
  if (end <= start) return [...clips];
  const out: Clip[] = [];
  for (const c of clips) {
    const cEnd = clipEnd(c);
    if (c.trackId !== trackId || exclude.has(c.id) || cEnd <= start || c.start >= end) {
      out.push(c);
      continue;
    }
    if (c.start < start && cEnd > end) {
      // The range is inside the clip: keep both ends as separate clips.
      const [left] = splitClip(c, start - c.start, c.id);
      const [, right] = splitClip(c, end - c.start, newId());
      out.push(left, right);
    } else if (c.start < start) {
      out.push(trimTail(c, start - c.start));
    } else if (cEnd > end) {
      out.push(trimHead(c, end - c.start));
    }
  }
  return out;
}

/** Puts `placed` clips on the timeline (adding or replacing by id), overwriting what's under them. */
export function placeClips(tl: Timeline, placed: readonly Clip[], newId: IdFactory): Timeline {
  const ids = new Set(placed.map((c) => c.id));
  let clips = tl.clips.filter((c) => !ids.has(c.id));
  for (const p of placed) clips = clearRange(clips, p.trackId, p.start, clipEnd(p), ids, newId);
  return { ...tl, clips: [...clips, ...placed] };
}

// --- Edits -----------------------------------------------------------------

export interface MediaSource {
  mediaId: string;
  name: string;
  kind: MediaKind;
  /** Source length; null for stills. */
  durationUs: Us | null;
  /** Source frame rate, adopted by an empty timeline. */
  fps: Rational | null;
  /** Display size of video sources, adopted by an empty timeline. */
  size?: { width: number; height: number } | null;
}

export interface SourceRange {
  in?: Us;
  out?: Us;
}

/**
 * Builds a clip for `media` covering `range` (default: the whole source) at `start`.
 * An empty timeline first adopts a video's frame rate and frame size so the grid and
 * canvas match the footage.
 */
export function makeClip(
  tl: Timeline,
  media: MediaSource,
  trackId: string,
  start: Us,
  range: SourceRange = {},
  newId: IdFactory = randomId,
): { timeline: Timeline; clip: Clip } {
  const adopt = tl.clips.length === 0 && media.kind === 'video';
  const timeline: Timeline = adopt
    ? {
        ...tl,
        ...(media.fps ? { fps: media.fps } : {}),
        ...(media.size ? { width: media.size.width, height: media.size.height } : {}),
      }
    : tl;
  const { fps } = timeline;
  const frame = quantize(frameDuration(fps), fps) || 1;

  let inPoint = 0;
  let duration: Us;
  if (media.durationUs === null) {
    duration = STILL_DURATION_US;
  } else {
    const src = media.durationUs;
    inPoint = Math.min(floorToFrame(Math.max(0, range.in ?? 0), fps), Math.max(0, src - frame));
    const outPoint = Math.min(range.out ?? src, src);
    duration = Math.max(frame, floorToFrame(outPoint - inPoint, fps));
  }

  const clip: Clip = {
    id: newId(),
    trackId,
    mediaId: media.mediaId,
    name: media.name,
    kind: media.kind,
    start: Math.max(0, quantize(start, fps)),
    in: inPoint,
    duration: quantize(duration, fps) || frame,
    sourceDuration: media.durationUs,
  };
  return { timeline, clip };
}

/** Adds media to the timeline at `start` on `trackId` (overwriting). */
export function addMedia(
  tl: Timeline,
  media: MediaSource,
  trackId: string,
  start: Us,
  range?: SourceRange,
  newId: IdFactory = randomId,
): { timeline: Timeline; clipId: string } {
  const { timeline, clip } = makeClip(tl, media, trackId, start, range, newId);
  return { timeline: placeClips(timeline, [clip], newId), clipId: clip.id };
}

/** Adds media after the last clip on its primary track (V1 or A1). */
export function appendMedia(
  tl: Timeline,
  media: MediaSource,
  range?: SourceRange,
  newId: IdFactory = randomId,
): { timeline: Timeline; clipId: string } | null {
  const track = primaryTrack(tl, trackKindFor(media.kind));
  if (!track) return null;
  const start = Math.max(0, ...clipsOnTrack(tl, track.id).map(clipEnd));
  return addMedia(tl, media, track.id, start, range, newId);
}

/**
 * Moves clips by `delta` and `trackDelta` tracks of the same kind (positive = down).
 * Time is clamped so nothing goes before 0; a track move that would leave the
 * available tracks is ignored.
 */
export function moveClips(
  tl: Timeline,
  ids: readonly string[],
  delta: Us,
  trackDelta = 0,
  newId: IdFactory = randomId,
): Timeline {
  const set = new Set(ids);
  const moving = tl.clips.filter((c) => set.has(c.id));
  if (moving.length === 0) return tl;

  const minStart = Math.min(...moving.map((c) => c.start));
  const d = quantize(Math.max(delta, -minStart), tl.fps);

  const trackIndex = new Map<string, { kind: TrackKind; index: number }>();
  for (const kind of ['video', 'audio'] as const) {
    tracksOfKind(tl, kind).forEach((t, index) => trackIndex.set(t.id, { kind, index }));
  }
  const targetTrack = (c: Clip): string | null => {
    const pos = trackIndex.get(c.trackId);
    if (!pos) return null;
    return tracksOfKind(tl, pos.kind)[pos.index + trackDelta]?.id ?? null;
  };
  const shiftTracks = trackDelta !== 0 && moving.every((c) => targetTrack(c) !== null);

  if (d === 0 && !shiftTracks) return tl;
  const moved = moving.map((c) => ({
    ...c,
    start: c.start + d,
    trackId: shiftTracks ? targetTrack(c)! : c.trackId,
  }));
  return placeClips(tl, moved, newId);
}

export type Edge = 'start' | 'end';

/**
 * Trims one edge of a clip by `delta`. Stops at neighbouring clips, the source's
 * limits and a one-frame minimum length.
 */
export function trimClip(tl: Timeline, id: string, edge: Edge, delta: Us): Timeline {
  const c = tl.clips.find((x) => x.id === id);
  if (!c) return tl;
  const frame = quantize(frameDuration(tl.fps), tl.fps) || 1;
  const others = clipsOnTrack(tl, c.trackId).filter((x) => x.id !== id);
  const end = clipEnd(c);
  const still = c.sourceDuration === null;
  const speed = speedOf(c);

  let next: Clip;
  if (edge === 'start') {
    const prevEnd = Math.max(0, ...others.filter((x) => clipEnd(x) <= c.start).map(clipEnd));
    // At speed s, the source runs out s times faster.
    const earliest = still ? prevEnd : Math.max(prevEnd, Math.ceil(c.start - c.in / speed));
    const newStart = Math.min(end - frame, Math.max(earliest, quantize(c.start + delta, tl.fps)));
    next = trimHead(c, newStart - c.start);
  } else {
    const nextStart = Math.min(
      Number.POSITIVE_INFINITY,
      ...others.filter((x) => x.start >= end).map((x) => x.start),
    );
    const sourceLimit = still
      ? Number.POSITIVE_INFINITY
      : Math.floor(c.start + (c.sourceDuration! - c.in) / speed);
    const latest = Math.min(nextStart, sourceLimit);
    const newEnd = Math.max(c.start + frame, Math.min(latest, quantize(end + delta, tl.fps)));
    next = trimTail(c, newEnd - c.start);
  }
  if (next.start === c.start && next.duration === c.duration) return tl;
  return { ...tl, clips: tl.clips.map((x) => (x.id === id ? next : x)) };
}

/**
 * Splits clips under `at`. If any of `ids` are under the playhead only those are split,
 * otherwise every clip under it. Returns the ids of the new right-hand pieces.
 */
export function splitAt(
  tl: Timeline,
  at: Us,
  ids: readonly string[] = [],
  newId: IdFactory = randomId,
): { timeline: Timeline; created: string[] } {
  const under = tl.clips.filter((c) => c.start < at && clipEnd(c) > at);
  const selected = under.filter((c) => ids.includes(c.id));
  const targets = new Set((selected.length > 0 ? selected : under).map((c) => c.id));
  if (targets.size === 0) return { timeline: tl, created: [] };

  const created: string[] = [];
  const clips = tl.clips.flatMap((c): Clip[] => {
    if (!targets.has(c.id)) return [c];
    const [left, right] = splitClip(c, at - c.start, newId());
    created.push(right.id);
    return [left, right];
  });
  return { timeline: { ...tl, clips }, created };
}

// --- Effects --------------------------------------------------------------------

/** Properties the inspector edits directly. */
export type ClipPatch = {
  /** Whose logo the logo transition shows. */
  logoBrand?: LogoBrand | 'molloy';
  /** null removes the key. */
  chromaKey?: ChromaKey | null;
} & Partial<
  Pick<
    Clip,
    | 'color'
    | 'gainDb'
    | 'keyframes'
    | 'fadeInUs'
    | 'fadeOutUs'
    | 'transitionInUs'
    | 'logoInUs'
    | 'stinger'
    | 'title'
    | 'name'
  >
>;

/** Applies inspector edits to a clip, clamping each value to its valid range. */
export function updateClip(tl: Timeline, id: string, patch: ClipPatch): Timeline {
  const c = tl.clips.find((x) => x.id === id);
  if (!c) return tl;
  const { chromaKey, logoBrand, ...rest } = patch;
  const next: Clip = { ...c, ...rest };
  if (chromaKey === null) delete next.chromaKey;
  else if (chromaKey) next.chromaKey = normalizeKey(chromaKey);
  if (logoBrand === 'molloy') delete next.logoBrand;
  else if (logoBrand) next.logoBrand = logoBrand;
  if (patch.gainDb !== undefined) next.gainDb = clamp(patch.gainDb, MIN_DB, MAX_DB);
  if (patch.keyframes) {
    next.keyframes = patch.keyframes
      .map((k) => ({ t: clamp(Math.round(k.t), 0, c.duration), db: clamp(k.db, MIN_DB, MAX_DB) }))
      .sort((a, b) => a.t - b.t);
    if (next.keyframes.length === 0) delete next.keyframes;
  }
  if (patch.color) {
    next.color = {
      brightness: clamp(patch.color.brightness, 0, 2),
      contrast: clamp(patch.color.contrast, 0, 2),
      saturation: clamp(patch.color.saturation, 0, 2),
    };
    const sepia = clamp(patch.color.sepia ?? 0, 0, 1);
    const hue = clamp(patch.color.hue ?? 0, -180, 180);
    if (sepia) next.color.sepia = sepia;
    if (hue) next.color.hue = hue;
    if (isNeutralColor(next.color)) delete next.color;
  }
  for (const key of ['fadeInUs', 'fadeOutUs', 'transitionInUs', 'logoInUs'] as const) {
    if (patch[key] === undefined) continue;
    const v = Math.max(0, Math.round(patch[key]!));
    if (v === 0) delete next[key];
    else if (key === 'logoInUs') next[key] = Math.min(v, MAX_LOGO_US);
    else next[key] = key === 'transitionInUs' ? v : Math.min(v, c.duration);
  }
  if (patch.stinger !== undefined && !patch.stinger) delete next.stinger;
  // A cut has one transition: setting one (crossfade, logo or stinger) clears the others.
  const set = (['transitionInUs', 'logoInUs', 'stinger'] as const).find((k) => patch[k] && next[k]);
  if (set)
    for (const k of ['transitionInUs', 'logoInUs', 'stinger'] as const)
      if (k !== set) delete next[k];
  if (!next.logoInUs) delete next.logoBrand;
  return { ...tl, clips: tl.clips.map((x) => (x.id === id ? next : x)) };
}

/**
 * Changes a clip's speed, keeping its start and the source range it plays. The clip gets
 * longer or shorter; if it would run into the next clip, it stops there (playing less source).
 */
export function setSpeed(tl: Timeline, id: string, speed: number): Timeline {
  const c = tl.clips.find((x) => x.id === id);
  if (!c || c.sourceDuration === null) return tl;
  const s = Number(clamp(speed, MIN_SPEED, MAX_SPEED).toFixed(3));
  if (s === speedOf(c)) return tl;
  const span = c.duration * speedOf(c);
  const nextStart = Math.min(
    Number.POSITIVE_INFINITY,
    ...clipsOnTrack(tl, c.trackId)
      .filter((x) => x.id !== id && x.start >= clipEnd(c))
      .map((x) => x.start),
  );
  const frame = quantize(frameDuration(tl.fps), tl.fps) || 1;
  const wanted = Math.max(frame, floorToFrame(span / s, tl.fps));
  const duration = Math.min(wanted, nextStart - c.start);
  const ratio = duration / c.duration;
  const next = clampFades({
    ...c,
    speed: s,
    duration,
    keyframes: c.keyframes?.map((k) => ({ t: Math.round(k.t * ratio), db: k.db })),
  });
  if (s === 1) delete next.speed;
  return { ...tl, clips: tl.clips.map((x) => (x.id === id ? next : x)) };
}

export const TITLE_DURATION_US = 3_000_000;
/** Animated titles need longer: their intro and outro take 2 s or more. */
export const BANNER_DURATION_US = 6_000_000;

/** Default length of a new title with this style. */
export const titleDuration = (style: Partial<TitleStyle> | undefined) =>
  isBanner(style as TitleStyle | undefined) || textFxDef(style as TitleStyle | undefined)
    ? BANNER_DURATION_US
    : TITLE_DURATION_US;

/** Length of a new block with no footage under it. */
export const BLOCK_DURATION_US = 5_000_000;

/**
 * Where a new block starting at `start` goes: until the end of the footage under it (so it
 * can't stop early by accident), on the lowest free track above everything shown meanwhile.
 * `trackId` is null when that needs a new track on top.
 */
export function blockSlot(
  tl: Timeline,
  start: Us,
): { start: Us; duration: Us; trackId: string | null } {
  const at = Math.max(0, quantize(start, tl.fps));
  const under = segments(tl).filter(
    (s) => (s.clip.kind === 'video' || s.clip.kind === 'image') && s.start <= at && at < s.end,
  );
  const frame = frameDuration(tl.fps);
  const end =
    under.length > 0
      ? quantize(Math.ceil(Math.max(...under.map((s) => s.end)) / frame - 1e-6) * frame, tl.fps)
      : quantize(at + BLOCK_DURATION_US, tl.fps);
  const duration = Math.max(quantize(frame, tl.fps), end - at);
  const tracks = tracksOfKind(tl, 'video'); // top first
  const busy = tracks.findIndex((t) =>
    tl.clips.some((c) => c.trackId === t.id && c.start < at + duration && clipEnd(c) > at),
  );
  // With nothing there yet, leave the bottom track for footage.
  const track = busy < 0 ? tracks[Math.max(0, tracks.length - 2)] : tracks[busy - 1];
  return { start: at, duration, trackId: track?.id ?? null };
}

/** Adds a block in its slot, shifted a little if another one already sits in the same place. */
function addBlock(
  tl: Timeline,
  start: Us,
  newId: IdFactory,
  opts: { style?: Partial<TitleStyle>; name?: string },
): { timeline: Timeline; clipId: string } {
  const slot = blockSlot(tl, start);
  let next = tl;
  let trackId = slot.trackId;
  if (!trackId) {
    next = addTrack(tl, 'video', newId);
    trackId = tracksOfKind(next, 'video')[0]!.id;
  }
  const shown = tl.clips.filter(
    (c) => c.title?.block && c.start < slot.start + slot.duration && clipEnd(c) > slot.start,
  );
  let block = opts.style!.block!;
  const taken = () =>
    shown.some(
      ({ title }) =>
        Math.abs(title!.block!.x - block.x) < 0.01 && Math.abs(title!.block!.y - block.y) < 0.01,
    );
  for (let i = 0; i < 12 && taken(); i++)
    block = { ...block, ...clampRect({ ...block, x: block.x + 0.03, y: block.y + 0.04 }) };
  const clip: Clip = {
    id: newId(),
    trackId,
    mediaId: '',
    name: opts.name ?? 'Block',
    kind: 'title',
    start: slot.start,
    in: 0,
    duration: slot.duration,
    sourceDuration: null,
    title: { ...DEFAULT_TITLE, ...opts.style, block },
  };
  return { timeline: placeClips(next, [clip], newId), clipId: clip.id };
}

/** Adds a title on the top video track at `start` (overwriting what's there). */
export function addTitle(
  tl: Timeline,
  start: Us,
  newId: IdFactory = randomId,
  opts: { trackId?: string; style?: Partial<TitleStyle>; name?: string } = {},
): { timeline: Timeline; clipId: string } {
  if (opts.style?.block) return addBlock(tl, start, newId, opts);
  const videoTracks = tracksOfKind(tl, 'video');
  const track = videoTracks.find((t) => t.id === opts.trackId) ?? videoTracks[0];
  if (!track) return { timeline: tl, clipId: '' };
  const clip: Clip = {
    id: newId(),
    trackId: track.id,
    mediaId: '',
    name: opts.name ?? 'Title',
    kind: 'title',
    start: Math.max(0, quantize(start, tl.fps)),
    in: 0,
    duration: quantize(titleDuration(opts.style), tl.fps),
    sourceDuration: null,
    title: { ...DEFAULT_TITLE, ...opts.style },
  };
  return { timeline: placeClips(tl, [clip], newId), clipId: clip.id };
}

export function deleteClips(tl: Timeline, ids: readonly string[]): Timeline {
  const set = new Set(ids);
  const clips = tl.clips.filter((c) => !set.has(c.id));
  return clips.length === tl.clips.length ? tl : { ...tl, clips };
}

// --- Markers -----------------------------------------------------------------------

export const markersOf = (tl: Timeline): Marker[] =>
  [...(tl.markers ?? [])].sort((a, b) => a.t - b.t);

/** Adds a marker at `t` (on the frame grid); returns the timeline unchanged if one is there. */
export function addMarker(
  tl: Timeline,
  t: Us,
  newId: IdFactory = randomId,
): { timeline: Timeline; markerId: string | null } {
  const at = Math.max(0, quantize(t, tl.fps));
  if ((tl.markers ?? []).some((m) => m.t === at)) return { timeline: tl, markerId: null };
  const n = (tl.markers?.length ?? 0) + 1;
  const marker: Marker = { id: newId(), t: at, label: `Marker ${n}` };
  return { timeline: { ...tl, markers: [...(tl.markers ?? []), marker] }, markerId: marker.id };
}

export function updateMarker(
  tl: Timeline,
  id: string,
  patch: Partial<Omit<Marker, 'id'>>,
): Timeline {
  const markers = tl.markers ?? [];
  if (!markers.some((m) => m.id === id)) return tl;
  return {
    ...tl,
    markers: markers.map((m) =>
      m.id !== id
        ? m
        : {
            ...m,
            ...(patch.label !== undefined ? { label: patch.label.slice(0, 200) } : {}),
            ...(patch.t !== undefined ? { t: Math.max(0, quantize(patch.t, tl.fps)) } : {}),
          },
    ),
  };
}

export function removeMarker(tl: Timeline, id: string): Timeline {
  const markers = (tl.markers ?? []).filter((m) => m.id !== id);
  if (markers.length === (tl.markers ?? []).length) return tl;
  const next: Timeline = { ...tl, markers };
  if (markers.length === 0) delete next.markers;
  return next;
}

// --- Ripple and roll ----------------------------------------------------------------

/** Moves every clip on `trackId` that starts at or after `from` by `delta` (except `exceptId`). */
function shiftLater(
  clips: Clip[],
  trackId: string,
  from: Us,
  delta: Us,
  exceptId?: string,
): Clip[] {
  if (delta === 0) return clips;
  return clips.map((c) =>
    c.trackId === trackId && c.start >= from && c.id !== exceptId
      ? { ...c, start: c.start + delta }
      : c,
  );
}

/**
 * Deletes clips and closes the gaps they leave: later clips on the same track move left by
 * each deleted clip's length. Other tracks are left alone.
 */
export function rippleDelete(tl: Timeline, ids: readonly string[]): Timeline {
  const set = new Set(ids);
  // Latest first, so earlier deletions don't change where later ones are.
  const doomed = tl.clips.filter((c) => set.has(c.id)).sort((a, b) => b.start - a.start);
  if (doomed.length === 0) return tl;
  let clips = tl.clips.filter((c) => !set.has(c.id));
  for (const d of doomed) clips = shiftLater(clips, d.trackId, clipEnd(d), -d.duration);
  return { ...tl, clips };
}

/** Limits of how far a clip's edges can move within its source (timeline µs). */
function sourceBounds(c: Clip) {
  if (c.sourceDuration === null) return { earliestStart: -Infinity, latestEnd: Infinity };
  const s = speedOf(c);
  return {
    earliestStart: Math.ceil(c.start - c.in / s),
    latestEnd: Math.floor(c.start + (c.sourceDuration - c.in) / s),
  };
}

/**
 * Ripple trim: changes one edge and moves everything after the clip on its track by the same
 * amount, so no gap opens and nothing is overwritten. Trimming the head keeps the clip where it
 * is (its in point moves) and pulls the following clips along.
 */
export function rippleTrim(tl: Timeline, id: string, edge: Edge, delta: Us): Timeline {
  const c = tl.clips.find((x) => x.id === id);
  if (!c) return tl;
  const frame = quantize(frameDuration(tl.fps), tl.fps) || 1;
  const { earliestStart, latestEnd } = sourceBounds(c);
  const end = clipEnd(c);

  let next: Clip;
  let shift: Us;
  if (edge === 'end') {
    const newEnd = Math.max(c.start + frame, Math.min(latestEnd, quantize(end + delta, tl.fps)));
    next = trimTail(c, newEnd - c.start);
    shift = newEnd - end;
  } else {
    // Removing d from the head; the clip stays at c.start.
    const minD = Math.max(earliestStart - c.start, -Infinity);
    const d = Math.min(c.duration - frame, Math.max(minD, quantize(delta, tl.fps)));
    next = { ...trimHead(c, d), start: c.start };
    shift = -d;
  }
  if (next.duration === c.duration && next.in === c.in) return tl;
  const clips = shiftLater(
    tl.clips.map((x) => (x.id === id ? next : x)),
    c.trackId,
    end,
    shift,
    id,
  );
  return { ...tl, clips };
}

/** The clip on the same track that touches `c` at `edge` (ends where it starts, or vice versa). */
export function neighbourAt(tl: Timeline, c: Clip, edge: Edge): Clip | undefined {
  return tl.clips.find(
    (x) =>
      x.id !== c.id &&
      x.trackId === c.trackId &&
      (edge === 'start' ? clipEnd(x) === c.start : x.start === clipEnd(c)),
  );
}

/**
 * Roll edit: moves the cut between two adjacent clips. The left clip's end and the right
 * clip's start move together, so the timeline length doesn't change. Limited by both clips'
 * media and a one-frame minimum on each side.
 */
export function rollEdit(tl: Timeline, leftId: string, rightId: string, delta: Us): Timeline {
  const left = tl.clips.find((x) => x.id === leftId);
  const right = tl.clips.find((x) => x.id === rightId);
  if (!left || !right || clipEnd(left) !== right.start || left.trackId !== right.trackId) return tl;
  const frame = quantize(frameDuration(tl.fps), tl.fps) || 1;
  const cut = right.start;
  const lo = Math.max(left.start + frame, sourceBounds(right).earliestStart);
  const hi = Math.min(clipEnd(right) - frame, sourceBounds(left).latestEnd);
  const newCut = Math.min(hi, Math.max(lo, quantize(cut + delta, tl.fps)));
  if (newCut === cut) return tl;
  const l = trimTail(left, newCut - left.start);
  const r = trimHead(right, newCut - right.start);
  return {
    ...tl,
    clips: tl.clips.map((x) => (x.id === leftId ? l : x.id === rightId ? r : x)),
  };
}

/** Adds a track: video tracks go on top (V3 above V2), audio tracks at the bottom. */
export function addTrack(tl: Timeline, kind: TrackKind, newId: IdFactory = randomId): Timeline {
  const n = tracksOfKind(tl, kind).length + 1;
  const track: Track = { id: newId(), kind, name: `${kind === 'video' ? 'V' : 'A'}${n}` };
  return { ...tl, tracks: kind === 'video' ? [track, ...tl.tracks] : [...tl.tracks, track] };
}

// --- Snapping ---------------------------------------------------------------

/** Edges things can snap to: 0, the playhead, markers and every clip edge not in `exclude`. */
export function snapPoints(tl: Timeline, playhead: Us, exclude: ReadonlySet<string>): Us[] {
  const pts = new Set<Us>([0, playhead]);
  for (const c of tl.clips) {
    if (exclude.has(c.id)) continue;
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
  for (const m of tl.markers ?? []) pts.add(m.t);
  return [...pts];
}

/**
 * Finds the smallest shift (within `threshold`) that lines any of `edges` up with a
 * snap point. Returns the shift and the point snapped to, or null.
 */
export function findSnap(
  edges: readonly Us[],
  points: readonly Us[],
  threshold: number,
): { shift: number; at: Us } | null {
  let best: { shift: number; at: Us } | null = null;
  for (const e of edges) {
    for (const p of points) {
      const shift = p - e;
      if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift))) {
        best = { shift, at: p };
      }
    }
  }
  return best;
}
