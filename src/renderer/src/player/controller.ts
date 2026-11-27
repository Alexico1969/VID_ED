import type { Rational } from '@shared/media';
import {
  frameAt,
  frameTime,
  lastFrameIndex,
  nextShuttleRate,
  type ShuttleKey,
} from '../lib/timecode';

/** The parts of HTMLMediaElement the controller uses (lets tests use a fake). */
export interface MediaLike {
  currentTime: number;
  playbackRate: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  readonly error: { code: number } | null;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface Clock {
  now(): number;
  request(cb: () => void): number;
  cancel(handle: number): void;
}

const browserClock: Clock = {
  now: () => performance.now(),
  request: (cb) => requestAnimationFrame(cb),
  cancel: (h) => cancelAnimationFrame(h),
};

export interface PlayerSnapshot {
  /** Time on screen, in seconds. While a seek is in flight this is the seek target. */
  timeSec: number;
  durationSec: number;
  /** 0 = paused, 1 = normal, 2/4/8 = fast forward, negative = reverse. */
  rate: number;
  ready: boolean;
  /** MediaError code (1 aborted, 2 network, 3 decode, 4 unsupported), or null. */
  errorCode: number | null;
}

export interface PlayerOptions {
  /** Needed for frame stepping; audio-only media steps in AUDIO_STEP_SEC instead. */
  fps: Rational | null;
  /** Fallback until the element reports its own duration. */
  durationSec: number | null;
  clock?: Clock;
}

export const AUDIO_STEP_SEC = 0.1;

/**
 * Drives a media element for a source viewer: play/pause, J/K/L shuttle (including reverse,
 * which the element can't do natively), frame stepping and coalesced seeking for smooth scrubbing.
 */
export class PlayerController {
  private el: MediaLike | null = null;
  private snap: PlayerSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly clock: Clock;
  /** Latest requested seek; shown as the current time until it lands. */
  private target: number | null = null;
  /** A seek requested while another was still running; applied when that one finishes. */
  private queued: number | null = null;
  private loop: number | null = null;
  private lastTick = 0;
  private readonly handlers: Record<string, () => void>;

  constructor(private readonly opts: PlayerOptions) {
    this.clock = opts.clock ?? browserClock;
    this.snap = {
      timeSec: 0,
      durationSec: opts.durationSec ?? 0,
      rate: 0,
      ready: false,
      errorCode: null,
    };
    this.handlers = {
      loadedmetadata: () => this.onMetadata(),
      durationchange: () => this.onMetadata(),
      seeked: () => this.onSeeked(),
      timeupdate: () => {
        if (this.target === null && this.el) this.update({ timeSec: this.el.currentTime });
      },
      ended: () => this.stop(),
      pause: () => {
        // Forward playback stopping on its own (end of file, OS media keys).
        if (this.snap.rate > 0) this.stop();
      },
      error: () => this.update({ errorCode: this.el?.error?.code ?? 4, rate: 0 }),
    };
  }

  // --- React integration -------------------------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): PlayerSnapshot => this.snap;

  attach(el: MediaLike): void {
    this.detach();
    this.el = el;
    for (const [type, fn] of Object.entries(this.handlers)) el.addEventListener(type, fn);
    if (Number.isFinite(el.duration) && el.duration > 0) this.onMetadata();
    if (el.error) this.handlers['error']!();
  }

  detach(): void {
    this.stopLoop();
    if (!this.el) return;
    for (const [type, fn] of Object.entries(this.handlers)) this.el.removeEventListener(type, fn);
    this.el.pause();
    this.el = null;
  }

  // --- Transport ---------------------------------------------------------

  togglePlay(): void {
    if (this.snap.rate !== 0) this.pause();
    else this.setRate(1);
  }

  pause(): void {
    this.setRate(0);
  }

  shuttle(key: ShuttleKey): void {
    this.setRate(nextShuttleRate(this.snap.rate, key));
  }

  /** Steps `n` frames (negative = back), pausing playback. */
  stepFrames(n: number): void {
    this.pause();
    const now = this.currentTime();
    const { fps } = this.opts;
    if (!fps) {
      this.seek(now + n * AUDIO_STEP_SEC);
      return;
    }
    const last = lastFrameIndex(this.snap.durationSec, fps);
    const frame = Math.min(last, Math.max(0, frameAt(now, fps) + n));
    this.seek(frameTime(frame, fps));
  }

