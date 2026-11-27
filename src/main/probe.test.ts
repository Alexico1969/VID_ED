import { describe, expect, it } from 'vitest';
import { parseProbe, parseRational, type FfprobeOutput } from './probe';

const base = { id: 'abc', path: 'C:\\media\\x', name: 'x', sizeBytes: 1000 };

describe('parseRational', () => {
  it('parses valid rates and rejects zero/garbage', () => {
    expect(parseRational('30000/1001')).toEqual({ num: 30000, den: 1001 });
    expect(parseRational('25/1')).toEqual({ num: 25, den: 1 });
    expect(parseRational('0/0')).toBeNull();
    expect(parseRational('N/A')).toBeNull();
    expect(parseRational(undefined)).toBeNull();
  });
});

describe('parseProbe', () => {
  it('reads a phone MP4 with rotation, NTSC frame rate and audio', () => {
    const raw: FfprobeOutput = {
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'hevc',
          width: 1920,
          height: 1080,
          pix_fmt: 'yuv420p10le',
          r_frame_rate: '30/1',
          avg_frame_rate: '30000/1001',
          side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }],
        },
        {
          index: 1,
          codec_type: 'audio',
          codec_name: 'aac',
          sample_rate: '48000',
          channels: 2,
          channel_layout: 'stereo',
        },
      ],
      format: {
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        duration: '12.345678',
        bit_rate: '8000000',
      },
    };
    const info = parseProbe(raw, base);
    expect(info.kind).toBe('video');
    expect(info.durationUs).toBe(12_345_678);
    expect(info.bitRate).toBe(8_000_000);
    expect(info.video).toMatchObject({
      codec: 'hevc',
      rotation: 90,
      displayWidth: 1080,
      displayHeight: 1920,
      fps: { num: 30000, den: 1001 },
    });
    expect(info.audio).toEqual({
      codec: 'aac',
      sampleRate: 48000,
      channels: 2,
      channelLayout: 'stereo',
    });
  });

  it('honours the legacy rotate tag', () => {
    const info = parseProbe(
      {
        streams: [
          { index: 0, codec_type: 'video', width: 640, height: 480, tags: { rotate: '270' } },
        ],
        format: { format_name: 'mov,mp4', duration: '1' },
      },
      base,
    );
    expect(info.video).toMatchObject({ rotation: 270, displayWidth: 480, displayHeight: 640 });
  });

  it('treats MP3 cover art as audio, not video', () => {
    const info = parseProbe(
      {
        streams: [
          { index: 0, codec_type: 'audio', codec_name: 'mp3', sample_rate: '44100', channels: 2 },
          {
            index: 1,
            codec_type: 'video',
            codec_name: 'mjpeg',
            width: 500,
            height: 500,
            disposition: { attached_pic: 1 },
          },
        ],
        format: { format_name: 'mp3', duration: '180.5' },
      },
      base,
    );
    expect(info.kind).toBe('audio');
    expect(info.video).toBeNull();
    expect(info.durationUs).toBe(180_500_000);
  });

  it('detects still images and drops their duration and frame rate', () => {
    const info = parseProbe(
      {
        streams: [
          {
            index: 0,
            codec_type: 'video',
            codec_name: 'png',
            width: 800,
            height: 600,
            r_frame_rate: '25/1',
          },
        ],
        format: { format_name: 'png_pipe', duration: '0.04' },
      },
      base,
    );
    expect(info.kind).toBe('image');
    expect(info.durationUs).toBeNull();
    expect(info.video?.fps).toBeNull();
  });

  it('keeps animated GIFs as video', () => {
    const info = parseProbe(
      {
        streams: [{ index: 0, codec_type: 'video', codec_name: 'gif', width: 100, height: 100 }],
        format: { format_name: 'gif', duration: '2' },
      },
      base,
    );
    expect(info.kind).toBe('video');
  });

  it('rejects files with no audio or video', () => {
    expect(() =>
      parseProbe({ streams: [{ index: 0, codec_type: 'subtitle' }], format: {} }, base),
    ).toThrow(/No video or audio/);
    expect(() => parseProbe({}, base)).toThrow();
  });
});
