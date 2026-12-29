import type { ChromaKey } from './chromaKey';
import type { MediaKind, Rational } from './media';

/** All times are integer microseconds. */
export type Us = number;

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  /** "V1", "A2", ... */
  name: string;
}

/** Media clips, plus titles (generated text with no source file). */
export type ClipKind = MediaKind | 'title';

/**
 * Colour adjustments, applied brightness → contrast → saturation → sepia → hue (the CSS filter
 * order). The first three are multipliers (1 = unchanged).
 */
export interface ClipColor {
  brightness: number;
  contrast: number;
  saturation: number;
  /** Sepia toning, 0–1 (absent = 0). */
  sepia?: number;
  /** Hue rotation in degrees, −180–180 (absent = 0). */
  hue?: number;
}

/** A point on a clip's volume envelope; `t` is relative to the clip's start on the timeline. */
export interface VolumeKeyframe {
  t: Us;
  db: number;
}

/** The logos the logo transition can show. */
export type LogoBrand = 'forced-entry' | 'slyce-alliance';

/** Animated banner designs (see @shared/banner). */
export type BannerTemplate = 'molloy-banner' | 'forced-entry-banner' | 'slyce-alliance-banner';

/** Animated text effects (see @shared/textFx). */
export type TextFxTemplate = 'fx-terminal' | 'fx-decrypt' | 'fx-lock' | 'fx-torch' | 'fx-warp';

/** Looks for blocks that cover part of the picture (see @shared/block). */
export type BlockStyle = 'steel' | 'hazard' | 'classified' | 'emblem' | 'blackout';

/** A rectangle as fractions of the frame. */
export interface BlockRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type TitlePosition = 'center' | 'lower-third' | 'top';

export interface TitleStyle {
  text: string;
  /** Text height as a fraction of the frame height. */
  size: number;
  /** "#rrggbb". */
  color: string;
  position: TitlePosition;
  bold: boolean;
  /** Draw a translucent box behind the text. */
  background: boolean;
  /** An animated design instead of plain text (see @shared/banner); position and box don't apply. */
  template?: BannerTemplate | TextFxTemplate;
  /** Whose colours a text effect or block is drawn in (see @shared/brand); absent = F0rced Entry. */
  brand?: LogoBrand;
  /** Makes this a solid block covering part of the picture; the text is its label. */
  block?: BlockRect & { style: BlockStyle };
}

export interface Clip {
  id: string;
  trackId: string;
  /** Source media id; empty for titles. */
  mediaId: string;
  /** Copied from the media so the timeline is self-contained. */
  name: string;
  kind: ClipKind;
  /** Position on the timeline. */
  start: Us;
  /** Offset into the source where the clip begins. */
  in: Us;
  duration: Us;
  /** Source length, limiting how far the clip can be extended; null for stills/titles (unlimited). */
  sourceDuration: Us | null;

  // Effects (all optional; absent = neutral).
  /** Playback speed, 0.25–4. The clip plays `duration × speed` of source. */
  speed?: number;
  color?: ClipColor;
  /** Constant gain in dB, used when there are no keyframes. */
  gainDb?: number;
  /** Volume envelope; replaces `gainDb` when present. */
  keyframes?: VolumeKeyframe[];
  /** Fade from black/silence at the start, and to it at the end. */
  fadeInUs?: Us;
  fadeOutUs?: Us;
  /** Crossfade from the clip that ends where this one starts (same track), centred on the cut. */
  transitionInUs?: Us;
  /** Logo transition centred on this clip's start (see @shared/logoTransition); replaces the crossfade. */
  logoInUs?: Us;
  /** Whose logo the logo transition shows; absent = Molloy. */
  logoBrand?: LogoBrand;
  /** Stinger played over this clip's start (an id from @shared/stinger); replaces the other transitions. */
  stinger?: string;
  /** Makes one colour see-through so lower tracks show (see @shared/chromaKey). */
  chromaKey?: ChromaKey;
  title?: TitleStyle;
}

export interface Timeline {
  /** Sequence frame rate; clip positions sit on this frame grid. */
  fps: Rational;
  /** Sequence frame size; the first video clip sets it (and the frame rate). */
  width: number;
  height: number;
  /** Display order, top to bottom: highest video track first, then A1, A2, ... */
  tracks: Track[];
  clips: Clip[];
  /** Named points in time (exported as chapters). */
  markers?: Marker[];
}

export interface Marker {
  id: string;
  t: Us;
  label: string;
}

export const DEFAULT_FPS: Rational = { num: 30, den: 1 };
export const DEFAULT_SIZE = { width: 1920, height: 1080 } as const;

export function trackKindFor(kind: ClipKind): TrackKind {
  return kind === 'audio' ? 'audio' : 'video';
}

export function emptyTimeline(): Timeline {
  return {
    fps: DEFAULT_FPS,
    ...DEFAULT_SIZE,
    tracks: [
      { id: 'v2', kind: 'video', name: 'V2' },
      { id: 'v1', kind: 'video', name: 'V1' },
      { id: 'a1', kind: 'audio', name: 'A1' },
      { id: 'a2', kind: 'audio', name: 'A2' },
    ],
    clips: [],
  };
}
