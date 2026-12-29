import { bannerDesign } from '@shared/banner';
import { applyKey, rgbToHex, type ChromaKey } from '@shared/chromaKey';
import { cssFilter, gainAt, opacityAt, speedOf, type Segment } from '@shared/effects';
import { logoProgress, logoSpans, logoStateAt } from '@shared/logoTransition';
import type { StingerTable } from '@shared/stinger';
import type { Timeline, Us } from '@shared/timeline';
import { textFxDef } from '@shared/textFx';
import { textFxCanvas } from '../lib/textFxRaster';
import { blockPicture } from '../lib/blockRaster';
import { bannerCanvas } from '../lib/bannerRaster';
import { drawLogo, fullLogo, logoImage } from '../lib/logoRaster';
import { titleCanvas } from '../lib/titleRaster';
import { frameDuration, timelineEnd } from '../timeline/ops';
import {
  containRect,
  earlyStartSeconds,
  parkSeconds,
  planAt,
  smoothDrift,
  sourceSeconds,
  syncDecision,
  type FramePlan,
} from './plan';

export interface ResolvedSource {
  /** What to load, or null when the media can't play yet (proxy pending, offline). */
  url: string | null;
  /** Shown on the canvas when `url` is null. */
  message: string;
}

export interface EngineDeps {
  getTimeline(): Timeline;
  /** Stinger media available for playback. */
  getStingers?(): StingerTable;
  /** Clip whose chroma-key matte (black/white mask) to show instead of its picture. */
  getMatteClip?(): string | null;
  resolve(mediaId: string): ResolvedSource;
  /** Every rendered frame: the time shown and whether playback is running. */
  onTick(timeUs: Us, playing: boolean): void;
  /** Playback reached the end of the timeline. */
  onEnded(): void;
  /** A source failed to decode (the caller can switch it to a proxy). */
  onSourceError(mediaId: string): void;
}

type MediaEl = HTMLVideoElement | HTMLAudioElement;

interface Slot {
  seg: Segment;
  url: string | null;
  media: MediaEl | null;
  image: HTMLImageElement | null;
  /** The element's audio goes through this gain (volume envelope × fades; can exceed 1). */
  gain: GainNode | null;
  source: MediaElementAudioSourceNode | null;
  /** Smoothed drift (source seconds) while playing; null right after a seek. */
  drift: number | null;
  /** Seek requested while another seek was running. */
  queued: number | null;
}

/** How long play() waits for sources to start before the clock runs anyway. */
const START_TIMEOUT_MS = 500;
/** A would-be master source further than this from the wall clock is not trusted. */
const MASTER_TOLERANCE_US = 150_000;
/** Gain changes glide over ~15 ms so per-frame updates don't click. */
const GAIN_SMOOTHING_SEC = 0.015;

/**
 * Plays a timeline: one pooled media element per clip near the playhead, all slaved to a shared
 * clock, composited onto a canvas each frame (top video track on top), with per-clip speed,
 * opacity ramps (fades, crossfades), colour filters and gain. The maths comes from
 * @shared/effects so the preview matches the export.
 */
export class TimelineEngine {
  private canvas: HTMLCanvasElement | null = null;
  private readonly slots = new Map<string, Slot>();
  private playing = false;
  private starting = false;
  private startToken = 0;
  private timeUs: Us = 0;
  private originUs: Us = 0;
  private t0 = 0;
  private raf: number | null = null;
  private resync = false;
  private readonly failed = new Set<string>();
  /** Master source and its reading last frame, to detect a stalled clock. */
  private masterLast: { slot: Slot; sec: number } | null = null;
  private audio: AudioContext | null = null;
  /** Scratch canvas for keying a layer, and for eyedropper samples. */
  private keyCanvas: HTMLCanvasElement | null = null;

  constructor(private readonly deps: EngineDeps) {}

  get time(): Us {
    return this.timeUs;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  attachCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    this.requestFrame();
  }

