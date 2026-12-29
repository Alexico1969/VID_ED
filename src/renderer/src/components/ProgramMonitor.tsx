import { useCallback, useEffect, useState } from 'react';
import { BlockOverlay } from './BlockOverlay';
import { formatTimecode, frameAt } from '../lib/timecode';
import { TimelineEngine, type ResolvedSource } from '../playback/engine';
import { itemForMedia, playbackUrl, useMediaStore } from '../state/media';
import { usePlaybackStore } from '../state/playback';
import { isStingerMedia, useStingerStore } from '../state/stingers';
import { useTimelineStore } from '../state/timeline';
import { DEFAULT_KEY } from '@shared/chromaKey';
import { mediaUrl } from '@shared/mediaUrl';
import { isTypingTarget, useUiStore } from '../state/ui';
import { frameDuration, timelineEnd } from '../timeline/ops';

/** Longest edge of the program canvas; the sequence is scaled down to this for preview. */
const PREVIEW_MAX_EDGE = 1280;

function resolveSource(mediaId: string): ResolvedSource {
  // Stingers ship with the app and play directly (VP9 with alpha decodes natively).
  if (isStingerMedia(mediaId)) return { url: mediaUrl(mediaId), message: '' };
  const item = itemForMedia(useMediaStore.getState().items, mediaId);
  if (!item || item.status === 'missing') {
    return { url: null, message: 'Media offline: relink it in the media bin' };
  }
  const url = playbackUrl(item);
  if (url) return { url, message: '' };
  if (item.proxy?.status === 'error') return { url: null, message: 'Proxy failed' };
  const pct = Math.round((item.proxy?.progress ?? 0) * 100);
  return { url: null, message: `Generating preview proxy… ${pct}%` };
}

function createEngine() {
  return new TimelineEngine({
    getTimeline: () => useTimelineStore.getState().timeline,
    getStingers: () => useStingerStore.getState().table,
    getMatteClip: () => {
      const ui = useUiStore.getState();
      const { selection } = useTimelineStore.getState();
      return ui.showMatte && ui.libraryTab === 'key' && selection.length === 1
        ? selection[0]!
        : null;
    },
    resolve: resolveSource,
    onTick: (t, playing) => {
      if (playing) useTimelineStore.getState().setPlayhead(t);
    },
    onEnded: () => usePlaybackStore.getState().pause(),
    onSourceError: (mediaId) => {
      const item = itemForMedia(useMediaStore.getState().items, mediaId);
      if (item) void useMediaStore.getState().requestProxy(item.path);
    },
  });
}

