/**
 * Effect maths shared by the preview engine and the exporter, so both render the same thing:
 * render segments (with crossfade handles), opacity and gain envelopes, colour and speed.
 */
import type { Clip, ClipColor, Timeline, TitleStyle, Us, VolumeKeyframe } from './timeline';

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const MIN_DB = -60;
export const MAX_DB = 12;
export const NEUTRAL_COLOR: ClipColor = { brightness: 1, contrast: 1, saturation: 1 };

export const DEFAULT_TITLE: TitleStyle = {
  text: 'Title',
  size: 0.08,
  color: '#ffffff',
  position: 'center',
  bold: true,
  background: false,
};

export const speedOf = (c: Pick<Clip, 'speed'>) => c.speed ?? 1;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function isNeutralColor(c: ClipColor | undefined): boolean {
  return (
    !c ||
    (c.brightness === 1 &&
      c.contrast === 1 &&
      c.saturation === 1 &&
      !(c.sepia ?? 0) &&
      !(c.hue ?? 0))
  );
}

/** Clips that carry sound. */
export const hasAudio = (c: Clip, mediaHasAudio: boolean) =>
  c.kind === 'audio' || (c.kind === 'video' && mediaHasAudio);

// --- Segments ------------------------------------------------------------------

/**
 * What actually renders for a clip: its time window (extended into neighbours for crossfades),
 * where in the source that window starts, and the ramps at each end.
 *
 * In a crossfade from A to B, centred on the cut: A keeps playing (opaque) for half the
 * transition past its end, B starts half the transition early and fades in over A. Audio
 * ramps down on A and up on B over the same span.
 */
export interface Segment {
  clip: Clip;
  start: Us;
  end: Us;
  /** Source time at `start`. */
  srcStart: Us;
  /** Opacity ramp lengths at the start/end of the window (0 = none). */
  videoIn: Us;
  videoOut: Us;
  /** Gain ramp lengths at the start/end of the window (0 = none). */
  audioIn: Us;
  audioOut: Us;
}

/** Source time the clip can extend past its out point, in timeline time (Infinity for stills). */
function tailHandle(c: Clip): number {
  if (c.sourceDuration === null) return Number.POSITIVE_INFINITY;
  return Math.max(0, (c.sourceDuration - (c.in + c.duration * speedOf(c))) / speedOf(c));
}

/** Source time available before the clip's in point, in timeline time. */
function headHandle(c: Clip): number {
  if (c.sourceDuration === null) return Number.POSITIVE_INFINITY;
  return c.in / speedOf(c);
}

/**
 * Half the usable length of `b`'s crossfade from `a`: limited by the requested length, the
 * media both sides have beyond the cut, and half of each clip.
 */
export function transitionHalf(a: Clip | undefined, b: Clip): Us {
  const want = b.transitionInUs ?? 0;
  // Blocks hide things: a dissolve would show what's underneath.
  if (!a || a.title?.block || b.title?.block) return 0;
  if (want <= 0 || a.start + a.duration !== b.start || a.trackId !== b.trackId) return 0;
  const half = Math.min(want / 2, tailHandle(a), headHandle(b), a.duration / 2, b.duration / 2);
  return Math.max(0, Math.floor(half));
}

/** Render segments for every clip, in track order (as listed) then time. */
export function segments(tl: Timeline): Segment[] {
  const out: Segment[] = [];
  for (const track of tl.tracks) {
    const clips = tl.clips.filter((c) => c.trackId === track.id).sort((x, y) => x.start - y.start);
    const halves = clips.map((c, i) => transitionHalf(clips[i - 1], c));
    clips.forEach((c, i) => {
      const hIn = halves[i]!;
      const hOut = halves[i + 1] ?? 0;
      const solid = !!c.title?.block;
      const fadeIn = solid ? 0 : Math.min(c.fadeInUs ?? 0, c.duration);
      const fadeOut = solid ? 0 : Math.min(c.fadeOutUs ?? 0, c.duration);
      out.push({
        clip: c,
        start: c.start - hIn,
        end: c.start + c.duration + hOut,
        srcStart: Math.round(c.in - hIn * speedOf(c)),
        videoIn: hIn > 0 ? 2 * hIn : fadeIn,
        // During a crossfade out, the outgoing clip stays opaque under the incoming one.
        videoOut: hOut > 0 ? 0 : fadeOut,
        audioIn: hIn > 0 ? 2 * hIn : fadeIn,
        audioOut: hOut > 0 ? 2 * hOut : fadeOut,
      });
    });
  }
  return out;
}

