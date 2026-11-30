/**
 * The logo transition: a stinger centred on a clip's start. The logo (shipped with the app,
 * black keyed out) grows over the outgoing picture while it dims to black. At the cut the
 * frame is the logo on black, then the incoming clip comes up from black as the logo keeps
 * growing and fades away. Underneath it is a plain cut, so it needs no media beyond the cut.
 *
 * The preview and the exporter both draw it from these numbers (the exporter as frames
 * rendered by the app), so they match.
 */
import type { Rational } from './media';
import type { Clip, Timeline, Us } from './timeline';

/** Logo height as a fraction of the frame height at scale 1 (as in the original artwork). */
export const LOGO_HEIGHT = 0.7;
export const MAX_LOGO_US = 4_000_000;

export interface LogoSpan {
  clip: Clip;
  /** Window on the timeline; `start` can be negative for a clip at 0 (that part never shows). */
  start: Us;
  end: Us;
}

export interface LogoState {
  /** Opacity of the black behind the logo. */
  backdrop: number;
  /** Opacity of the logo. */
  alpha: number;
  /** Logo size relative to LOGO_HEIGHT. */
  scale: number;
}

/** Length the clip's logo transition actually runs: at most twice the clip (half sits on it). */
export function logoDuration(c: Clip): Us {
  if (c.kind === 'audio') return 0;
  return Math.max(0, Math.min(c.logoInUs ?? 0, MAX_LOGO_US, 2 * c.duration));
}

/** Every logo transition on the timeline's video tracks. */
export function logoSpans(tl: Timeline): LogoSpan[] {
  const video = new Set(tl.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
  const out: LogoSpan[] = [];
  for (const c of tl.clips) {
    const d = logoDuration(c);
    if (d <= 0 || !video.has(c.trackId)) continue;
    const start = c.start - Math.floor(d / 2);
    out.push({ clip: c, start, end: start + d });
  }
  return out.sort((a, b) => a.start - b.start);
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** How the transition looks at progress `u` (0–1 through the window). */
export function logoStateAt(u: number): LogoState {
  return {
    // Fully black from 40 % to 60 %, which hides the cut at 50 %.
    backdrop: u < 0.5 ? smooth(0, 0.4, u) : smooth(1, 0.6, u),
    alpha: smooth(0, 0.3, u) * smooth(1, 0.7, u),
    // A steady push in: scale 1 (the original artwork) exactly at the cut.
    scale: 0.75 + 0.5 * u,
  };
}

export const logoProgress = (span: LogoSpan, t: Us) => (t - span.start) / (span.end - span.start);

/** Sequence frames (indexes from 0 at the timeline start) the span covers: [first, first + count). */
export function logoFrames(span: LogoSpan, fps: Rational): { first: number; count: number } {
  const perUs = fps.num / (fps.den * 1e6);
  const eps = 1e-9;
  const first = Math.max(0, Math.ceil(span.start * perUs - eps));
  const end = Math.ceil(span.end * perUs - eps);
  return { first, count: Math.max(0, end - first) };
}

/** Timeline time of sequence frame `k`. */
export const frameTime = (k: number, fps: Rational): Us => (k * fps.den * 1e6) / fps.num;
