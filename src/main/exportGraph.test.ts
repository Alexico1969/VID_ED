import { describe, expect, it } from 'vitest';
import type { ExportRequest } from '@shared/export';
import type { MediaInfo } from '@shared/media';
import { emptyTimeline, type Clip } from '@shared/timeline';
import { buildExport, EXPORT_SAMPLE_RATE } from './exportGraph';

const S = 1_000_000;

const media: Record<string, Partial<MediaInfo>> = {
  vid: { path: 'C:\\v.mp4', video: {} as MediaInfo['video'], audio: {} as MediaInfo['audio'] },
  mute: { path: 'C:\\mute.mp4', video: {} as MediaInfo['video'], audio: null },
  wav: { path: 'C:\\a.wav', video: null, audio: {} as MediaInfo['audio'] },
  png: { path: 'C:\\p.png', video: {} as MediaInfo['video'], audio: null },
  st: {
    path: 'C:\\stinger.webm',
    video: {} as MediaInfo['video'],
    audio: {} as MediaInfo['audio'],
  },
};
const lookup = (id: string) => media[id] as MediaInfo | undefined;

function clip(
  id: string,
  mediaId: string,
  trackId: string,
  start: number,
  dur: number,
  inS = 0,
): Clip {
  return {
    id,
    trackId,
    mediaId,
    name: id,
    kind: mediaId === 'png' ? 'image' : mediaId === 'wav' ? 'audio' : 'video',
    start: start * S,
    duration: dur * S,
    in: inS * S,
    sourceDuration: mediaId === 'png' ? null : 10 * S,
  };
}

function request(clips: Clip[], over: Partial<ExportRequest> = {}): ExportRequest {
  return {
    timeline: { ...emptyTimeline(), fps: { num: 30000, den: 1001 }, clips },
    presetId: 'h264',
    width: 1920,
    height: 1080,
    outputPath: 'C:\\out.mp4',
    ...over,
  };
}

const build = (req: ExportRequest) => buildExport(req, lookup, 'G:\\graph.txt', 'C:\\out.mp4.part');

describe('buildExport', () => {
  const clips = [
    clip('top', 'png', 'v2', 1, 2),
    clip('a', 'vid', 'v1', 0, 2, 5),
    clip('b', 'mute', 'v1', 2, 1.5),
    clip('voice', 'wav', 'a1', 0.5, 3),
  ];
  const plan = build(request(clips));

  it('opens each clip as its own trimmed input', () => {
    const s = plan.args.join(' ');
    expect(s).toContain('-ss 5.000000 -t 2.000000 -i C:\\v.mp4');
    expect(s).toContain('-ss 0.000000 -t 1.500000 -i C:\\mute.mp4');
    expect(s).toContain('-loop 1 -framerate 30000/1001 -t 2.000000 -i C:\\p.png');
    expect(s).toContain('-ss 0.000000 -t 3.000000 -i C:\\a.wav');
    expect(plan.args.filter((a) => a === '-i')).toHaveLength(4);
  });

  it('composites V1 before V2 onto a black base of the export size and rate', () => {
    expect(plan.graph).toContain('color=c=black:s=1920x1080:r=30000/1001:d=3.500000');
    const order = [...plan.graph.matchAll(/\[(\d+):v:0\]/g)].map((m) => Number(m[1]));
    // Inputs: 0 = a (V1), 1 = b (V1), 2 = top (V2) — V1 layers come first.
    expect(order).toEqual([0, 1, 2]);
    expect(plan.graph).toContain('setpts=PTS+1.000000/TB'); // top starts at 1 s
    expect(plan.graph).toContain('overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass');
    expect(plan.graph).toMatch(/\[o2\]null\[vout\]/);
  });

  it('mixes audio from video clips and audio clips, delayed sample-accurately', () => {
    expect(plan.graph).toContain('[0:a:0]'); // a.mp4's own sound
    expect(plan.graph).not.toContain('[1:a:0]'); // mute.mp4 has none
    expect(plan.graph).toContain(`adelay=delays=${0.5 * EXPORT_SAMPLE_RATE}S:all=1`);
    expect(plan.graph).toContain('amix=inputs=3:duration=first:normalize=0');
    expect(plan.graph).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=3.500000');
  });

  it('applies the preset and writes through the filter-graph file', () => {
    const s = plan.args.join(' ');
    expect(s).toContain('-/filter_complex G:\\graph.txt');
    expect(s).toContain('-map [vout] -map [aout]');
    expect(s).toContain('-c:v libx264');
    expect(s).toContain('-t 3.500000 -f mp4');
    expect(plan.args.at(-1)).toBe('C:\\out.mp4.part');
    expect(plan.durationUs).toBe(3.5 * S);

    const prores = build(request(clips, { presetId: 'prores' })).args.join(' ');
    expect(prores).toContain('-c:v prores_ks');
    expect(prores).toContain('-c:a pcm_s16le');
    expect(prores).toContain('-f mov');
  });

  it('still produces silence for a video-only timeline', () => {
    const p = build(request([clip('b', 'mute', 'v1', 0, 1)]));
    expect(p.graph).toContain('[silence]amix=inputs=1');
  });

  it('rejects bad requests with readable errors', () => {
    expect(() => build(request([]))).toThrow('The timeline is empty');
    expect(() => build(request(clips, { width: 1921 }))).toThrow(/even/);
    expect(() => build(request(clips, { width: 8, height: 8 }))).toThrow(/16×16/);
    expect(() => build(request([clip('x', 'missing', 'v1', 0, 1)]))).toThrow('Media offline: x');
    expect(() => build(request(clips, { presetId: 'gif' as never }))).toThrow(
      /Unknown export preset/,
    );
  });
});

