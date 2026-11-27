import { describe, expect, it } from 'vitest';
import { frameTime } from '../lib/timecode';
import { AUDIO_STEP_SEC, PlayerController, type Clock, type MediaLike } from './controller';

/** Minimal HTMLMediaElement stand-in: seeks stay "in flight" until finishSeek(). */
class FakeMedia implements MediaLike {
  duration = Number.NaN;
  paused = true;
  seeking = false;
  error: { code: number } | null = null;
  playbackRate = 1;
  seeks: number[] = [];
  private time = 0;
  private listeners = new Map<string, Set<() => void>>();

  get currentTime() {
    return this.time;
  }
  set currentTime(t: number) {
    this.time = t;
    this.seeking = true;
    this.seeks.push(t);
  }
  async play() {
    this.paused = false;
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit('pause');
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
  loadMetadata(duration: number) {
    this.duration = duration;
    this.emit('loadedmetadata');
  }
  finishSeek() {
    this.seeking = false;
    this.emit('seeked');
  }
  /** Simulates playback advancing the clock. */
  advance(t: number) {
    this.time = t;
    this.emit('timeupdate');
  }
}

class ManualClock implements Clock {
  t = 0;
  private next = 1;
  private cbs = new Map<number, () => void>();
  now() {
    return this.t;
  }
  request(cb: () => void) {
    const h = this.next++;
    this.cbs.set(h, cb);
    return h;
  }
  cancel(h: number) {
    this.cbs.delete(h);
  }
  /** Advances time by `ms` and runs one animation frame. */
  frame(ms: number) {
    this.t += ms;
    const due = [...this.cbs.values()];
    this.cbs.clear();
    due.forEach((cb) => cb());
  }
  get pending() {
    return this.cbs.size;
  }
}

const fps25 = { num: 25, den: 1 };

function setup(opts: { fps?: typeof fps25 | null; duration?: number } = {}) {
  const el = new FakeMedia();
  const clock = new ManualClock();
  const duration = opts.duration ?? 10;
  const c = new PlayerController({
    fps: opts.fps === undefined ? fps25 : opts.fps,
    durationSec: duration,
    clock,
  });
  c.attach(el);
  el.loadMetadata(duration);
  return { el, clock, c };
}

describe('PlayerController', () => {
  it('becomes ready with the element duration', () => {
    const { c } = setup({ duration: 12.5 });
    expect(c.getSnapshot()).toMatchObject({ ready: true, durationSec: 12.5, rate: 0 });
  });

  it('plays, tracks time each frame and pauses', () => {
    const { el, clock, c } = setup();
    c.togglePlay();
    expect(el.paused).toBe(false);
    expect(c.getSnapshot().rate).toBe(1);

    el.advance(1.25);
    clock.frame(16);
    expect(c.getSnapshot().timeSec).toBe(1.25);

    c.togglePlay();
    expect(el.paused).toBe(true);
    expect(c.getSnapshot().rate).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('shuttles forward through playbackRate', () => {
    const { el, c } = setup();
    c.shuttle('l');
    c.shuttle('l');
    c.shuttle('l');
    expect(el.playbackRate).toBe(4);
    expect(c.getSnapshot().rate).toBe(4);
    c.shuttle('k');
    expect(el.paused).toBe(true);
    expect(c.getSnapshot().rate).toBe(0);
  });

  it('plays in reverse by seeking backwards with wall-clock time', () => {
    const { el, clock, c } = setup();
    c.seek(5);
    el.finishSeek();
    c.shuttle('j');
    c.shuttle('j'); // -2x
    expect(el.paused).toBe(true);
    clock.frame(500); // 0.5 s at -2x = -1 s
    expect(c.getSnapshot().timeSec).toBeCloseTo(4);
    el.finishSeek();
    clock.frame(500);
    expect(c.getSnapshot().timeSec).toBeCloseTo(3);
  });

  it('stops reverse playback at the start', () => {
    const { el, clock, c } = setup();
    c.seek(0.3);
    el.finishSeek();
    c.shuttle('j');
    clock.frame(1000);
    expect(c.getSnapshot()).toMatchObject({ timeSec: 0, rate: 0 });
    expect(clock.pending).toBe(0);
  });

  it('coalesces rapid seeks into the latest target', () => {
    const { el, c } = setup();
    c.seek(1);
    c.seek(2);
    c.seek(3);
    c.seek(4);
    expect(el.seeks).toEqual([1]); // the rest wait for the first to finish
    expect(c.getSnapshot().timeSec).toBe(4); // UI shows the latest target immediately
    el.finishSeek();
    expect(el.seeks).toEqual([1, 4]);
    el.finishSeek();
    expect(c.getSnapshot().timeSec).toBe(4);
    expect(el.seeks).toEqual([1, 4]);
  });

  it('ignores timeupdate while a seek is pending', () => {
    const { el, c } = setup();
    c.seek(6);
    el.advance(0.2); // stale event from before the seek
    expect(c.getSnapshot().timeSec).toBe(6);
  });

  it('clamps seeks to the clip', () => {
    const { c } = setup({ duration: 10 });
    c.seek(-3);
    expect(c.getSnapshot().timeSec).toBe(0);
    c.seek(99);
    expect(c.getSnapshot().timeSec).toBe(10);
  });

  it('steps exactly one frame, landing mid-frame', () => {
    const { el, c } = setup();
    c.stepFrames(1);
    expect(el.seeks.at(-1)).toBeCloseTo(frameTime(1, fps25));
    el.finishSeek();
    c.stepFrames(10);
    expect(el.seeks.at(-1)).toBeCloseTo(frameTime(11, fps25));
    el.finishSeek();
    c.stepFrames(-20);
    expect(el.seeks.at(-1)).toBeCloseTo(frameTime(0, fps25));
  });

  it('steps from the pending seek target, so held arrow keys keep counting', () => {
    const { el, c } = setup();
    c.stepFrames(1);
    c.stepFrames(1);
    c.stepFrames(1); // first seek still in flight
    el.finishSeek();
    expect(el.seeks.at(-1)).toBeCloseTo(frameTime(3, fps25));
  });

  it('stops at the last frame and pauses when stepping', () => {
    const { el, c } = setup({ duration: 2 }); // 50 frames: 0..49
    c.togglePlay();
    c.stepFrames(500);
    expect(c.getSnapshot().rate).toBe(0);
    expect(el.seeks.at(-1)).toBeCloseTo(frameTime(49, fps25));
    el.finishSeek();
    c.seekToEnd();
    expect(el.seeks.at(-1)).toBeCloseTo(frameTime(49, fps25));
  });

  it('steps audio-only media in fixed increments', () => {
    const { el, c } = setup({ fps: null });
    c.stepFrames(3);
    expect(el.seeks.at(-1)).toBeCloseTo(3 * AUDIO_STEP_SEC);
  });

  it('restarts from the top when play is pressed at the end', () => {
    const { el, c } = setup({ duration: 4 });
    c.seek(4);
    el.finishSeek();
    c.togglePlay();
    expect(el.seeks.at(-1)).toBe(0);
    expect(c.getSnapshot().rate).toBe(1);
  });

  it('restarts when play is pressed on the last frame (after End)', () => {
    const { el, c } = setup({ duration: 4 });
    c.seekToEnd(); // lands mid-way through the last frame, before the duration
    el.finishSeek();
    c.shuttle('l');
    expect(el.seeks.at(-1)).toBe(0);
    expect(c.getSnapshot()).toMatchObject({ rate: 1, timeSec: 0 });
  });

  it('resets to paused when the file ends', () => {
    const { el, clock, c } = setup();
    c.togglePlay();
    el.advance(10);
    el.paused = true;
    el.emit('ended');
    expect(c.getSnapshot()).toMatchObject({ rate: 0, timeSec: 10 });
    expect(clock.pending).toBe(0);
  });

  it('reports decode errors and refuses to play', () => {
    const { el, c } = setup();
    el.error = { code: 4 };
    el.emit('error');
    expect(c.getSnapshot().errorCode).toBe(4);
    c.togglePlay();
    expect(c.getSnapshot().rate).toBe(0);
    expect(el.paused).toBe(true);
  });

  it('detaches cleanly', () => {
    const { el, clock, c } = setup();
    c.togglePlay();
    c.detach();
    expect(el.paused).toBe(true);
    expect(clock.pending).toBe(0);
    el.advance(3); // events after detach are ignored
    expect(c.getSnapshot().timeSec).toBe(0);
  });

  it('only notifies subscribers on real changes', () => {
    const { el, c } = setup();
    let calls = 0;
    c.subscribe(() => calls++);
    el.advance(1);
    el.advance(1);
    expect(calls).toBe(1);
  });
});
