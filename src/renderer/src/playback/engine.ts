import type { Clip, Timeline, Us } from '@shared/timeline';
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
  clip: Clip;
  url: string | null;
  media: MediaEl | null;
  image: HTMLImageElement | null;
  /** Smoothed drift (seconds) while playing; null right after a seek. */
  drift: number | null;
  /** Seek requested while another seek was running. */
  queued: number | null;
}

/** How long play() waits for sources to start before the clock runs anyway. */
const START_TIMEOUT_MS = 500;
/** A would-be master source further than this from the wall clock is not trusted. */
const MASTER_TOLERANCE_US = 150_000;

/**
 * Plays a timeline: one pooled media element per clip near the playhead, all slaved to a shared
 * clock, composited onto a canvas each frame (top video track on top). Audio comes straight from
 * the elements, so a video clip's own sound is always in sync with its picture.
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

    // Cue every active clip at its exact source time and wait (briefly) for them to roll,
    // so play() latency doesn't put the sources behind the clock from the first frame.
    const plan = planAt(tl, this.timeUs);
    this.reconcile(plan);
    const starts = plan.active.map((clip) => {
      const media = this.slots.get(clip.id)?.media;
      if (!media) return Promise.resolve();
      media.currentTime = sourceSeconds(clip, this.timeUs);
      media.muted = false;
      media.playbackRate = 1;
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

    const plan = planAt(tl, this.timeUs);
    this.reconcile(plan);
    const half = frameDuration(tl.fps) / 2e6;
    for (const clip of plan.active) this.syncActive(clip, half);
    for (const clip of plan.upcoming) this.syncUpcoming(clip);
    this.resync = false;

    this.draw(plan);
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
      const c = slot.clip;
      if (!m || m.paused || m.seeking || m.readyState < 3) continue;
      if (wallUs < c.start || wallUs >= c.start + c.duration) continue;
      const t = c.start + (m.currentTime * 1e6 - c.in);
      if (Math.abs(t - wallUs) > MASTER_TOLERANCE_US) continue;
      const audio = c.kind === 'audio';
      if (!best || (audio && !best.audio)) best = { t, audio, slot };
    }
    if (!best) return null;
    const last = this.masterLast;
    this.masterLast = { slot: best.slot, sec: best.slot.media!.currentTime };
    if (last?.slot === best.slot && last.sec === best.slot.media!.currentTime) return null;
    return best.t;
  }

  private syncActive(clip: Clip, halfFrameSec: number): void {
    const media = this.slots.get(clip.id)?.media;
    if (!media || this.starting) return;
    const expected = sourceSeconds(clip, this.timeUs);
    media.muted = false;

    if (this.playing) {
      if (this.resync) this.seekMedia(clip.id, expected);
      if (media.paused) {
        if (Math.abs(media.currentTime - expected) > 0.03) this.seekMedia(clip.id, expected);
        media.playbackRate = 1;
        media.play().catch(() => {});
        return;
      }
      this.correctDrift(clip.id, expected);
    } else {
      if (!media.paused) media.pause();
      // Aim mid-frame so the decoder can't round onto the neighbouring frame.
      const target = expected + halfFrameSec;
      const d = syncDecision(media.currentTime, target, false);
      if (d.seekTo !== null) this.seekMedia(clip.id, d.seekTo);
    }
  }

  private syncUpcoming(clip: Clip): void {
    const media = this.slots.get(clip.id)?.media;
    if (!media) return;
    media.muted = true;
    const early = this.playing && !this.starting ? earlyStartSeconds(clip, this.timeUs) : null;
    if (early !== null) {
      if (media.paused) {
        // Normally already parked here (see below), so this is just play() — no decode stall.
        if (Math.abs(media.currentTime - early) > 0.05) this.seekMedia(clip.id, early);
        media.playbackRate = 1;
        media.play().catch(() => {});
      } else {
        // Already rolling: correct play() start-up latency before the cut arrives.
        this.correctDrift(clip.id, sourceSeconds(clip, this.timeUs));
      }
      return;
    }
    if (!media.paused) media.pause();
    // Park where an early start would begin, so starting later needs no second seek.
    const head = parkSeconds(clip);
    if (!media.seeking && Math.abs(media.currentTime - head) > 0.05) this.seekMedia(clip.id, head);
  }

  /** Seeks on large drift; otherwise nudges the rate from the smoothed drift, in coarse steps. */
  private correctDrift(clipId: string, expectedSec: number): void {
    const slot = this.slots.get(clipId);
    const media = slot?.media;
    if (!slot || !media || media.seeking) return;
    const reading = media.currentTime - expectedSec;
    slot.drift = smoothDrift(slot.drift, reading);
    const d = syncDecision(media.currentTime, expectedSec, true, slot.drift);
    if (d.seekTo !== null) {
      this.seekMedia(clipId, d.seekTo);
      return;
    }
    // Only touch playbackRate when the step changes; each change costs an audio resync.
    if (media.playbackRate !== d.rate) media.playbackRate = d.rate;
  }

  private seekMedia(clipId: string, sec: number): void {
    const slot = this.slots.get(clipId);
    if (!slot?.media) return;
    slot.drift = null; // readings before the seek no longer apply
    if (slot.media.seeking) slot.queued = sec;
    else slot.media.currentTime = sec;
  }

  private needsRedraw(plan: FramePlan): boolean {
    return plan.layers.some((c) => {
      const s = this.slots.get(c.id);
      return !!s?.media && (s.media.seeking || s.media.readyState < 2);
    });
  }

  // --- Element pool -----------------------------------------------------------

  private reconcile(plan: FramePlan): void {
    const wanted = new Map<string, Clip>();
    for (const c of [...plan.active, ...plan.upcoming]) wanted.set(c.id, c);

    for (const [id, slot] of this.slots) {
      const clip = wanted.get(id);
      if (
        !clip ||
        clip.mediaId !== slot.clip.mediaId ||
        this.deps.resolve(clip.mediaId).url !== slot.url
      ) {
        this.release(id);
      } else {
        slot.clip = clip; // pick up edits (trim, move)
      }
    }
    for (const [id, clip] of wanted)
      if (!this.slots.has(id)) this.slots.set(id, this.createSlot(clip));
  }

  private createSlot(clip: Clip): Slot {
    const { url } = this.deps.resolve(clip.mediaId);
    const slot: Slot = { clip, url, media: null, image: null, queued: null, drift: null };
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
    this.slots.delete(id);
  }

  // --- Compositing ------------------------------------------------------------

  private draw(plan: FramePlan): void {
    const canvas = this.canvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { width: W, height: H } = canvas;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    for (const clip of plan.layers) {
      const slot = this.slots.get(clip.id);
      if (!slot?.url) {
        this.drawMessage(ctx, W, H, clip.name, this.deps.resolve(clip.mediaId).message);
        continue;
      }
      const img = slot.image;
      const video = slot.media instanceof HTMLVideoElement ? slot.media : null;
      if (img?.complete && img.naturalWidth > 0) {
        const r = containRect(img.naturalWidth, img.naturalHeight, W, H);
        ctx.drawImage(img, r.x, r.y, r.w, r.h);
      } else if (video && video.readyState >= 2 && video.videoWidth > 0) {
        const r = containRect(video.videoWidth, video.videoHeight, W, H);
        ctx.drawImage(video, r.x, r.y, r.w, r.h);
      }
    }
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
