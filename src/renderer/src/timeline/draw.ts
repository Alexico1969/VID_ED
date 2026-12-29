import type { Waveform } from '@shared/media';
import { logoDuration } from '@shared/logoTransition';
import { stingerWindow } from '@shared/stinger';
import type { Clip, LogoBrand, Timeline, Us } from '@shared/timeline';
import { dbAt, MAX_DB, MIN_DB, speedOf } from '@shared/effects';
import { formatTimecode, frameAt } from '../lib/timecode';
import { bucketMax } from '../lib/waveform';
import { clipEnd } from './ops';
import { RULER_HEIGHT, rulerStep, timeToX, xToTime, type Row, type View } from './view';

export interface ClipAssets {
  thumb?: HTMLImageElement;
  /** The clip's media is missing (drawn hatched red). */
  offline?: boolean;
  waveform?: Waveform | null;
}

export interface DrawState {
  timeline: Timeline;
  rows: readonly Row[];
  view: View;
  selection: ReadonlySet<string>;
  playheadUs: Us;
  assets: ReadonlyMap<string, ClipAssets>;
  /** Vertical guide shown while a drag is snapped. */
  snapAt?: Us | null;
  /** Where media dragged in from the bin would land. */
  ghost?: { trackId: string; start: Us; duration: Us; name: string } | null;
}

const C = {
  bg: '#1a1b1f',
  laneVideo: '#1f2126',
  laneAudio: '#1c1f22',
  laneLine: '#2c2f35',
  ruler: '#16171a',
  tick: '#4a4f58',
  label: '#8b8f98',
  video: '#2f5d8f',
  image: '#6a4c93',
  audio: '#2f7a5a',
  offline: '#6e2a2a',
  title: '#8a5a1f',
  marker: '#78c8ff',
  clipText: '#e6e7ea',
  selected: '#ffd54a',
  playhead: '#ff5a5a',
  snap: '#ffd54a',
  ghost: 'rgb(78 161 255 / 35%)',
};

const KIND_COLOR: Record<Clip['kind'], string> = {
  video: C.video,
  image: C.image,
  audio: C.audio,
  title: C.title,
};

/** Draws the whole timeline. `width`/`height` are CSS pixels; the context is pre-scaled by DPR. */
export function drawTimeline(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: DrawState,
) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, width, height);

  for (const row of s.rows) {
    ctx.fillStyle = row.track.kind === 'video' ? C.laneVideo : C.laneAudio;
    ctx.fillRect(0, row.y, width, row.height);
    ctx.fillStyle = C.laneLine;
    ctx.fillRect(0, row.y + row.height - 1, width, 1);
  }

  const rowById = new Map(s.rows.map((r) => [r.track.id, r]));
  for (const clip of s.timeline.clips) {
    const row = rowById.get(clip.trackId);
    if (row) drawClip(ctx, clip, row, s, width);
  }
  for (const clip of s.timeline.clips) {
    const row = rowById.get(clip.trackId);
    if (row) drawTransitions(ctx, clip, row, s);
  }

  if (s.ghost) {
    const row = rowById.get(s.ghost.trackId);
    if (row) {
      const x0 = timeToX(s.ghost.start, s.view);
      const x1 = timeToX(s.ghost.start + s.ghost.duration, s.view);
      ctx.fillStyle = C.ghost;
      ctx.fillRect(x0, row.y + 2, Math.max(2, x1 - x0), row.height - 5);
    }
  }

  drawRuler(ctx, width, s);
  drawMarkers(ctx, width, s);

  if (s.snapAt != null) {
    const x = Math.round(timeToX(s.snapAt, s.view)) + 0.5;
    ctx.strokeStyle = C.snap;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, RULER_HEIGHT);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Playhead on top of everything.
  const px = Math.round(timeToX(s.playheadUs, s.view)) + 0.5;
  if (px >= -8 && px <= width + 8) {
    ctx.strokeStyle = C.playhead;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, RULER_HEIGHT - 6);
    ctx.lineTo(px, height);
    ctx.stroke();
    ctx.fillStyle = C.playhead;
    ctx.beginPath();
    ctx.moveTo(px - 6, 2);
    ctx.lineTo(px + 6, 2);
    ctx.lineTo(px + 6, RULER_HEIGHT - 10);
    ctx.lineTo(px, RULER_HEIGHT - 4);
    ctx.lineTo(px - 6, RULER_HEIGHT - 10);
    ctx.closePath();
    ctx.fill();
  }
}