  async play(): Promise<void> {
    if (this.playing) return;
    const tl = this.deps.getTimeline();
    const end = timelineEnd(tl);
    if (end === 0) return;
    if (this.timeUs >= end - frameDuration(tl.fps)) this.timeUs = 0;

    this.playing = true;
    this.starting = true;
    const token = ++this.startToken;
    void this.audio?.resume();

    // Cue every active segment at its exact source time and wait (briefly) for them to roll,
    // so play() latency doesn't put the sources behind the clock from the first frame.
    const plan = planAt(tl, this.timeUs, undefined, this.deps.getStingers?.());
    this.reconcile(plan);
    const starts = plan.active.map((seg) => {
      const slot = this.slots.get(seg.clip.id);
      const media = slot?.media;
      if (!slot || !media) return Promise.resolve();
      media.currentTime = sourceSeconds(seg, this.timeUs);
      media.muted = false;
      media.playbackRate = speedOf(seg.clip);
      if (slot.gain) slot.gain.gain.value = gainAt(seg, this.timeUs);
      return media.play().catch(() => {});
    });
    await Promise.race([Promise.all(starts), sleep(START_TIMEOUT_MS)]);
    if (token !== this.startToken) return; // paused while starting

    this.starting = false;
    this.originUs = this.timeUs;
    this.t0 = performance.now();
    this.requestFrame();
  }

  pause(): void {
    this.startToken++;
    this.playing = false;
    this.starting = false;
    for (const slot of this.slots.values()) slot.media?.pause();
    this.requestFrame();
  }

  /** Moves the playhead (also while playing). */
  seek(us: Us): void {
    this.timeUs = Math.max(0, us);
    if (this.playing && !this.starting) {
      this.originUs = this.timeUs;
      this.t0 = performance.now();
      this.resync = true;
    }
    this.requestFrame();
  }

  /** Schedules a redraw (e.g. after an edit or a source finishing loading). */
  requestFrame(): void {
    if (this.raf === null) this.raf = requestAnimationFrame(() => this.frame());
  }

  destroy(): void {
    this.pause();
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.raf = null;
    for (const id of [...this.slots.keys()]) this.release(id);
    this.host?.remove();
    this.host = null;
    void this.audio?.close();
    this.audio = null;
  }

  // --- Per-frame work ---------------------------------------------------------

  private frame(): void {
    this.raf = null;
    const tl = this.deps.getTimeline();
    const running = this.playing && !this.starting;

    if (running) {
      const now = performance.now();
      const wall = this.originUs + (now - this.t0) * 1000;
      // Follow a playing source's own clock when there is one, so the picture, the sound and
      // the playhead agree; wall time only fills in when nothing is playing (gaps, stills).
      const master = this.masterTime(wall);
      if (master !== null) {
        this.originUs = master;
        this.t0 = now;
      }
      const t = master ?? wall;
      const end = timelineEnd(tl);
      if (t >= end) {
        this.timeUs = end;
        this.pause();
        this.deps.onEnded();
      } else {
        this.timeUs = t;
      }
    }

    const plan = planAt(tl, this.timeUs, undefined, this.deps.getStingers?.());
    this.reconcile(plan);
    const half = frameDuration(tl.fps) / 2e6;
    for (const seg of plan.active) this.syncActive(seg, half);
    for (const seg of plan.upcoming) this.syncUpcoming(seg);
    this.resync = false;

    this.draw(plan, tl);
    this.deps.onTick(this.timeUs, this.playing);

    if (this.playing || this.needsRedraw(plan)) this.requestFrame();
  }

  /**
   * Timeline time according to the master source: a playing audio-track clip if there is one,
   * else a playing video clip. Ignored if it disagrees wildly with the wall clock (that source
   * is the one that needs correcting) or hasn't advanced since the last frame (stalled).
   */
  private masterTime(wallUs: Us): Us | null {
    let best: { t: Us; audio: boolean; slot: Slot } | null = null;
    for (const slot of this.slots.values()) {
      const m = slot.media;
      const s = slot.seg;
      if (!m || m.paused || m.seeking || m.readyState < 3) continue;
      if (wallUs < s.start || wallUs >= s.end) continue;
      const t = s.start + (m.currentTime * 1e6 - s.srcStart) / speedOf(s.clip);
      if (Math.abs(t - wallUs) > MASTER_TOLERANCE_US) continue;
      const audio = s.clip.kind === 'audio';
      if (!best || (audio && !best.audio)) best = { t, audio, slot };
    }
    if (!best) return null;
    const last = this.masterLast;
    this.masterLast = { slot: best.slot, sec: best.slot.media!.currentTime };
    if (last?.slot === best.slot && last.sec === best.slot.media!.currentTime) return null;
    return best.t;
  }

