import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { PRESETS, type ExportRequest } from '@shared/export';
import type { MediaInfo } from '@shared/media';
import { buildExport, type BannerInput, type LogoInput } from './exportGraph';
import { runProcess } from './process';
import { ProgressParser } from './proxy';

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'ExportCancelled';
  }
}

/** Runs one export at a time; writes to `<output>.part` and renames on success. */
export class Exporter {
  private running: AbortController | null = null;

  constructor(
    private readonly getFfmpeg: () => Promise<string>,
    private readonly lookup: (id: string) => MediaInfo | undefined,
  ) {}

  get busy(): boolean {
    return this.running !== null;
  }

  async run(req: ExportRequest, onProgress: (fraction: number) => void): Promise<string> {
    if (this.running) throw new Error('An export is already running');
    if (typeof req.outputPath !== 'string' || !isAbsolute(req.outputPath)) {
      throw new Error('Choose where to save the export');
    }
    const preset = PRESETS[req.presetId];
    if (!preset) throw new Error(`Unknown export preset "${req.presetId}"`);

    const controller = new AbortController();
    this.running = controller;
    const work = await mkdtemp(join(tmpdir(), 'videoed-export-'));
    const graphPath = join(work, 'graph.txt');
    const partPath = `${req.outputPath}.part`;
    try {
      // Titles arrive as PNGs rendered by the app; give each a file FFmpeg can read.
      const titleFiles = new Map<string, string>();
      for (const [clipId, png] of Object.entries(req.titles ?? {})) {
        const file = join(work, `title-${titleFiles.size}.png`);
        await writeFile(file, png);
        titleFiles.set(clipId, file);
      }
      // Logo transitions arrive as numbered PNG frames; FFmpeg reads each as an image sequence.
      const logoFiles = new Map<string, LogoInput>();
      for (const [clipId, logo] of Object.entries(req.logos ?? {})) {
        const n = logoFiles.size;
        for (const [k, png] of logo.frames.entries()) {
          await writeFile(join(work, `logo-${n}-${String(k).padStart(5, '0')}.png`), png);
        }
        logoFiles.set(clipId, {
          pattern: join(work, `logo-${n}-%05d.png`),
          first: logo.first,
          count: logo.frames.length,
        });
      }
      // Animated titles as image sequences (a hold that stands still is a title PNG instead).
      const bannerFiles = new Map<string, BannerInput>();
      for (const [clipId, banner] of Object.entries(req.banners ?? {})) {
        const n = bannerFiles.size;
        const write = async (part: string, frames: Uint8Array[]) => {
          for (const [k, png] of frames.entries()) {
            await writeFile(
              join(work, `banner-${n}-${part}-${String(k).padStart(5, '0')}.png`),
              png,
            );
          }
          return { pattern: join(work, `banner-${n}-${part}-%05d.png`), count: frames.length };
        };
        bannerFiles.set(clipId, {
          intro: await write('in', banner.intro),
          hold: banner.hold && (await write('hold', banner.hold)),
          outro: await write('out', banner.outro),
        });
      }
      const metadataPath = join(work, 'chapters.txt');
      const plan = buildExport(
        req,
        this.lookup,
        graphPath,
        partPath,
        (id) => titleFiles.get(id),
        metadataPath,
        (id) => logoFiles.get(id),
        (id) => bannerFiles.get(id),
      );
      await writeFile(graphPath, plan.graph, 'utf8');
      if (plan.metadata) await writeFile(metadataPath, plan.metadata, 'utf8');
      const ffmpeg = await this.getFfmpeg();
      const parser = new ProgressParser(plan.durationUs, onProgress);
      onProgress(0);
      await runProcess(ffmpeg, plan.args, {
        onStdout: (c) => parser.push(c),
        signal: controller.signal,
      });
      if (controller.signal.aborted) throw new ExportCancelled();
      await rename(partPath, req.outputPath);
      onProgress(1);
      return req.outputPath;
    } catch (err) {
      // Windows can hold the handle a moment after FFmpeg exits.
      await rm(partPath, { force: true, maxRetries: 5, retryDelay: 100 });
      if (controller.signal.aborted) throw new ExportCancelled();
      throw err;
    } finally {
      this.running = null;
      await rm(work, { recursive: true, force: true });
    }
  }

  /** Stops the running export (its partial file is deleted). */
  cancel(): void {
    this.running?.abort();
  }
}
