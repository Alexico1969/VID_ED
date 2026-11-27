import { describe, expect, it } from 'vitest';
import type { AudioStreamInfo, VideoStreamInfo } from './media';
import { proxyReason } from './proxy';

const v = (over: Partial<VideoStreamInfo> = {}): VideoStreamInfo => ({
  codec: 'h264',
  width: 1920,
  height: 1080,
  displayWidth: 1920,
  displayHeight: 1080,
  rotation: 0,
  fps: { num: 25, den: 1 },
  pixFmt: 'yuv420p',
  ...over,
});
const a = (codec: string): AudioStreamInfo => ({
  codec,
  sampleRate: 48000,
  channels: 2,
  channelLayout: null,
});
const mp4 = 'mov,mp4,m4a,3gp,3g2,mj2';

describe('proxyReason', () => {
  it('plays common web-friendly files directly', () => {
    expect(proxyReason({ kind: 'video', container: mp4, video: v(), audio: a('aac') })).toBeNull();
    expect(
      proxyReason({
        kind: 'video',
        container: 'matroska,webm',
        video: v({ codec: 'vp9' }),
        audio: a('opus'),
      }),
    ).toBeNull();
    expect(
      proxyReason({ kind: 'audio', container: 'wav', video: null, audio: a('pcm_s16le') }),
    ).toBeNull();
    expect(
      proxyReason({ kind: 'audio', container: 'mp3', video: null, audio: a('mp3') }),
    ).toBeNull();
    // Portrait 1080×1920 is the same pixel count as 1080p.
    expect(
      proxyReason({
        kind: 'video',
        container: mp4,
        video: v({ displayWidth: 1080, displayHeight: 1920 }),
        audio: null,
      }),
    ).toBeNull();
  });

  it('flags codecs, pixel formats and containers Chromium cannot play', () => {
    expect(
      proxyReason({ kind: 'video', container: mp4, video: v({ codec: 'prores' }), audio: null }),
    ).toMatch(/ProRes/);
    expect(
      proxyReason({ kind: 'video', container: mp4, video: v({ codec: 'hevc' }), audio: null }),
    ).toMatch(/HEVC/);
    expect(
      proxyReason({
        kind: 'video',
        container: mp4,
        video: v({ pixFmt: 'yuv422p10le' }),
        audio: null,
      }),
    ).toMatch(/yuv422p10le/);
    expect(proxyReason({ kind: 'video', container: 'avi', video: v(), audio: null })).toMatch(
      /avi files/,
    );
    expect(
      proxyReason({ kind: 'video', container: 'gif', video: v({ codec: 'gif' }), audio: null }),
    ).toMatch(/gif|GIF/);
    expect(
      proxyReason({ kind: 'audio', container: 'asf', video: null, audio: a('wmav2') }),
    ).toMatch(/asf/);
  });

  it('flags PCM outside WAV and unsupported audio codecs', () => {
    expect(
      proxyReason({ kind: 'video', container: mp4, video: v(), audio: a('pcm_s16le') }),
    ).toMatch(/pcm_s16le audio/);
    expect(proxyReason({ kind: 'video', container: mp4, video: v(), audio: a('ac3') })).toMatch(
      /ac3 audio/,
    );
  });

  it('proxies sources above 1080p', () => {
    expect(
      proxyReason({
        kind: 'video',
        container: mp4,
        video: v({ displayWidth: 3840, displayHeight: 2160 }),
        audio: null,
      }),
    ).toMatch(/3840×2160/);
  });

  it('never proxies stills', () => {
    expect(
      proxyReason({
        kind: 'image',
        container: 'png_pipe',
        video: v({ codec: 'png' }),
        audio: null,
      }),
    ).toBeNull();
  });
});
