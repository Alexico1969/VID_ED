import { PRESETS, type ExportRequest } from '@shared/export';
import type { MediaInfo } from '@shared/media';
import type { Clip, Timeline } from '@shared/timeline';

/** Mix sample rate for export audio. */
export const EXPORT_SAMPLE_RATE = 48_000;

export interface ExportPlan {
  /** FFmpeg arguments; the filter graph is read from `graphPath`. */
  args: string[];
  /** Filter graph text (written to `graphPath` by the caller). */
  graph: string;
  durationUs: number;
}

const sec = (us: number) => (us / 1e6).toFixed(6);
const timelineEnd = (tl: Timeline) => Math.max(0, ...tl.clips.map((c) => c.start + c.duration));

/** Video clips in compositing order: bottom track first, then by time. */
function videoLayers(tl: Timeline): Clip[] {
  const order = tl.tracks
    .filter((t) => t.kind === 'video')
    .map((t) => t.id)
    .reverse();
  return order.flatMap((id) =>
    tl.clips.filter((c) => c.trackId === id).sort((a, b) => a.start - b.start),
  );
}

/**
 * Validates an export request against the media it uses. Throws a readable error for the
 * first problem found.
 */
export function validateExport(req: ExportRequest, lookup: (id: string) => MediaInfo | undefined) {
  if (!(req.presetId in PRESETS)) throw new Error(`Unknown export preset "${req.presetId}"`);
  const { width, height } = req;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16) {
    throw new Error('Export size must be at least 16×16');
  }
  if (width % 2 || height % 2) throw new Error('Export width and height must be even');
  if (timelineEnd(req.timeline) <= 0) throw new Error('The timeline is empty');
  for (const clip of req.timeline.clips) {
    if (!lookup(clip.mediaId)) throw new Error(`Media offline: ${clip.name}. Re-import it first.`);
  }
}

/**
 * Turns a timeline into one FFmpeg invocation.
 *
 * - Every clip is its own input, seeked and trimmed at the input (`-ss`/`-t`) so only the used
 *   range is decoded and inputs don't hold each other back.
 * - Video: each clip is fitted inside the frame (letterboxed, like the preview), resampled to the
 *   sequence rate, shifted to its timeline position and overlaid onto a black base, bottom track
 *   first. Gaps stay black.
 * - Audio: every clip with sound is resampled to 48 kHz stereo, delayed sample-accurately to its
 *   start and mixed (without level normalisation) over silence that spans the whole timeline.
 */
export function buildExport(
  req: ExportRequest,
  lookup: (id: string) => MediaInfo | undefined,
  graphPath: string,
  outPath: string,
): ExportPlan {
  validateExport(req, lookup);
  const { timeline: tl, width: W, height: H } = req;
  const preset = PRESETS[req.presetId];
  const durationUs = timelineEnd(tl);
  const rate = `${tl.fps.num}/${tl.fps.den}`;

  const inputs: string[] = [];
  const chains: string[] = [];
  let index = 0;

  chains.push(
    `color=c=black:s=${W}x${H}:r=${rate}:d=${sec(durationUs)},format=yuv420p,setsar=1[base]`,
  );
  chains.push(
    `anullsrc=r=${EXPORT_SAMPLE_RATE}:cl=stereo,atrim=duration=${sec(durationUs)}[silence]`,
  );

  // One input per clip use; remember which input carries which clip.
  const inputOf = new Map<string, number>();
  const addInput = (clip: Clip, info: MediaInfo) => {
    if (inputOf.has(clip.id)) return inputOf.get(clip.id)!;
    if (clip.kind === 'image') {
      inputs.push('-loop', '1', '-framerate', rate, '-t', sec(clip.duration), '-i', info.path);
    } else {
      inputs.push('-ss', sec(clip.in), '-t', sec(clip.duration), '-i', info.path);
    }
    inputOf.set(clip.id, index);
    return index++;
  };

  let last = 'base';
  videoLayers(tl).forEach((clip, n) => {
    const info = lookup(clip.mediaId)!;
    if (!info.video) return;
    const i = addInput(clip, info);
    chains.push(
      [
        `[${i}:v:0]trim=duration=${sec(clip.duration)}`,
        'setpts=PTS-STARTPTS',
        `fps=${rate}`,
        `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
        'setsar=1',
        `setpts=PTS+${sec(clip.start)}/TB`,
      ].join(',') + `[v${n}]`,
    );
    chains.push(`[${last}][v${n}]overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass[o${n}]`);
    last = `o${n}`;
  });
  chains.push(`[${last}]null[vout]`);

  const audioLabels: string[] = [];
  [...tl.clips]
    .sort((a, b) => a.start - b.start)
    .forEach((clip, n) => {
      const info = lookup(clip.mediaId)!;
      if (!info.audio || clip.kind === 'image') return;
      const i = addInput(clip, info);
      const delay = Math.round((clip.start / 1e6) * EXPORT_SAMPLE_RATE);
      chains.push(
        [
          `[${i}:a:0]atrim=duration=${sec(clip.duration)}`,
          'asetpts=PTS-STARTPTS',
          `aresample=${EXPORT_SAMPLE_RATE}`,
          'aformat=sample_fmts=fltp:channel_layouts=stereo',
          `adelay=delays=${delay}S:all=1`,
        ].join(',') + `[a${n}]`,
      );
      audioLabels.push(`[a${n}]`);
    });
  chains.push(
    `[silence]${audioLabels.join('')}amix=inputs=${audioLabels.length + 1}:duration=first:normalize=0:dropout_transition=0,atrim=duration=${sec(durationUs)}[aout]`,
  );

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-progress',
    'pipe:1',
    '-y',
    ...inputs,
    '-/filter_complex',
    graphPath,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    ...preset.video,
    '-r',
    rate,
    ...preset.audio,
    '-ar',
    String(EXPORT_SAMPLE_RATE),
    ...preset.extra,
    '-t',
    sec(durationUs),
    '-f',
    preset.format,
    outPath,
  ];
  return { args, graph: chains.join(';\n'), durationUs };
}
