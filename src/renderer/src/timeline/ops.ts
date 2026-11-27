/**
 * Pure timeline edits. Every function returns a new Timeline and never mutates its input,
 * which is what makes snapshot undo/redo and live drag previews cheap.
 *
 * Editing rule: a track never holds overlapping clips. Placing a clip over others overwrites
 * them (trims, splits or removes what is underneath), like an NLE's default overwrite edit.
 */
import type { MediaKind, Rational } from '@shared/media';
import type { Clip, Timeline, Track, TrackKind, Us } from '@shared/timeline';
import { trackKindFor } from '@shared/timeline';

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
    if (c.start < start) out.push({ ...c, duration: start - c.start });
    if (cEnd > end) {
      const cut = end - c.start;
      out.push({
        ...c,
        id: c.start < start ? newId() : c.id,
        start: end,
        in: c.in + cut,
        duration: cEnd - end,
      });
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

  let next: Clip;
  if (edge === 'start') {
    const prevEnd = Math.max(0, ...others.filter((x) => clipEnd(x) <= c.start).map(clipEnd));
    const earliest = still ? prevEnd : Math.max(prevEnd, c.start - c.in);
    const newStart = Math.min(end - frame, Math.max(earliest, quantize(c.start + delta, tl.fps)));
    const shift = newStart - c.start;
    next = { ...c, start: newStart, in: still ? 0 : c.in + shift, duration: c.duration - shift };
  } else {
    const nextStart = Math.min(
      Number.POSITIVE_INFINITY,
      ...others.filter((x) => x.start >= end).map((x) => x.start),
    );
    const sourceLimit = still ? Number.POSITIVE_INFINITY : c.start + (c.sourceDuration! - c.in);
    const latest = Math.min(nextStart, sourceLimit);
    const newEnd = Math.max(c.start + frame, Math.min(latest, quantize(end + delta, tl.fps)));
    next = { ...c, duration: newEnd - c.start };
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
    const cut = at - c.start;
    const right: Clip = {
      ...c,
      id: newId(),
      start: at,
      in: c.sourceDuration === null ? 0 : c.in + cut,
      duration: c.duration - cut,
    };
    created.push(right.id);
    return [{ ...c, duration: cut }, right];
  });
  return { timeline: { ...tl, clips }, created };
}

export function deleteClips(tl: Timeline, ids: readonly string[]): Timeline {
  const set = new Set(ids);
  const clips = tl.clips.filter((c) => !set.has(c.id));
  return clips.length === tl.clips.length ? tl : { ...tl, clips };
}

/** Adds a track: video tracks go on top (V3 above V2), audio tracks at the bottom. */
export function addTrack(tl: Timeline, kind: TrackKind, newId: IdFactory = randomId): Timeline {
  const n = tracksOfKind(tl, kind).length + 1;
  const track: Track = { id: newId(), kind, name: `${kind === 'video' ? 'V' : 'A'}${n}` };
  return { ...tl, tracks: kind === 'video' ? [track, ...tl.tracks] : [...tl.tracks, track] };
}

// --- Snapping ---------------------------------------------------------------

/** Edges things can snap to: 0, the playhead and every clip edge not in `exclude`. */
export function snapPoints(tl: Timeline, playhead: Us, exclude: ReadonlySet<string>): Us[] {
  const pts = new Set<Us>([0, playhead]);
  for (const c of tl.clips) {
    if (exclude.has(c.id)) continue;
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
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