/** Marker flags on the ruler, with a faint line down through the tracks. */
function drawMarkers(ctx: CanvasRenderingContext2D, width: number, s: DrawState) {
  const markers = [...(s.timeline.markers ?? [])].sort((a, b) => a.t - b.t);
  ctx.font = '10px system-ui, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  markers.forEach((m, i) => {
    const x = Math.round(timeToX(m.t, s.view)) + 0.5;
    if (x < -120 || x > width + 4) return;
    // Label runs to the next marker at most.
    const nextX = i + 1 < markers.length ? timeToX(markers[i + 1]!.t, s.view) : width;
    ctx.fillStyle = 'rgb(120 200 255 / 18%)';
    ctx.fillRect(x - 0.5, RULER_HEIGHT, 1, 10_000);
    ctx.fillStyle = C.marker;
    ctx.beginPath();
    ctx.moveTo(x, 2);
    ctx.lineTo(x + 7, 2);
    ctx.lineTo(x + 7, 9);
    ctx.lineTo(x, 13);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(x - 0.5, 2, 1, RULER_HEIGHT - 2);
    const room = nextX - x - 14;
    if (room > 16) {
      ctx.fillStyle = C.marker;
      ctx.fillText(m.label, x + 10, 7.5, room);
    }
  });
}

function drawRuler(ctx: CanvasRenderingContext2D, width: number, s: DrawState) {
  const { view, timeline } = s;
  ctx.fillStyle = C.ruler;
  ctx.fillRect(0, 0, width, RULER_HEIGHT);
  ctx.fillStyle = C.laneLine;
  ctx.fillRect(0, RULER_HEIGHT - 1, width, 1);

  const { majorUs, minorUs } = rulerStep(view.pxPerSec, timeline.fps);
  const startUs = Math.max(0, xToTime(0, view));
  const endUs = xToTime(width, view);

  ctx.fillStyle = C.tick;
  if ((minorUs / 1e6) * view.pxPerSec >= 6) {
    for (let t = Math.floor(startUs / minorUs) * minorUs; t <= endUs; t += minorUs) {
      ctx.fillRect(Math.round(timeToX(t, view)), RULER_HEIGHT - 6, 1, 5);
    }
  }
  ctx.font = '10px ui-monospace, Consolas, monospace';
  ctx.textBaseline = 'top';
  for (let t = Math.floor(startUs / majorUs) * majorUs; t <= endUs; t += majorUs) {
    const x = Math.round(timeToX(t, view));
    ctx.fillStyle = C.tick;
    ctx.fillRect(x, RULER_HEIGHT - 12, 1, 11);
    ctx.fillStyle = C.label;
    ctx.fillText(formatTimecode(frameAt(t / 1e6, timeline.fps), timeline.fps), x + 4, 4);
  }
}