describe('buildExport effects', () => {
  const one = (extra: Partial<Clip>, mediaId = 'vid'): ExportRequest =>
    request([{ ...clip('a', mediaId, 'v1', 1, 2, 4), ...extra }]);

  it('reads speed × duration of source and retimes video and audio', () => {
    const p = build(one({ speed: 2 }));
    expect(p.args.join(' ')).toContain('-ss 4.000000 -t 4.000000 -i C:\\v.mp4');
    expect(p.graph).toContain('setpts=(PTS-STARTPTS)/2.000000');
    expect(p.graph).toContain('atempo=2');
  });

  it('applies colour, fades and the volume envelope', () => {
    const p = build(
      one({
        color: { brightness: 0.5, contrast: 1, saturation: 1 },
        fadeInUs: 500_000,
        fadeOutUs: 250_000,
        keyframes: [
          { t: 0, db: 0 },
          { t: S, db: -12 },
        ],
      }),
    );
    expect(p.graph).toContain('format=rgba,colorchannelmixer=rr=0.500000');
    expect(p.graph).toContain('fade=t=in:st=0:d=0.500000:alpha=1');
    expect(p.graph).toContain('fade=t=out:st=1.750000:d=0.250000:alpha=1');
    expect(p.graph).toContain('afade=t=in:st=0:d=0.500000');
    expect(p.graph).toMatch(/volume=eval=frame:volume='if\(/);
  });

  it('keys before colour correction, and leaves alpha for the overlay', () => {
    const p = build(
      one({
        chromaKey: { color: '#00b140', similarity: 0.25, blend: 0.08, spill: 0.5 },
        color: { brightness: 0.5, contrast: 1, saturation: 1 },
      }),
    );
    const chain = p.graph.split(';\n').find((l) => l.startsWith('[0:v:0]'))!;
    const key = chain.indexOf('colorkey=color=0x00b140:similarity=0.250000:blend=0.080000');
    expect(key).toBeGreaterThan(chain.indexOf('scale='));
    expect(chain.indexOf('despill=type=green')).toBeGreaterThan(key);
    expect(chain.indexOf('colorchannelmixer')).toBeGreaterThan(key);
    expect(chain).not.toContain('gbrp');
  });

  it('extends both sides of a crossfade', () => {
    const p = build(
      request([
        clip('a', 'vid', 'v1', 0, 2, 1),
        { ...clip('b', 'mute', 'v1', 2, 2, 3), transitionInUs: S },
      ]),
    );
    const s = p.args.join(' ');
    expect(s).toContain('-ss 1.000000 -t 2.500000 -i C:\\v.mp4'); // a runs 0.5 s past its end
    expect(s).toContain('-ss 2.500000 -t 2.500000 -i C:\\mute.mp4'); // b starts 0.5 s early
    expect(p.graph).toContain('setpts=PTS+1.500000/TB');
    expect(p.graph).toContain('fade=t=in:st=0:d=1.000000:alpha=1');
  });

  it('feeds titles from rendered PNGs', () => {
    const req = request([
      { ...clip('t', 'none', 'v2', 0, 1), kind: 'title', mediaId: '', sourceDuration: null },
    ]);
    const p = buildExport(req, lookup, 'g', 'o', (id) =>
      id === 't' ? 'C:\\title.png' : undefined,
    );
    expect(p.args.join(' ')).toContain(
      '-loop 1 -framerate 30000/1001 -t 1.000000 -i C:\\title.png',
    );
    expect(() => buildExport(req, lookup, 'g', 'o')).toThrow(/was not rendered/);
  });
});

describe('buildExport banner titles', () => {
  const banner = {
    ...clip('t', 'none', 'v2', 1, 5),
    kind: 'title' as const,
    mediaId: '',
    sourceDuration: null,
    title: {
      text: 'Hi',
      size: 0.05,
      color: '#1b3150',
      position: 'lower-third' as const,
      bold: true,
      background: false,
      template: 'molloy-banner' as const,
    },
  };
  const req = request([banner], {
    timeline: { ...emptyTimeline(), fps: { num: 30, den: 1 }, clips: [banner] },
  });
  const plan = buildExport(
    req,
    lookup,
    'g',
    'o',
    () => 'C:\\hold.png',
    undefined,
    undefined,
    () => ({
      intro: { pattern: 'C:\\in-%05d.png', count: 42 },
      outro: { pattern: 'C:\\out-%05d.png', count: 21 },
    }),
  );

  it('joins the intro frames, the held still and the outro frames', () => {
    const s = plan.args.join(' ');
    expect(s).toContain('-framerate 30/1 -start_number 0 -i C:\\in-%05d.png');
    // 150 frames − 42 − 21 = 87 held frames.
    expect(s).toContain('-loop 1 -framerate 30/1 -t 2.900000 -i C:\\hold.png');
    expect(s).toContain('-framerate 30/1 -start_number 0 -i C:\\out-%05d.png');
    expect(plan.graph).toMatch(
      /\[0:v:0\]\[1:v:0\]\[2:v:0\]concat=n=3:v=1:a=0,format=rgba\[(bn\d+)\]/,
    );
    const label = /concat=n=3:v=1:a=0,format=rgba\[(bn\d+)\]/.exec(plan.graph)![1];
    expect(plan.graph).toContain(`[${label}]trim=duration=5.000000`);
    expect(plan.graph).toContain('setpts=PTS+1.000000/TB');
  });

  it('repeats a moving hold for text effects', () => {
    const fx = { ...banner, title: { ...banner.title, template: 'fx-terminal' as const } };
    const seq = (n: string, count: number) => ({ pattern: `C:\\${n}-%05d.png`, count });
    const p = buildExport(
      request([fx], { timeline: { ...emptyTimeline(), fps: { num: 30, den: 1 }, clips: [fx] } }),
      lookup,
      'g',
      'o',
      () => 'C:\\still.png',
      undefined,
      undefined,
      () => ({ intro: seq('in', 25), hold: seq('hold', 60), outro: seq('out', 15) }),
    );
    const s = p.args.join(' ');
    // "Hi" types in 25 frames, 15 to leave: 110 of 150 frames hold.
    expect(s).toContain('-loop 1 -framerate 30/1 -t 3.666667 -start_number 0 -i C:\\hold-%05d.png');
    expect(s).not.toContain('still.png');
    expect(p.graph).toContain('concat=n=3:v=1:a=0');
  });

  it('falls back to the still when the animation was not rendered', () => {
    const p = buildExport(req, lookup, 'g', 'o', () => 'C:\\hold.png');
    expect(p.args.join(' ')).toContain('-loop 1 -framerate 30/1 -t 5.000000 -i C:\\hold.png');
    expect(p.graph).not.toContain('concat');
  });
});

describe('buildExport stingers', () => {
  const stingers = { 'molloy-3d': { mediaId: 'st', durationUs: 3 * S, cutUs: 2 * S } };
  const clips = [
    clip('a', 'vid', 'v1', 0, 4),
    { ...clip('b', 'vid', 'v1', 4, 4), stinger: 'molloy-3d' },
  ];
  const plan = build(request(clips, { stingers }));

  it('decodes the stinger with libvpx (for its alpha) from the right point', () => {
    const at = plan.args.indexOf('C:\\stinger.webm');
    expect(plan.args.slice(at - 7, at + 1)).toEqual([
      '-c:v',
      'libvpx-vp9',
      '-ss',
      '0.000000',
      '-t',
      '3.000000',
      '-i',
      'C:\\stinger.webm',
    ]);
  });

  it('lays it over everything at the cut, keeping alpha, and mixes its sound', () => {
    const lines = plan.graph.split(';\n');
    const v = lines.find((l) => l.startsWith('[2:v:0]'))!;
    expect(v).toContain('format=yuva420p');
    // 4 s − 2 s, snapped to the 29.97 fps grid: frame 60 = 2.002 s.
    expect(v).toContain('setpts=PTS+2.002000/TB');
    expect(lines.findIndex((l) => l.includes('[v2]overlay'))).toBeGreaterThan(
      lines.findIndex((l) => l.includes('[v1]overlay')),
    );
    expect(plan.graph).toContain('[2:a:0]atrim=duration=3.000000');
  });

  it('refuses a stinger it has no media for', () => {
    expect(() => build(request(clips))).toThrow(/isn't available/);
  });
});
