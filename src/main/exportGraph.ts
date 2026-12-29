import {
  atempoChain,
  colorFilters,
  segments,
  speedOf,
  volumeExpression,
  type Segment,
} from '@shared/effects';
import { bannerFrames, isBanner } from '@shared/banner';
import { textFxDef, textFxFrames } from '@shared/textFx';
import { keyFilters } from '@shared/chromaKey';
import { logoFrames, logoSpans } from '@shared/logoTransition';
import { stingerDef, stingerSegments, STINGER_TRACK } from '@shared/stinger';
import { chaptersMetadata, PRESETS, videoArgs, type ExportRequest } from '@shared/export';
import type { MediaInfo } from '@shared/media';
import type { Timeline } from '@shared/timeline';

/** Mix sample rate for export audio. */
export const EXPORT_SAMPLE_RATE = 48_000;

export interface ExportPlan {
  /** FFmpeg arguments; the filter graph is read from `graphPath`. */
  args: string[];
  /** Filter graph text (written to `graphPath` by the caller). */
  graph: string;
  durationUs: number;
  /** Chapters metadata to write to the metadata path, or null when there are no markers. */
  metadata: string | null;
}

const sec = (us: number) => (us / 1e6).toFixed(6);

/** A rendered logo transition on disk: an image-sequence pattern and its frames. */
export interface LogoInput {
  /** FFmpeg image-sequence pattern, numbered from 0 (e.g. `logo-0-%05d.png`). */
  pattern: string;
  /** First sequence frame it covers. */
  first: number;
  count: number;
}
/** An animated title's parts on disk, as image sequences numbered from 0. */
export interface BannerInput {
  intro: { pattern: string; count: number };
  /** One turn of a hold that moves, repeated to fill it; without it the title PNG is held. */
  hold?: { pattern: string; count: number };
  outro: { pattern: string; count: number };
}
const timelineEnd = (tl: Timeline) => Math.max(0, ...tl.clips.map((c) => c.start + c.duration));

/**
 * Validates an export request against the media it uses. Throws a readable error for the
 * first problem found.
 */
export function validateExport(
  req: ExportRequest,
  lookup: (id: string) => MediaInfo | undefined,
  titlePath: (clipId: string) => string | undefined = () => undefined,
) {
  if (!(req.presetId in PRESETS)) throw new Error(`Unknown export preset "${req.presetId}"`);
  const { width, height } = req;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16) {
    throw new Error('Export size must be at least 16×16');
  }
  if (width % 2 || height % 2) throw new Error('Export width and height must be even');
  if (timelineEnd(req.timeline) <= 0) throw new Error('The timeline is empty');
  for (const clip of req.timeline.clips) {
    if (clip.stinger) {
      const s = req.stingers?.[clip.stinger];
      if (!s || !lookup(s.mediaId)) {
        const label = stingerDef(clip.stinger)?.label ?? clip.stinger;
        throw new Error(`The ${label} transition on "${clip.name}" isn't available in this build`);
      }
    }
    if (clip.kind === 'title') {
      if (!titlePath(clip.id)) throw new Error(`Title "${clip.name}" was not rendered`);
    } else if (!lookup(clip.mediaId)) {
      throw new Error(`Media offline: ${clip.name}. Re-import it first.`);
    }
  }
}

/**
 * Turns a timeline into one FFmpeg invocation. Works from render segments (see
 * @shared/effects), the same description the preview plays, so both agree on crossfade
 * handles, fades, speed and colour.
 *
 * - Every segment is its own input, seeked and trimmed at the input (`-ss`/`-t`) so only the
 *   used range is decoded and inputs don't hold each other back. Titles are PNGs rendered by
 *   the app at sequence size.
 * - Video: speed via setpts, resampled to the sequence rate, fitted inside the frame
 *   (letterboxed), colour-corrected in RGB with the preview's CSS-filter maths, faded through
 *   alpha, and overlaid onto a black base: bottom track first, later segments over earlier.
 * - Audio: speed via atempo (pitch kept, like the preview), the volume envelope, linear fades,
 *   a sample-accurate delay to the segment start, mixed without normalisation over silence.
 */
