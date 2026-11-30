import { describe, expect, it } from 'vitest';
import { chaptersMetadata, gpuEncoderName, PRESETS, videoArgs } from './export';
import { parseProject, PROJECT_FORMAT, PROJECT_VERSION, serializeProject } from './project';
import { emptyTimeline } from './timeline';

describe('encoders', () => {
  it('maps presets to hardware encoder names, with none for ProRes', () => {
    expect(gpuEncoderName('h264', 'nvenc')).toBe('h264_nvenc');
    expect(gpuEncoderName('hevc', 'qsv')).toBe('hevc_qsv');
    expect(gpuEncoderName('prores', 'amf')).toBeNull();
    expect(gpuEncoderName('h264', 'software')).toBeNull();
  });

  it('uses quality-based settings per encoder, keeping hvc1 tagging for HEVC', () => {
    expect(videoArgs('h264')).toEqual(PRESETS.h264.video);
    expect(videoArgs('prores', 'nvenc')).toEqual(PRESETS.prores.video); // falls back
    const nv = videoArgs('hevc', 'nvenc').join(' ');
    expect(nv).toContain('-c:v hevc_nvenc');
    expect(nv).toContain('-cq 23');
    expect(nv).toContain('-tag:v hvc1');
    expect(videoArgs('h264', 'qsv').join(' ')).toContain('-global_quality 20');
    expect(videoArgs('h264', 'amf').join(' ')).toContain('-rc cqp');
  });
});

describe('chaptersMetadata', () => {
  it('turns markers into chapters that run to the next marker or the end', () => {
    const m = chaptersMetadata(
      [
        { t: 4_000_000, label: 'Part = 2; #b' },
        { t: 0, label: 'Intro' },
        { t: 99_000_000, label: 'past the end' },
      ],
      10_000_000,
    )!;
    expect(m.split('\n')).toEqual([
      ';FFMETADATA1',
      '[CHAPTER]',
      'TIMEBASE=1/1000000',
      'START=0',
      'END=4000000',
      'title=Intro',
      '[CHAPTER]',
      'TIMEBASE=1/1000000',
      'START=4000000',
      'END=10000000',
      'title=Part \\= 2\\; \\#b',
      '',
    ]);
    expect(chaptersMetadata([], 1)).toBeNull();
  });
});

describe('project format 3', () => {
  const base = () => ({
    format: PROJECT_FORMAT as typeof PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: '',
    timeline: { ...emptyTimeline(), markers: [{ id: 'm', t: 1000, label: 'A' }] },
    media: [],
    ui: { playheadUs: 0 },
  });

  it('keeps markers and upgrades v2 files', () => {
    expect(parseProject(serializeProject(base())).timeline.markers).toEqual([
      { id: 'm', t: 1000, label: 'A' },
    ]);
    expect(parseProject(JSON.stringify({ ...base(), version: 2 })).version).toBe(PROJECT_VERSION);
  });

  it('validates markers', () => {
    const bad = base();
    bad.timeline.markers = [{ id: 'm', t: -5, label: 'A' }];
    expect(() => parseProject(JSON.stringify(bad))).toThrow('timeline.markers[0].t');
  });
});