/** Source time (µs) a segment shows at timeline time `t`. */
export function segmentSourceTime(seg: Segment, t: Us): number {
  return seg.srcStart + (t - seg.start) * speedOf(seg.clip);
}

/** Linear ramp factor 0–1 for ramps of `rampIn`/`rampOut` at the ends of [start, end). */
function ramp(start: Us, end: Us, rampIn: Us, rampOut: Us, t: Us): number {
  let f = 1;
  if (rampIn > 0) f = Math.min(f, (t - start) / rampIn);
  if (rampOut > 0) f = Math.min(f, (end - t) / rampOut);
  return clamp(f, 0, 1);
}

export const opacityAt = (s: Segment, t: Us) => ramp(s.start, s.end, s.videoIn, s.videoOut, t);
export const fadeGainAt = (s: Segment, t: Us) => ramp(s.start, s.end, s.audioIn, s.audioOut, t);

// --- Volume -------------------------------------------------------------------------

/** Envelope level (dB) at clip-relative time `t`: linear in dB between keyframes, flat outside. */
export function dbAt(clip: Pick<Clip, 'gainDb' | 'keyframes'>, t: Us): number {
  const kf = clip.keyframes;
  if (!kf || kf.length === 0) return clip.gainDb ?? 0;
  const sorted = [...kf].sort((a, b) => a.t - b.t);
  if (t <= sorted[0]!.t) return sorted[0]!.db;
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (t <= b.t) return b.t === a.t ? b.db : a.db + ((b.db - a.db) * (t - a.t)) / (b.t - a.t);
  }
  return sorted.at(-1)!.db;
}

export const dbToGain = (db: number) => (db <= MIN_DB ? 0 : Math.pow(10, db / 20));

/** Total linear gain of a segment at timeline time `t` (envelope × fades). */
export function gainAt(seg: Segment, t: Us): number {
  return dbToGain(dbAt(seg.clip, t - seg.clip.start)) * fadeGainAt(seg, t);
}

/** Keyframes shifted by `delta` and kept within [0, duration], with values preserved at the ends. */
export function cropKeyframes(
  kf: VolumeKeyframe[] | undefined,
  clip: Pick<Clip, 'gainDb' | 'keyframes'>,
  delta: Us,
  duration: Us,
): VolumeKeyframe[] | undefined {
  if (!kf || kf.length === 0) return kf;
  const inside = kf
    .map((k) => ({ t: k.t - delta, db: k.db }))
    .filter((k) => k.t > 0 && k.t < duration);
  const at = (t: Us) => Number(dbAt(clip, t + delta).toFixed(3));
  return [{ t: 0, db: at(0) }, ...inside, { t: duration, db: at(duration) }];
}

/**
 * FFmpeg `volume` expression for a clip's envelope, in terms of `t` = seconds since the
 * segment's start (`offsetUs` = segment start − clip start).
 */
export function volumeExpression(clip: Pick<Clip, 'gainDb' | 'keyframes'>, offsetUs: Us): string {
  const kf = [...(clip.keyframes ?? [])].sort((a, b) => a.t - b.t);
  const T = `(t+${(offsetUs / 1e6).toFixed(6)})`;
  const num = (v: number) => v.toFixed(6);
  let db: string;
  if (kf.length === 0) {
    db = num(clip.gainDb ?? 0);
  } else {
    // Build from the right: after the last keyframe the level stays flat.
    db = num(kf.at(-1)!.db);
    for (let i = kf.length - 1; i >= 1; i--) {
      const a = kf[i - 1]!;
      const b = kf[i]!;
      const ta = a.t / 1e6;
      const tb = b.t / 1e6;
      const seg =
        tb === ta
          ? num(b.db)
          : `${num(a.db)}+(${num(b.db - a.db)})*(${T}-${num(ta)})/${num(tb - ta)}`;
      db = `if(lt(${T},${num(tb)}),${seg},${db})`;
    }
    db = `if(lt(${T},${num(kf[0]!.t / 1e6)}),${num(kf[0]!.db)},${db})`;
  }
  return `if(lte(${db},${MIN_DB}),0,pow(10,(${db})/20))`;
}