/** Viewer for the timeline output. */
export function ProgramMonitor() {
  const [engine] = useState(createEngine);
  const playing = usePlaybackStore((s) => s.playing);
  const playheadUs = useTimelineStore((s) => s.playheadUs);
  const fps = useTimelineStore((s) => s.timeline.fps);
  const width = useTimelineStore((s) => s.timeline.width);
  const height = useTimelineStore((s) => s.timeline.height);
  const endUs = useTimelineStore((s) => timelineEnd(s.timeline));

  // Follow requested play state.
  useEffect(() => {
    if (playing) void engine.play();
    else engine.pause();
  }, [engine, playing]);

  // External playhead moves (ruler clicks, arrow keys) seek the engine; its own ticks don't.
  useEffect(() => {
    engine.seek(useTimelineStore.getState().playheadUs);
    const unsubTimeline = useTimelineStore.subscribe((s, prev) => {
      if (s.playheadUs !== prev.playheadUs) {
        if (Math.abs(s.playheadUs - engine.time) > frameDuration(s.timeline.fps)) {
          engine.seek(s.playheadUs);
        }
      }
      if (s.timeline !== prev.timeline) engine.requestFrame();
    });
    // Proxies finishing, items loading, etc.
    const unsubMedia = useMediaStore.subscribe(() => engine.requestFrame());
    const unsubStingers = useStingerStore.subscribe(() => engine.requestFrame());
    const unsubUi = useUiStore.subscribe((s, prev) => {
      if (s.showMatte !== prev.showMatte || s.libraryTab !== prev.libraryTab) engine.requestFrame();
    });
    return () => {
      unsubUi();
      unsubTimeline();
      unsubMedia();
      unsubStingers();
    };
  }, [engine]);

  useEffect(() => {
    // Dev-only: lets DevTools/automation inspect sync.
    const w = window as Window & { __videoed?: Record<string, unknown> };
    if (import.meta.env.DEV && w.__videoed) w.__videoed['engine'] = engine;
    return () => engine.destroy();
  }, [engine]);

  useProgramShortcuts();
  const picking = useUiStore((s) => s.pickingKey);
  // A failed pick's message, for the pick it belongs to.
  const [pickNote, setPickNote] = useState<{ clip: string; text: string } | null>(null);
  const pickMsg = pickNote && pickNote.clip === picking ? pickNote.text : '';
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      useUiStore.getState().setPickingKey(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [picking]);

  const onViewerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const clipId = useUiStore.getState().pickingKey;
    if (!clipId) {
      usePlaybackStore.getState().toggle();
      return;
    }
    const canvas = e.currentTarget.querySelector('canvas');
    if (!canvas) return;
    // The canvas is letterboxed inside its box (object-fit: contain).
    const box = canvas.getBoundingClientRect();
    const s = Math.min(box.width / canvas.width, box.height / canvas.height);
    const x = (e.clientX - box.left - (box.width - canvas.width * s) / 2) / s;
    const y = (e.clientY - box.top - (box.height - canvas.height * s) / 2) / s;
    const tl = useTimelineStore.getState();
    const clip = tl.timeline.clips.find((c) => c.id === clipId);
    const over = clip && tl.playheadUs >= clip.start && tl.playheadUs < clip.start + clip.duration;
    const color = over ? engine.sampleColor(clipId, x, y) : null;
    if (!clip || !color) {
      setPickNote({
        clip: clipId,
        text: over
          ? 'That spot isn’t part of the clip. Click inside its picture.'
          : 'Move the playhead over the clip first.',
      });
      return;
    }
    tl.updateClip(clipId, { chromaKey: { ...(clip.chromaKey ?? DEFAULT_KEY), color } });
    useUiStore.getState().setPickingKey(null);
  };

  const canvasRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      engine.attachCanvas(el);
      return () => engine.attachCanvas(null);
    },
    [engine],
  );

  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(width, height));
  const playback = usePlaybackStore.getState();
  const setPlayhead = useTimelineStore.getState().setPlayhead;

  return (
    <>
      <div className={`viewer${picking ? ' picking' : ''}`} onClick={onViewerClick}>
        <canvas
          ref={canvasRef}
          className="viewer-media program-canvas"
          width={Math.round(width * scale)}
          height={Math.round(height * scale)}
        />
        {!picking && <BlockOverlay width={width} height={height} />}
        {endUs === 0 && <span className="viewer-hint placeholder">The timeline is empty</span>}
        {picking && (
          <span className="pick-banner">
            {pickMsg || 'Click the colour to make see-through (Esc cancels)'}
          </span>
        )}
      </div>
      <div className="transport">
        <div className="transport-buttons">
          <button
            className="tbtn"
            onClick={() => setPlayhead(0)}
            title="Go to start (Home)"
            aria-label="Go to start"
          >
            ⏮
          </button>
          <button
            className="tbtn play"
            disabled={endUs === 0}
            onClick={() => playback.toggle()}
            title="Play/pause timeline (Space)"
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <button
            className="tbtn"
            onClick={() => setPlayhead(endUs)}
            title="Go to end (End)"
            aria-label="Go to end"
          >
            ⏭
          </button>
          <span className="program-size">
            {width}×{height} · {Number((fps.num / fps.den).toFixed(3))} fps
          </span>
        </div>
        <div className="timecode" aria-label="Timeline timecode">
          <span className="tc-current">{formatTimecode(frameAt(playheadUs / 1e6, fps), fps)}</span>
          <span className="tc-sep">/</span>
          <span className="tc-total">{formatTimecode(frameAt(endUs / 1e6, fps), fps)}</span>
        </div>
      </div>
    </>
  );
}

/**
 * Space/K/L/Home/End/arrows for the program view when the viewer (not the timeline panel,
 * which has its own handler) owns the keyboard.
 */
function useProgramShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUiStore.getState();
      if (ui.viewerMode !== 'timeline' || ui.activePanel === 'timeline') return;
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      const playback = usePlaybackStore.getState();
      const tl = useTimelineStore.getState();
      const frame = frameDuration(tl.timeline.fps);
      switch (e.key) {
        case ' ':
          playback.toggle();
          break;
        case 'k':
        case 'K':
          playback.pause();
          break;
        case 'l':
        case 'L':
          playback.play();
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
          playback.pause();
          tl.setPlayhead(
            tl.playheadUs + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1) * frame,
          );
          break;
        case 'Home':
          tl.setPlayhead(0);
          break;
        case 'End':
          tl.setPlayhead(timelineEnd(tl.timeline));
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
