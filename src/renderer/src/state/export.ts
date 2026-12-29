import { create } from 'zustand';
import { gpuEncoderName, sizeOptions, type EncoderId, type PresetId } from '@shared/export';
import type { Timeline } from '@shared/timeline';
import { errorMessage } from '../lib/format';
import { renderLogoFrames } from '../lib/logoRaster';
import { useStingerStore } from './stingers';
import { renderBanners } from '../lib/bannerRaster';
import { titlePng } from '../lib/titleRaster';
import { isBanner } from '@shared/banner';
import { textFxDef } from '@shared/textFx';
import { blockPng } from '../lib/blockRaster';
import { renderTextFx } from '../lib/textFxRaster';
import type { ExportRequest } from '@shared/export';
import { usePlaybackStore } from './playback';
import { useProjectStore } from './project';
import { useTimelineStore } from './timeline';

export type ExportStatus = 'idle' | 'choosing' | 'running' | 'done' | 'error' | 'cancelled';

interface ExportState {
  open: boolean;
  status: ExportStatus;
  presetId: PresetId;
  /** Index into sizeOptions() for the current sequence. */
  sizeIndex: number;
  progress: number;
  startedAt: number | null;
  finishedAt: number | null;
  outputPath: string | null;
  error: string | null;

  openDialog(): void;
  closeDialog(): void;
  setPreset(id: PresetId): void;
  setSize(index: number): void;
  /** Video encoder family; GPU families fall back to software for ProRes. */
  encoder: EncoderId;
  setEncoder(encoder: EncoderId): void;
  /** Asks where to save, then renders. */
  start(): Promise<void>;
  cancel(): void;
}

export const useExportStore = create<ExportState>()((set, get) => ({
  open: false,
  status: 'idle',
  presetId: 'h264',
  sizeIndex: 0,
  progress: 0,
  startedAt: null,
  finishedAt: null,
  outputPath: null,
  error: null,

  openDialog() {
    if (get().status === 'running') return set({ open: true });
    set({ open: true, status: 'idle', progress: 0, error: null });
  },

  closeDialog() {
    if (get().status === 'running' || get().status === 'choosing') return;
    set({ open: false });
  },

  setPreset: (presetId) => set({ presetId }),
  setSize: (sizeIndex) => set({ sizeIndex }),
  encoder: 'software',
  setEncoder: (encoder) => set({ encoder }),

  async start() {
    const { presetId, sizeIndex, status, encoder } = get();
    if (status === 'running' || status === 'choosing') return;
    const { timeline } = useTimelineStore.getState();
    const sizes = sizeOptions(timeline.width, timeline.height);
    const size = sizes[sizeIndex] ?? sizes[0]!;

    set({ status: 'choosing', error: null });
    let outputPath: string | null;
    try {
      outputPath = await window.api.chooseExportPath(suggestedName(), presetId);
    } catch (err) {
      return set({ status: 'error', error: errorMessage(err) });
    }
    if (!outputPath) return set({ status: 'idle' });

    usePlaybackStore.getState().pause();
    set({ status: 'running', progress: 0, startedAt: Date.now(), finishedAt: null, outputPath });
    const unsubscribe = window.api.onExportProgress((progress) => set({ progress }));
    try {
      const written = await window.api.startExport({
        timeline,
        presetId,
        width: size.width,
        height: size.height,
        outputPath,
        ...(await renderAllTitles(timeline)),
        logos: await renderLogoFrames(timeline, size.width, size.height),
        stingers: useStingerStore.getState().table,
        encoder: gpuEncoderName(presetId, encoder) ? encoder : 'software',
      });
      set({ status: 'done', progress: 1, outputPath: written, finishedAt: Date.now() });
    } catch (err) {
      const message = errorMessage(err);
      if (message.includes('Export cancelled')) set({ status: 'cancelled' });
      else set({ status: 'error', error: message });
    } finally {
      unsubscribe();
    }
  },

  cancel() {
    if (get().status === 'running') void window.api.cancelExport();
  },
}));

/** Rasterises every title at sequence size — the same bitmaps the preview draws. */
export async function renderTitles(timeline: Timeline): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  for (const c of timeline.clips) {
    if (c.title?.block) out[c.id] = await blockPng(c.title, timeline.width, timeline.height);
    else if (c.kind === 'title' && c.title && !isBanner(c.title) && !textFxDef(c.title))
      out[c.id] = await titlePng(c.title, timeline.width, timeline.height);
  }
  return out;
}

/** Titles for an export request: plain titles as stills, animated ones with their frames. */
export async function renderAllTitles(timeline: Timeline) {
  const titles = await renderTitles(timeline);
  const banners: NonNullable<ExportRequest['banners']> = {};
  for (const [id, b] of Object.entries(await renderBanners(timeline))) {
    titles[id] = b.hold;
    banners[id] = { intro: b.intro, outro: b.outro };
  }
  for (const [id, fx] of Object.entries(await renderTextFx(timeline))) {
    titles[id] = (fx.hold[0] ?? fx.intro.at(-1) ?? fx.outro[0])!;
    banners[id] = fx;
  }
  return { titles, banners };
}

/**
 * Default file name: the project's name once it has been saved, else the first clip's name
 * (without extension) plus "edit".
 */
function suggestedName(): string {
  const project = useProjectStore.getState();
  if (project.path) return project.name;
  const clips = [...useTimelineStore.getState().timeline.clips].sort((a, b) => a.start - b.start);
  const first = clips.find((c) => c.kind !== 'audio') ?? clips[0];
  const base = first ? first.name.replace(/\.[^.]+$/, '') : 'Timeline';
  return `${base} edit`;
}

/** Remaining time from progress so far, or null until there's enough to go on. */
export function etaSeconds(progress: number, elapsedMs: number): number | null {
  if (progress < 0.02 || elapsedMs < 1000) return null;
  return Math.max(0, (elapsedMs / progress - elapsedMs) / 1000);
}