  private syncActive(seg: Segment, halfFrameSec: number): void {
    const slot = this.slots.get(seg.clip.id);
    const media = slot?.media;
    if (!slot || !media || this.starting) return;
    const expected = sourceSeconds(seg, this.timeUs);
    const speed = speedOf(seg.clip);
    media.muted = false;
    if (slot.gain && this.audio) {
      slot.gain.gain.setTargetAtTime(
        gainAt(seg, this.timeUs),
        this.audio.currentTime,
        GAIN_SMOOTHING_SEC,
      );
    }

    if (this.playing) {
      if (this.resync) this.seekMedia(slot, expected);
      if (media.paused) {
        if (Math.abs(media.currentTime - expected) > 0.03) this.seekMedia(slot, expected);
        media.playbackRate = speed;
        media.play().catch(() => {});
        return;
      }
      this.correctDrift(slot, expected);
    } else {
      if (!media.paused) media.pause();
      // Aim mid-frame so the decoder can't round onto the neighbouring frame.
      const target = expected + halfFrameSec * speed;
      const d = syncDecision(media.currentTime, target, false);
      if (d.seekTo !== null) this.seekMedia(slot, d.seekTo);
    }
  }

  private syncUpcoming(seg: Segment): void {
    const slot = this.slots.get(seg.clip.id);
    const media = slot?.media;
    if (!slot || !media) return;
    media.muted = true;
    const early = this.playing && !this.starting ? earlyStartSeconds(seg, this.timeUs) : null;
    if (early !== null) {
      if (media.paused) {
        // Normally already parked here (see below), so this is just play() — no decode stall.
        if (Math.abs(media.currentTime - early) > 0.05) this.seekMedia(slot, early);
        media.playbackRate = speedOf(seg.clip);
        media.play().catch(() => {});
      } else {
        // Already rolling: correct play() start-up latency before the cut arrives.
        this.correctDrift(slot, sourceSeconds(seg, this.timeUs));
      }
      return;
    }
    if (!media.paused) media.pause();
    // Park where an early start would begin, so starting later needs no second seek.
    const head = parkSeconds(seg);
    if (!media.seeking && Math.abs(media.currentTime - head) > 0.05) this.seekMedia(slot, head);
  }

  /** Seeks on large drift; otherwise nudges the rate from the smoothed drift, in coarse steps. */
  private correctDrift(slot: Slot, expectedSec: number): void {
    const media = slot.media;
    if (!media || media.seeking) return;
    const reading = media.currentTime - expectedSec;
    slot.drift = smoothDrift(slot.drift, reading);
    const d = syncDecision(media.currentTime, expectedSec, true, slot.drift);
    if (d.seekTo !== null) {
      this.seekMedia(slot, d.seekTo);
      return;
    }
    // Only touch playbackRate when the step changes; each change costs an audio resync.
    const rate = Number((speedOf(slot.seg.clip) * d.rate).toFixed(3));
    if (media.playbackRate !== rate) media.playbackRate = rate;
  }

  private seekMedia(slot: Slot, sec: number): void {
    if (!slot.media) return;
    slot.drift = null; // readings before the seek no longer apply
    if (slot.media.seeking) slot.queued = sec;
    else slot.media.currentTime = sec;
  }

  private needsRedraw(plan: FramePlan): boolean {
    return plan.layers.some((seg) => {
      const s = this.slots.get(seg.clip.id);
      return !!s?.media && (s.media.seeking || s.media.readyState < 2);
    });
  }

  // --- Element pool -----------------------------------------------------------

  private urlFor(seg: Segment): string | null {
    return seg.clip.kind === 'title' ? null : this.deps.resolve(seg.clip.mediaId).url;
  }

  private reconcile(plan: FramePlan): void {
    const wanted = new Map<string, Segment>();
    for (const s of [...plan.active, ...plan.upcoming]) wanted.set(s.clip.id, s);

    for (const [id, slot] of this.slots) {
      const seg = wanted.get(id);
      if (!seg || seg.clip.mediaId !== slot.seg.clip.mediaId || this.urlFor(seg) !== slot.url) {
        this.release(id);
      } else {
        slot.seg = seg; // pick up edits (trim, move, speed, effects)
      }
    }
    for (const [id, seg] of wanted)
      if (!this.slots.has(id)) this.slots.set(id, this.createSlot(seg));
  }