function drawClip(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  row: Row,
  s: DrawState,
  width: number,
) {
  const x0 = timeToX(clip.start, s.view);
  const x1 = timeToX(clipEnd(clip), s.view);
  if (x1 < 0 || x0 > width) return;
  const y = row.y + 2;
  const h = row.height - 5;
  const w = Math.max(1, x1 - x0);
  const selected = s.selection.has(clip.id);
  const assets = s.assets.get(clip.mediaId);
  const offline = !!assets?.offline;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x0, y, w, h, 3);
  ctx.fillStyle = offline ? C.offline : KIND_COLOR[clip.kind];
  ctx.fill();
  ctx.clip();

  if (offline) {
    // Hatching makes offline clips obvious at any zoom.
    ctx.strokeStyle = 'rgb(255 255 255 / 10%)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let hx = Math.floor(Math.max(x0, -h) / 16) * 16; hx < Math.min(x1, width) + h; hx += 16) {
      ctx.moveTo(hx, y + h);
      ctx.lineTo(hx + h, y);
    }
    ctx.stroke();
    ctx.lineWidth = 1;
    if (w > 90) {
      ctx.fillStyle = '#ffb3b3';
      ctx.font = '11px system-ui, "Segoe UI", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Media offline',
        Math.max(x0, 0) + 4,
        y + h / 2 + 6,
        Math.max(0, x1 - Math.max(x0, 0) - 8),
      );
    }
  }

  // Thumbnail at the clip's head for video and stills.
  const thumb = assets?.thumb;
  if (thumb?.complete && thumb.naturalWidth > 0 && clip.kind !== 'audio' && w > 24) {
    const th = h - 16;
    const tw = Math.min(w, (thumb.naturalWidth / thumb.naturalHeight) * th);
    ctx.drawImage(thumb, Math.max(x0, 0), y + 14, tw, th);
  }

  // Waveform: full height for audio, bottom strip for video with sound.
  const wave = assets?.waveform;
  if (wave && wave.peaks.length > 0 && clip.kind !== 'image' && w > 4) {
    const wy = clip.kind === 'audio' ? y + 14 : y + h * 0.62;
    const wh = clip.kind === 'audio' ? h - 16 : h * 0.36;
    drawWaveSlice(ctx, wave, clip, Math.max(0, x0), Math.min(width, x1), x0, x1, wy, wh);
  }

  drawEffects(ctx, clip, s, x0, x1, y, h);

  // Name label (titles show their text).
  if (w > 30) {
    ctx.fillStyle = 'rgb(0 0 0 / 35%)';
    ctx.fillRect(x0, y, w, 14);
    ctx.fillStyle = C.clipText;
    ctx.font = '11px system-ui, "Segoe UI", sans-serif';
    ctx.textBaseline = 'top';
    const label =
      clip.kind !== 'title'
        ? clip.name
        : clip.title?.block
          ? `▬  ${clip.title.text.split('\n')[0] || clip.name}`
          : `T  ${clip.title?.text.split('\n')[0] || 'Title'}`;
    const speed = speedOf(clip);
    // The speed badge only shows when there's room; don't squeeze the name for it otherwise.
    const badges = [clip.chromaKey ? 'KEY' : '', speed !== 1 ? `${Math.round(speed * 100)}%` : '']
      .filter(Boolean)
      .join(' ');
    const badge = w > 40 + badges.length * 7 ? badges : '';
    const room = Math.max(0, x1 - Math.max(x0, 0) - 8 - (badge ? badge.length * 7 + 8 : 0));
    ctx.fillText(label, Math.max(x0, 0) + 4, y + 1.5, room);
    if (badge) {
      ctx.fillStyle = C.selected;
      ctx.textAlign = 'right';
      ctx.fillText(badge, Math.min(x1, width) - 4, y + 1.5);
      ctx.textAlign = 'start';
    }
  }
  ctx.restore();

  ctx.lineWidth = selected ? 2 : 1;
  ctx.strokeStyle = selected ? C.selected : 'rgb(0 0 0 / 50%)';
  ctx.beginPath();
  ctx.roundRect(x0 + 0.5, y + 0.5, w - 1, h - 1, 3);
  ctx.stroke();
  ctx.lineWidth = 1;
}

/** Band colour of each brand's transitions. */
const BRAND_BAND: Readonly<Record<LogoBrand, string>> = {
  'forced-entry': 'rgb(176 28 20 / 92%)',
  'slyce-alliance': 'rgb(84 76 208 / 95%)',
};

/**
 * Transition markers (stinger and logo bands, crossfade bow-tie), drawn after every clip so
 * the parts that reach over a neighbouring clip aren't covered by it.
 */