  seekToStart(): void {
    this.seek(0);
  }

  seekToEnd(): void {
    this.pause();
    const { fps } = this.opts;
    const d = this.snap.durationSec;
    this.seek(fps ? frameTime(lastFrameIndex(d, fps), fps) : d);
  }

  /** Seeks to `sec`, clamped to the clip. Rapid calls (scrubbing) collapse to the latest one. */
  seek(sec: number): void {
    const t = this.clamp(sec);
    this.target = t;
    this.update({ timeSec: t });
    const el = this.el;
    if (!el) return;
    if (el.seeking) this.queued = t;
    else el.currentTime = t;
  }

  // --- Internals ---------------------------------------------------------

  private setRate(rate: number): void {
    const el = this.el;
    this.stopLoop();
    if (!el || this.snap.errorCode !== null) {
      this.update({ rate: 0 });
      return;
    }

    if (rate > 0) {
      // Restart from the top when play is pressed on the last frame.
      if (this.atEnd()) this.seek(0);
      el.playbackRate = rate;
      this.update({ rate });
      el.play().catch(() => {
        if (this.snap.rate > 0) this.update({ rate: 0 });
      });
    } else {
      el.pause();
      this.update({ rate });
    }
    if (rate !== 0) this.startLoop();
  }

  private stop(): void {
    this.stopLoop();
    this.update({ rate: 0, timeSec: this.el?.currentTime ?? this.snap.timeSec });
  }

  private startLoop(): void {
    this.lastTick = this.clock.now();
    const tick = () => {
      this.loop = this.clock.request(tick);
      this.onTick();
    };
    this.loop = this.clock.request(tick);
  }

  private stopLoop(): void {
    if (this.loop !== null) this.clock.cancel(this.loop);
    this.loop = null;
  }

  private onTick(): void {
    const el = this.el;
    if (!el) return;
    const now = this.clock.now();
    const dt = (now - this.lastTick) / 1000;
    this.lastTick = now;
    const { rate } = this.snap;

    if (rate > 0) {
      // Poll at display rate; timeupdate alone only fires ~4 times a second.
      if (this.target === null) this.update({ timeSec: el.currentTime });
    } else if (rate < 0) {
      // Reverse: step the playhead back by wall-clock time and seek there.
      const next = this.currentTime() + dt * rate;
      if (next <= 0) {
        this.seek(0);
        this.stop();
        this.update({ timeSec: 0 });
      } else {
        this.seek(next);
      }
    }
  }

  private onSeeked(): void {
    const el = this.el;
    if (!el) return;
    if (this.queued !== null) {
      const t = this.queued;
      this.queued = null;
      el.currentTime = t;
      return;
    }
    this.target = null;
    this.update({ timeSec: el.currentTime });
  }

  private onMetadata(): void {
    const d = this.el?.duration;
    const durationSec = d !== undefined && Number.isFinite(d) && d > 0 ? d : this.snap.durationSec;
    this.update({ ready: true, durationSec });
  }

  private atEnd(): boolean {
    const t = this.currentTime();
    const d = this.snap.durationSec;
    const { fps } = this.opts;
    if (d <= 0) return false;
    return fps ? frameAt(t, fps) >= lastFrameIndex(d, fps) : t >= d - 1e-3;
  }

  private currentTime(): number {
    return this.target ?? this.snap.timeSec;
  }

  private clamp(sec: number): number {
    const max = this.snap.durationSec > 0 ? this.snap.durationSec : Number.POSITIVE_INFINITY;
    return Math.min(max, Math.max(0, Number.isFinite(sec) ? sec : 0));
  }

  private update(changes: Partial<PlayerSnapshot>): void {
    const next = { ...this.snap, ...changes };
    const keys = Object.keys(changes) as Array<keyof PlayerSnapshot>;
    if (keys.every((k) => next[k] === this.snap[k])) return;
    this.snap = next;
    for (const fn of this.listeners) fn();
  }
}