  private createSlot(seg: Segment): Slot {
    const url = this.urlFor(seg);
    const slot: Slot = {
      seg,
      url,
      media: null,
      image: null,
      gain: null,
      source: null,
      queued: null,
      drift: null,
    };
    const { clip } = seg;
    if (!url) return slot;

    if (clip.kind === 'image') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => this.requestFrame();
      img.src = url;
      slot.image = img;
      return slot;
    }

    const media = document.createElement(clip.kind === 'audio' ? 'audio' : 'video');
    media.crossOrigin = 'anonymous';
    media.preload = 'auto';
    media.muted = true;
    media.preservesPitch = true;
    if (media instanceof HTMLVideoElement) media.playsInline = true;
    media.addEventListener('seeked', () => {
      if (slot.queued !== null && slot.media) {
        const t = slot.queued;
        slot.queued = null;
        slot.media.currentTime = t;
      }
      this.requestFrame();
    });
    media.addEventListener('loadeddata', () => this.requestFrame());
    media.addEventListener('error', () => {
      if (this.failed.has(url)) return;
      this.failed.add(url);
      this.deps.onSourceError(clip.mediaId);
    });
    media.src = url;
    // Chromium throttles frame updates (and currentTime) of media that isn't in the document,
    // which makes canvas playback choppy and drift readings stale. Keep them in a hidden host.
    this.mediaHost().appendChild(media);
    slot.media = media;