// --- Speed -----------------------------------------------------------------------------

/** atempo factors (each 0.5–2) whose product is `speed`. */
export function atempoChain(speed: number): number[] {
  const out: number[] = [];
  let s = speed;
  while (s > 2) {
    out.push(2);
    s /= 2;
  }
  while (s < 0.5) {
    out.push(0.5);
    s /= 0.5;
  }
  out.push(Number(s.toFixed(6)));
  return out;
}

// --- Colour --------------------------------------------------------------------------------

/** Canvas/CSS filter for the preview. */
export function cssFilter(c: ClipColor | undefined): string {
  if (isNeutralColor(c)) return 'none';
  const { brightness, contrast, saturation, sepia = 0, hue = 0 } = c!;
  let f = `brightness(${brightness}) contrast(${contrast}) saturate(${saturation})`;
  if (sepia) f += ` sepia(${sepia})`;
  if (hue) f += ` hue-rotate(${hue}deg)`;
  return f;
}

/** The CSS sepia() matrix (Filter Effects spec), rows r, g, b. */
export function sepiaMatrix(amount: number): number[][] {
  const a = 1 - clamp(amount, 0, 1);
  return [
    [0.393 + 0.607 * a, 0.769 - 0.769 * a, 0.189 - 0.189 * a],
    [0.349 - 0.349 * a, 0.686 + 0.314 * a, 0.168 - 0.168 * a],
    [0.272 - 0.272 * a, 0.534 - 0.534 * a, 0.131 + 0.869 * a],
  ];
}

/** The CSS hue-rotate() matrix (Filter Effects spec), rows r, g, b. */
export function hueMatrix(degrees: number): number[][] {
  const r = (degrees * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [
    [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
    [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283],
    [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072],
  ];
}

/** An FFmpeg colorchannelmixer applying a 3×3 RGB matrix. */
function mixer(m: number[][]): string {
  const f = (v: number) => v.toFixed(6);
  const [r, g, b] = m as [number[], number[], number[]];
  return `colorchannelmixer=rr=${f(r[0]!)}:rg=${f(r[1]!)}:rb=${f(r[2]!)}:gr=${f(g[0]!)}:gg=${f(g[1]!)}:gb=${f(g[2]!)}:br=${f(b[0]!)}:bg=${f(b[1]!)}:bb=${f(b[2]!)}`;
}

/**
 * The CSS saturate() matrix (Filter Effects spec), rows r, g, b. Used by the exporter so it
 * matches the preview's canvas filter exactly.
 */
export function saturationMatrix(s: number): number[][] {
  return [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
}

/** FFmpeg filters equivalent to cssFilter() (in RGB, same order), or [] when neutral. */
export function colorFilters(c: ClipColor | undefined): string[] {
  if (isNeutralColor(c)) return [];
  const { brightness: b, contrast: k, saturation: s } = c!;
  const f = (v: number) => v.toFixed(6);
  const out = ['format=gbrp'];
  if (b !== 1) out.push(`colorchannelmixer=rr=${f(b)}:gg=${f(b)}:bb=${f(b)}`);
  if (k !== 1) {
    // Quoted, so the commas don't split the filter graph.
    const e = `clip((val-127.5)*${f(k)}+127.5,0,255)`;
    out.push(`lutrgb=r='${e}':g='${e}':b='${e}'`);
  }
  if (s !== 1) out.push(mixer(saturationMatrix(s)));
  if (c!.sepia) out.push(mixer(sepiaMatrix(c!.sepia)));
  if (c!.hue) out.push(mixer(hueMatrix(c!.hue)));
  return out;
}
