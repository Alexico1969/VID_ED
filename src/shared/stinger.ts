/**
 * Stinger transitions: a pre-rendered clip with transparency (and its own sound) played over
 * a cut. The incoming clip starts at the stinger's cut point, a moment when the stinger
 * covers the whole frame, so the cut underneath is never seen.
 *
 * Stingers ship with the app (`assets/stingers`, `resources/stingers` when installed) as
 * VP9 WebM with alpha. They become ordinary render segments at the top of the stack, so the
 * preview and the exporter play them like any other clip.
 */
import type { Segment } from './effects';
import type { Clip, Timeline, Us } from './timeline';

export interface StingerDef {
  id: string;
  label: string;
  /** File name in the stingers folder. */
  file: string;
  /** Where the incoming clip starts, from the stinger's start. */
  cutUs: Us;
  /** Length of the file (the probed length is used once known). */
  durationUs: Us;
}

/** The stingers VideoEd ships. */
export const STINGERS: readonly StingerDef[] = [
  {
    id: 'molloy-3d',
    label: 'Molloy 3D logo',
    file: 'molloy-3d.webm',
    cutUs: 2_333_333,
    durationUs: 3_010_000,
  },
  {
    id: 'forced-entry-3d',
    label: 'F0rced Entry 3D logo',
    file: 'forced-entry-3d.webm',
    cutUs: 2_333_333,
    durationUs: 3_010_000,
  },
  {
    id: 'slyce-alliance-3d',
    label: 'Slyce Alliance 3D logo',
    file: 'slyce-alliance-3d.webm',
    cutUs: 2_333_333,
    durationUs: 3_010_000,
  },
];

export const stingerDef = (id: string | undefined) => STINGERS.find((s) => s.id === id);

/** A stinger's file once the app has probed it. */
export interface StingerMedia {
  mediaId: string;
  durationUs: Us;
  /** Copied from the definition. */
  cutUs: Us;
}

export type StingerTable = Record<string, StingerMedia>;

/** Pseudo-track the stinger segments sit on, above every real track. */
export const STINGER_TRACK = 'stinger';

/** Render segments for every stinger on the timeline (whose media is available), in time order. */
export function stingerSegments(tl: Timeline, table: StingerTable | undefined): Segment[] {
  if (!table) return [];
  const video = new Set(tl.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
  const out: Segment[] = [];
  for (const c of tl.clips) {
    const media = c.stinger ? table[c.stinger] : undefined;
    if (!media || !video.has(c.trackId)) continue;
    // On the sequence's frame grid, so preview and export switch it on at the same frame (the
    // cut point moves by under half a frame; stingers cover the frame for longer than that).
    const frame = (tl.fps.den * 1e6) / tl.fps.num;
    const start = Math.round(Math.round((c.start - media.cutUs) / frame) * frame);
    const skip = Math.max(0, -start); // a stinger on a clip at 0 starts before the timeline
    const clip: Clip = {
      id: `stinger:${c.id}`,
      trackId: STINGER_TRACK,
      mediaId: media.mediaId,
      name: stingerDef(c.stinger)?.label ?? 'Stinger',
      kind: 'video',
      start: start + skip,
      in: skip,
      duration: media.durationUs - skip,
      sourceDuration: media.durationUs,
    };
    if (clip.duration <= 0) continue;
    out.push({
      clip,
      start: clip.start,
      end: clip.start + clip.duration,
      srcStart: skip,
      videoIn: 0,
      videoOut: 0,
      audioIn: 0,
      audioOut: 0,
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Timeline window a clip's stinger covers (for drawing it), or null. */
export function stingerWindow(c: Clip, table?: StingerTable) {
  const def = stingerDef(c.stinger);
  if (!def) return null;
  const { cutUs, durationUs } = table?.[def.id] ?? def;
  return { start: c.start - cutUs, end: c.start - cutUs + durationUs };
}