    // Route the element's sound through a gain node so envelopes can boost and ramp smoothly.
    this.audio ??= new AudioContext({ latencyHint: 'interactive' });
    slot.source = this.audio.createMediaElementSource(media);
    slot.gain = this.audio.createGain();
    slot.gain.gain.value = gainAt(seg, this.timeUs);
    slot.source.connect(slot.gain).connect(this.audio.destination);
    return slot;
  }

  private host: HTMLDivElement | null = null;

  private mediaHost(): HTMLDivElement {
    if (!this.host) {
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.dataset['role'] = 'playback-sources';
      // On-screen (so it counts as visible) but 1px, transparent and untouchable.
      Object.assign(host.style, {
        position: 'fixed',
        left: '0',
        top: '0',
        width: '1px',
        height: '1px',
        overflow: 'hidden',
        opacity: '0',
        pointerEvents: 'none',
      });
      document.body.appendChild(host);
      this.host = host;
    }
    return this.host;
  }

  private release(id: string): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    if (slot.media) {
      slot.media.pause();
      slot.media.removeAttribute('src');
      slot.media.load(); // frees the decoder
      slot.media.remove();
    }
    slot.source?.disconnect();
    slot.gain?.disconnect();
    this.slots.delete(id);
  }

  // --- Compositing ------------------------------------------------------------

  private draw(plan: FramePlan, tl: Timeline): void {
    const canvas = this.canvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { width: W, height: H } = canvas;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    for (const seg of plan.layers) {
      const { clip } = seg;
      const alpha = opacityAt(seg, this.timeUs);
      if (alpha <= 0) continue;
      const slot = this.slots.get(clip.id);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.filter = cssFilter(clip.color);

      if (clip.title?.block) {
        const { canvas: c, at } = blockPicture(clip.id, clip.title, tl.width, tl.height, () =>
          this.requestFrame(),
        );
        const [sx, sy] = [W / tl.width, H / tl.height];
        ctx.drawImage(c, at.x * sx, at.y * sy, at.w * sx, at.h * sy);
      } else if (clip.kind === 'title' && clip.title) {
        // Rendered at sequence size (same bitmap as the export), scaled to the preview.
        const banner = bannerDesign(clip.title);
        const picture = banner
          ? bannerCanvas(
              clip.title,
              tl.width,
              tl.height,
              this.timeUs - seg.start,
              seg.end - seg.start,
              logoImage(banner.brand, () => this.requestFrame()),
            )
          : textFxDef(clip.title)
            ? textFxCanvas(
                clip.title,
                tl.width,
                tl.height,
                this.timeUs - seg.start,
                seg.end - seg.start,
                tl.fps,
              )
            : titleCanvas(clip.title, tl.width, tl.height);
        ctx.drawImage(picture, 0, 0, W, H);
      } else if (!slot?.url) {
        ctx.restore();
        this.drawMessage(ctx, W, H, clip.name, this.deps.resolve(clip.mediaId).message);
        continue;
      } else {
        const img = slot.image;
        const video = slot.media instanceof HTMLVideoElement ? slot.media : null;
        const matte = !!clip.chromaKey && this.deps.getMatteClip?.() === clip.id;
        if (img?.complete && img.naturalWidth > 0) {
          const r = containRect(img.naturalWidth, img.naturalHeight, W, H);
          this.drawSource(ctx, img, r, clip.chromaKey, matte);
        } else if (video && video.readyState >= 2 && video.videoWidth > 0) {
          const r = containRect(video.videoWidth, video.videoHeight, W, H);
          this.drawSource(ctx, video, r, clip.chromaKey, matte);
        }
      }
      ctx.restore();
    }

    // Logo transitions go over everything, like the export.
    const spans = logoSpans(tl).filter((s) => s.start <= this.timeUs && this.timeUs < s.end);
    if (spans.length > 0) {
      for (const span of spans) {
        const brand = span.clip.logoBrand;
        const img = logoImage(fullLogo(brand), () => this.requestFrame());
        if (img) drawLogo(ctx, img, W, H, logoStateAt(logoProgress(span, this.timeUs)), brand);
      }
    }
  }

  /** Draws a picture into `r`, chroma-keyed first when the clip has a key. */
  private drawSource(
    ctx: CanvasRenderingContext2D,
    src: HTMLImageElement | HTMLVideoElement,
    r: { x: number; y: number; w: number; h: number },
    key: ChromaKey | undefined,
    matte: boolean,
  ): void {
    if (!key) {
      ctx.drawImage(src, r.x, r.y, r.w, r.h);
      return;
    }
    // Keyed at the size it's shown, like the export keys at the export size.
    const w = Math.max(1, Math.round(r.w));
    const h = Math.max(1, Math.round(r.h));
    const kctx = this.scratch(w, h);
    kctx.clearRect(0, 0, w, h);
    kctx.drawImage(src, 0, 0, w, h);
    const pixels = kctx.getImageData(0, 0, w, h);
    applyKey(pixels.data, key, matte);
    kctx.putImageData(pixels, 0, 0);
    if (matte) {
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
    }
    ctx.drawImage(this.keyCanvas!, 0, 0, w, h, r.x, r.y, r.w, r.h);
  }

  private scratch(w: number, h: number): CanvasRenderingContext2D {
    const c = (this.keyCanvas ??= document.createElement('canvas'));
    if (c.width < w) c.width = w;
    if (c.height < h) c.height = h;
    return c.getContext('2d', { willReadFrequently: true })!;
  }

  /**
   * The colour of a clip's own picture (unkeyed, uncorrected) at a point on the canvas,
   * averaged over a few pixels; null when the clip isn't showing there.
   */
  sampleColor(clipId: string, x: number, y: number): string | null {
    const canvas = this.canvas;
    const slot = this.slots.get(clipId);
    if (!canvas || !slot) return null;
    const img = slot.image?.complete && slot.image.naturalWidth > 0 ? slot.image : null;
    const video =
      slot.media instanceof HTMLVideoElement && slot.media.readyState >= 2 ? slot.media : null;
    const src = img ?? video;
    if (!src) return null;
    const sw = img ? img.naturalWidth : video!.videoWidth;
    const sh = img ? img.naturalHeight : video!.videoHeight;
    const r = containRect(sw, sh, canvas.width, canvas.height);
    if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) return null;
    const sx = ((x - r.x) / r.w) * sw;
    const sy = ((y - r.y) / r.h) * sh;
    const n = 5;
    const kctx = this.scratch(n, n);
    kctx.clearRect(0, 0, n, n);
    kctx.drawImage(src, sx - n / 2, sy - n / 2, n, n, 0, 0, n, n);
    const d = kctx.getImageData(0, 0, n, n).data;
    const sum = [0, 0, 0];
    let count = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      for (let c = 0; c < 3; c++) sum[c]! += d[i + c]!;
      count++;
    }
    if (count === 0) return null;
    return rgbToHex(sum[0]! / count, sum[1]! / count, sum[2]! / count);
  }

  private drawMessage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    name: string,
    msg: string,
  ) {
    ctx.fillStyle = '#1c1d22';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#8b8f98';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(H / 18)}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillText(name, W / 2, H / 2 - H / 30);
    ctx.font = `${Math.round(H / 26)}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillText(msg, W / 2, H / 2 + H / 30);
    ctx.textAlign = 'start';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