function drawTransitions(ctx: CanvasRenderingContext2D, clip: Clip, row: Row, s: DrawState) {
  const x0 = timeToX(clip.start, s.view);
  const y = row.y + 2;
  const h = row.height - 5;
  // Stinger: a band over its whole window, the cut marked where the new clip starts.
  const sw = stingerWindow(clip);
  if (sw) {
    const px = (us: Us) => x0 + ((us - clip.start) / 1e6) * s.view.pxPerSec;
    const a = px(sw.start);
    const b = px(sw.end);
    ctx.fillStyle =
      clip.stinger === 'forced-entry-3d'
        ? BRAND_BAND['forced-entry']
        : clip.stinger === 'slyce-alliance-3d'
          ? BRAND_BAND['slyce-alliance']
          : 'rgb(76 125 190 / 90%)';
    ctx.beginPath();
    ctx.roundRect(a, y + h - 12, b - a, 10, 3);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(x0 - 0.5, y + h - 13, 1, 12);
    if (b - a > 44) {
      ctx.font = '600 9px system-ui, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('3D LOGO', (a + x0) / 2, y + h - 3.5);
      ctx.textAlign = 'start';
    }
  }

  // Logo transition: a logo-blue band along the bottom, across the cut (half on each side).
  const lg = ((logoDuration(clip) / 1e6) * s.view.pxPerSec) / 2;
  if (lg > 1) {
    ctx.fillStyle = clip.logoBrand ? BRAND_BAND[clip.logoBrand] : 'rgb(121 168 188 / 85%)';
    ctx.beginPath();
    ctx.roundRect(x0 - lg, y + h - 12, lg * 2, 10, 3);
    ctx.fill();
    if (lg * 2 > 34) {
      ctx.fillStyle = clip.logoBrand ? '#fff' : '#0d1b24';
      ctx.font = '600 9px system-ui, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('LOGO', x0, y + h - 3.5);
      ctx.textAlign = 'start';
    }
  }

  // Crossfade: a bow-tie centred on the cut, drawn outside the clip's clipping so it
  // spans both clips.
  const tr = ((clip.transitionInUs ?? 0) / 1e6) * s.view.pxPerSec * 0.5;
  if (tr > 1) {
    const top = y + 14;
    const bottom = y + h;
    ctx.strokeStyle = 'rgb(255 255 255 / 80%)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0 - tr, top);
    ctx.lineTo(x0 + tr, bottom);
    ctx.moveTo(x0 - tr, bottom);
    ctx.lineTo(x0 + tr, top);
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

/** Fade ramps and the volume line (inside the clip's clipping area). */
function drawEffects(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  s: DrawState,
  x0: number,
  x1: number,
  y: number,
  h: number,
) {
  const px = (us: number) => (us / 1e6) * s.view.pxPerSec;
  const top = y + 14;
  const bottom = y + h;

  // Fades: a shaded triangle from the clip's corner, like most NLEs.
  ctx.fillStyle = 'rgb(0 0 0 / 40%)';
  const fin = px(clip.fadeInUs ?? 0);
  if (fin > 1) {
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.lineTo(x0 + fin, top);
    ctx.lineTo(x0, bottom);
    ctx.fill();
  }
  const fout = px(clip.fadeOutUs ?? 0);
  if (fout > 1) {
    ctx.beginPath();
    ctx.moveTo(x1, top);
    ctx.lineTo(x1 - fout, top);
    ctx.lineTo(x1, bottom);
    ctx.fill();
  }

  // Volume line: 0 dB a quarter down, −60 dB at the bottom.
  const hasVolume = (clip.keyframes?.length ?? 0) > 0 || (clip.gainDb ?? 0) !== 0;
  if (hasVolume && clip.kind !== 'image' && clip.kind !== 'title') {
    const yFor = (db: number) => {
      const f = (Math.min(MAX_DB, Math.max(MIN_DB, db)) - MIN_DB) / (MAX_DB - MIN_DB);
      return bottom - f * (bottom - top);
    };
    ctx.strokeStyle = C.selected;
    ctx.beginPath();
    const steps = Math.max(2, Math.min(200, Math.round(x1 - x0)));
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const yy = yFor(dbAt(clip, (clip.duration * i) / steps));
      if (i === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
    ctx.fillStyle = C.selected;
    for (const k of clip.keyframes ?? []) {
      ctx.beginPath();
      ctx.arc(x0 + px(k.t), yFor(k.db), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Draws the part of a waveform covered by the clip's in/out, for its visible pixels only. */
function drawWaveSlice(
  ctx: CanvasRenderingContext2D,
  wave: Waveform,
  clip: Clip,
  visX0: number,
  visX1: number,
  x0: number,
  x1: number,
  y: number,
  h: number,
) {
  const pps = wave.peaksPerSecond;
  const fullW = x1 - x0;
  const fromPeak = ((clip.in + ((visX0 - x0) / fullW) * clip.duration * speedOf(clip)) / 1e6) * pps;
  const toPeak = ((clip.in + ((visX1 - x0) / fullW) * clip.duration * speedOf(clip)) / 1e6) * pps;
  const slice = wave.peaks.slice(Math.floor(fromPeak), Math.ceil(toPeak));
  const cols = Math.max(1, Math.round(visX1 - visX0));
  const peaks = bucketMax(slice, cols);
  ctx.fillStyle = 'rgb(255 255 255 / 55%)';
  const mid = y + h / 2;
  for (let i = 0; i < peaks.length; i++) {
    const ph = Math.max(1, (peaks[i]! / 255) * h);
    ctx.fillRect(visX0 + i, mid - ph / 2, 1, ph);
  }
}