export function buildExport(
  req: ExportRequest,
  lookup: (id: string) => MediaInfo | undefined,
  graphPath: string,
  outPath: string,
  titlePath: (clipId: string) => string | undefined = () => undefined,
  /** Where the chapters metadata (if any) will be written. */
  metadataPath?: string,
  logoInput: (clipId: string) => LogoInput | undefined = () => undefined,
  bannerInput: (clipId: string) => BannerInput | undefined = () => undefined,
): ExportPlan {
  validateExport(req, lookup, titlePath);
  for (const span of logoSpans(req.timeline)) {
    if (logoFrames(span, req.timeline.fps).count > 0 && !logoInput(span.clip.id)) {
      throw new Error(`The logo transition on "${span.clip.name}" was not rendered`);
    }
  }
  const { timeline: tl, width: W, height: H } = req;
  const preset = PRESETS[req.presetId];
  const durationUs = timelineEnd(tl);
  const rate = `${tl.fps.num}/${tl.fps.den}`;
  const stung = stingerSegments(tl, req.stingers);
  const segs = [...segments(tl), ...stung];

  const inputs: string[] = [];
  const chains: string[] = [];
  let index = 0;

  chains.push(
    `color=c=black:s=${W}x${H}:r=${rate}:d=${sec(durationUs)},format=yuv420p,setsar=1[base]`,
  );
  chains.push(
    `anullsrc=r=${EXPORT_SAMPLE_RATE}:cl=stereo,atrim=duration=${sec(durationUs)}[silence]`,
  );

  // One input per segment; its video and audio share it.
  const inputOf = new Map<string, number>();
  const addInput = (seg: Segment) => {
    const { clip } = seg;
    const existing = inputOf.get(clip.id);
    if (existing !== undefined) return existing;
    const dur = seg.end - seg.start;
    if (clip.kind === 'title') {
      inputs.push('-loop', '1', '-framerate', rate, '-t', sec(dur), '-i', titlePath(clip.id)!);
    } else if (clip.kind === 'image') {
      inputs.push(
        '-loop',
        '1',
        '-framerate',
        rate,
        '-t',
        sec(dur),
        '-i',
        lookup(clip.mediaId)!.path,
      );
    } else {
      const span = dur * speedOf(clip);
      // Stingers are VP9 with alpha; only libvpx decodes the alpha channel.
      const decoder = clip.trackId === STINGER_TRACK ? ['-c:v', 'libvpx-vp9'] : [];
      inputs.push(
        ...decoder,
        '-ss',
        sec(seg.srcStart),
        '-t',
        sec(span),
        '-i',
        lookup(clip.mediaId)!.path,
      );
    }
    inputOf.set(clip.id, index);
    return index++;
  };

  /**
   * Where a segment's picture comes from. Animated titles are their intro frames, the hold
   * (the title PNG, or its loop of frames, repeated) and their outro frames, joined into one stream.
   */
  const videoSource = (seg: Segment): string => {
    const { clip } = seg;
    const fx = clip.kind === 'title' && !!textFxDef(clip.title);
    const animated = fx || (clip.kind === 'title' && isBanner(clip.title));
    const banner = animated ? bannerInput(clip.id) : undefined;
    if (!banner) return `${addInput(seg)}:v:0`;
    const dur = seg.end - seg.start;
    const f = fx ? textFxFrames(clip.title!, dur, tl.fps) : bannerFrames(dur, tl.fps);
    const parts: string[] = [];
    const sequence = (part: { pattern: string; count: number }) => {
      if (part.count === 0) return;
      inputs.push('-framerate', rate, '-start_number', '0', '-i', part.pattern);
      parts.push(`[${index++}:v:0]`);
    };
    sequence(banner.intro);
    const hold = f.outStart - f.inCount;
    if (hold > 0) {
      inputs.push(
        '-loop',
        '1',
        '-framerate',
        rate,
        '-t',
        sec(hold * f.frame),
        // (With -loop 1 a numbered pattern starts over after its last frame.)
        ...(banner.hold?.count
          ? ['-start_number', '0', '-i', banner.hold.pattern]
          : ['-i', titlePath(clip.id)!]),
      );
      parts.push(`[${index++}:v:0]`);
    }
    sequence(banner.outro);
    const label = `bn${chains.length}`;
    chains.push(`${parts.join('')}concat=n=${parts.length}:v=1:a=0,format=rgba[${label}]`);
    return label;
  };

  // --- Video ---
  const videoTracks = tl.tracks
    .filter((t) => t.kind === 'video')
    .map((t) => t.id)
    .reverse();
  // Stingers go over everything.
  const layers = [...videoTracks, STINGER_TRACK].flatMap((id) =>
    segs.filter((s) => s.clip.trackId === id),
  );
  let last = 'base';
  layers.forEach((seg, n) => {
    const { clip } = seg;
    if (clip.kind !== 'title' && !lookup(clip.mediaId)?.video) return;
    const source = videoSource(seg);
    const dur = seg.end - seg.start;
    const speed = speedOf(clip);
    const steps = [
      `[${source}]trim=duration=${sec(dur * (clip.kind === 'video' ? speed : 1))}`,
      clip.kind === 'video' && speed !== 1
        ? `setpts=(PTS-STARTPTS)/${speed.toFixed(6)}`
        : 'setpts=PTS-STARTPTS',
      `fps=${rate}`,
      `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
      'setsar=1',
      // Keyed on the source's own colours, before colour correction (as the preview does).
      ...(clip.chromaKey && clip.kind !== 'title' ? keyFilters(clip.chromaKey) : []),
      ...colorFilters(clip.color).map((f) => (f === 'format=gbrp' ? 'format=rgba' : f)),
      ...(clip.trackId === STINGER_TRACK ? ['format=yuva420p'] : []),
    ];
    if (seg.videoIn > 0 || seg.videoOut > 0) {
      steps.push('format=yuva420p');
      if (seg.videoIn > 0) steps.push(`fade=t=in:st=0:d=${sec(seg.videoIn)}:alpha=1`);
      if (seg.videoOut > 0) {
        steps.push(`fade=t=out:st=${sec(dur - seg.videoOut)}:d=${sec(seg.videoOut)}:alpha=1`);
      }
    }
    steps.push(`setpts=PTS+${sec(seg.start)}/TB`);
    chains.push(steps.join(',') + `[v${n}]`);
    chains.push(`[${last}][v${n}]overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass[o${n}]`);
    last = `o${n}`;
  });
  // Logo transitions: full-frame RGBA frames rendered by the app, over everything.
  logoSpans(tl).forEach((span, n) => {
    const logo = logoInput(span.clip.id);
    if (!logo || logo.count === 0) return;
    inputs.push('-framerate', rate, '-start_number', '0', '-i', logo.pattern);
    const at = (logo.first * tl.fps.den) / tl.fps.num;
    chains.push(
      `[${index}:v:0]format=rgba,setsar=1,setpts=PTS-STARTPTS+${at.toFixed(6)}/TB[lg${n}]`,
    );
    chains.push(`[${last}][lg${n}]overlay=x=0:y=0:eof_action=pass[lo${n}]`);
    last = `lo${n}`;
    index++;
  });
  chains.push(`[${last}]null[vout]`);

  // --- Audio ---
  const audioLabels: string[] = [];
  [...segs]
    .sort((a, b) => a.start - b.start)
    .forEach((seg, n) => {
      const { clip } = seg;
      if (clip.kind === 'image' || clip.kind === 'title' || !lookup(clip.mediaId)?.audio) return;
      const i = addInput(seg);
      const dur = seg.end - seg.start;
      const speed = speedOf(clip);
      const steps = [
        `[${i}:a:0]atrim=duration=${sec(dur * speed)}`,
        'asetpts=PTS-STARTPTS',
        ...(speed !== 1 ? atempoChain(speed).map((f) => `atempo=${f}`) : []),
        `aresample=${EXPORT_SAMPLE_RATE}`,
        'aformat=sample_fmts=fltp:channel_layouts=stereo',
      ];
      if ((clip.keyframes?.length ?? 0) > 0 || (clip.gainDb ?? 0) !== 0) {
        // Small frames so the per-frame volume expression moves in ~5 ms steps.
        steps.push('asetnsamples=n=256');
        steps.push(`volume=eval=frame:volume='${volumeExpression(clip, seg.start - clip.start)}'`);
      }
      if (seg.audioIn > 0) steps.push(`afade=t=in:st=0:d=${sec(seg.audioIn)}`);
      if (seg.audioOut > 0) {
        steps.push(`afade=t=out:st=${sec(dur - seg.audioOut)}:d=${sec(seg.audioOut)}`);
      }
      const delay = Math.round((seg.start / 1e6) * EXPORT_SAMPLE_RATE);
      steps.push(`adelay=delays=${delay}S:all=1`);
      chains.push(steps.join(',') + `[a${n}]`);
      audioLabels.push(`[a${n}]`);
    });
  chains.push(
    `[silence]${audioLabels.join('')}amix=inputs=${audioLabels.length + 1}:duration=first:normalize=0:dropout_transition=0,atrim=duration=${sec(durationUs)}[aout]`,
  );

  // Markers become chapters, read from an FFmpeg metadata file added as the last input.
  const metadata = metadataPath ? chaptersMetadata(tl.markers ?? [], durationUs) : null;
  const chapterArgs = metadata ? ['-map_chapters', String(index)] : [];
  if (metadata) inputs.push('-f', 'ffmetadata', '-i', metadataPath!);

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
    ...chapterArgs,
    ...videoArgs(req.presetId, req.encoder ?? 'software'),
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
  return { args, graph: chains.join(';\n'), durationUs, metadata };
}
