import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Clip, Timeline as TimelineModel, Us } from '@shared/timeline';
import { trackKindFor } from '@shared/timeline';
import { formatTimecode, frameAt } from '../lib/timecode';
import { useMediaStore, type MediaItem } from '../state/media';
import { usePlaybackStore } from '../state/playback';
import { mediaSource, useTimelineStore } from '../state/timeline';
import { useUiStore } from '../state/ui';
import { drawTimeline, type ClipAssets } from '../timeline/draw';
import {
  clipEnd,
  findSnap,
  frameDuration,
  makeClip,
  moveClips,
  primaryTrack,
  snapPoints,
  timelineEnd,
  tracksOfKind,
  trimClip,
  type Edge,
} from '../timeline/ops';
import {
  contentHeight,
  fitView,
  hitTest,
  layoutRows,
  pxToUs,
  rowAt,
  xToTime,
  zoomAt,
  type View,
} from '../timeline/view';

/** How close (in screen px) an edge must come to a snap point to stick to it. */
const SNAP_PX = 8;
/** Pointer travel before a press on a clip becomes a move. */
const DRAG_THRESHOLD_PX = 3;

type Gesture =
  | { kind: 'scrub' }
  | { kind: 'pan'; originX: number; originScroll: Us }
  | {
      kind: 'move';
      base: TimelineModel;
      ids: string[];
      anchor: Clip;
      originX: number;
      originY: number;
      started: boolean;
    }
  | { kind: 'trim'; base: TimelineModel; clip: Clip; edge: Edge; originX: number };

interface Preview {
  timeline: TimelineModel;
  snapAt: Us | null;
}

// Thumbnails are data URLs; decode each once and share across renders.
const imageCache = new Map<string, HTMLImageElement>();
function imageFor(src: string, onLoad: () => void): HTMLImageElement {
  let img = imageCache.get(src);
  if (!img) {
    img = new Image();
    img.onload = onLoad;
    img.src = src;
    imageCache.set(src, img);
  }
  return img;
}

function useClipAssets(items: MediaItem[]): ReadonlyMap<string, ClipAssets> {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  return useMemo(() => {
    void version; // re-run when an image finishes decoding
    const map = new Map<string, ClipAssets>();
    for (const item of items) {
      if (item.status === 'missing' && item.saved) {
        map.set(item.saved.id, { offline: true });
        continue;
      }
      if (!item.info) continue;
      map.set(item.info.id, {
        thumb: item.thumbnail ? imageFor(item.thumbnail, bump) : undefined,
        waveform: item.waveform,
      });
    }
    return map;
  }, [items, version]);
}

export function Timeline() {
  const timeline = useTimelineStore((s) => s.timeline);
  const selection = useTimelineStore((s) => s.selection);
  const playheadUs = useTimelineStore((s) => s.playheadUs);
  const snapping = useTimelineStore((s) => s.snapping);
  const canUndo = useTimelineStore((s) => s.past.length > 0);
  const canRedo = useTimelineStore((s) => s.future.length > 0);
  const items = useMediaStore((s) => s.items);
  const draggingMedia = useUiStore((s) => s.draggingMedia);
  const setActivePanel = useUiStore((s) => s.setActivePanel);

  const [view, setView] = useState<View>({ scrollUs: 0, pxPerSec: 50 });
  const [width, setWidth] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [ghost, setGhost] = useState<{
    trackId: string;
    start: Us;
    duration: Us;
    name: string;
  } | null>(null);
  const [cursor, setCursor] = useState('default');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);

  const shown = preview?.timeline ?? timeline;
  const rows = useMemo(() => layoutRows(shown.tracks), [shown.tracks]);
  const height = contentHeight(rows);
  const assets = useClipAssets(items);
  const selectionSet = useMemo(() => new Set(selection), [selection]);
  const { fps } = shown;

  // Track the lanes' width.
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Redraw after every render; drawing a few hundred clips is far cheaper than diffing.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTimeline(ctx, width, height, {
      timeline: shown,
      rows,
      view,
      selection: selectionSet,
      playheadUs,
      assets,
      snapAt: preview?.snapAt ?? null,
      ghost,
    });
  });

  // During playback, page the view forward when the playhead nears the right edge.
  const widthRef = useRef(0);
  useEffect(() => {
    widthRef.current = width;
  }, [width]);
  useEffect(
    () =>
      useTimelineStore.subscribe((s, prev) => {
        if (s.playheadUs === prev.playheadUs || !usePlaybackStore.getState().playing) return;
        setView((v) => {
          const x = ((s.playheadUs - v.scrollUs) / 1e6) * v.pxPerSec;
          const w = widthRef.current;
          if (w === 0 || (x >= 0 && x <= w - 24)) return v;
          return { ...v, scrollUs: Math.max(0, s.playheadUs - pxToUs(w * 0.1, v)) };
        });
      }),
    [],
  );

  // Wheel: scroll horizontally; Ctrl+wheel zooms around the pointer. Needs a non-passive listener.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      const x = e.clientX - canvas.getBoundingClientRect().left;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setView((v) => zoomAt(v, Math.exp(-e.deltaY * 0.0015), x));
      } else if (e.shiftKey && scrollRef.current) {
        e.preventDefault();
        scrollRef.current.scrollTop += e.deltaY;
      } else {
        e.preventDefault();
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        setView((v) => ({ ...v, scrollUs: Math.max(0, v.scrollUs + pxToUs(delta, v)) }));
      }
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const store = useTimelineStore.getState;
  const local = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const snapThreshold = pxToUs(SNAP_PX, view);

  /** Snaps one time to clip edges/0/playhead (when snapping is on and Alt isn't held). */
  const snapTime = (t: Us, exclude: ReadonlySet<string>, alt: boolean, withPlayhead = true) => {
    if (!snapping || alt) return { t, at: null as Us | null };
    const points = snapPoints(timeline, withPlayhead ? playheadUs : 0, exclude);
    const hit = findSnap([t], points, snapThreshold);
    return hit ? { t: t + hit.shift, at: hit.at } : { t, at: null };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    canvasRef.current?.focus();
    setActivePanel('timeline');
    useUiStore.getState().setViewerMode('timeline');
    const { x, y } = local(e);

    if (e.button === 1) {
      e.preventDefault();
      gesture.current = { kind: 'pan', originX: x, originScroll: view.scrollUs };
    } else if (e.button === 0) {
      const hit = hitTest(timeline, rows, view, x, y);
      if (hit.type === 'ruler') {
        gesture.current = { kind: 'scrub' };
        store().setPlayhead(snapTime(hit.time, new Set(), e.altKey, false).t);
      } else if (hit.type === 'clip') {
        const { clip } = hit;
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        if (additive) {
          store().select([clip.id], 'toggle');
          if (!store().selection.includes(clip.id)) return;
        } else if (!selection.includes(clip.id) || hit.edge) {
          store().select([clip.id]);
        }
        gesture.current = hit.edge
          ? { kind: 'trim', base: timeline, clip, edge: hit.edge, originX: x }
          : {
              kind: 'move',
              base: timeline,
              ids: store().selection,
              anchor: clip,
              originX: x,
              originY: y,
              started: false,
            };
      } else if (hit.type === 'empty') {
        store().select([]);
      }
    }
    if (gesture.current) e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const g = gesture.current;
    if (!g) {
      const hit = hitTest(timeline, rows, view, x, y);
      setCursor(
        hit.type === 'clip'
          ? hit.edge
            ? 'ew-resize'
            : 'grab'
          : hit.type === 'ruler'
            ? 'text'
            : 'default',
      );
      return;
    }

    if (g.kind === 'scrub') {
      store().setPlayhead(snapTime(Math.max(0, xToTime(x, view)), new Set(), e.altKey, false).t);
    } else if (g.kind === 'pan') {
      setView((v) => ({ ...v, scrollUs: Math.max(0, g.originScroll - pxToUs(x - g.originX, v)) }));
    } else if (g.kind === 'move') {
      if (!g.started) {
        if (Math.hypot(x - g.originX, y - g.originY) < DRAG_THRESHOLD_PX) return;
        g.started = true;
        setCursor('grabbing');
      }
      let delta = pxToUs(x - g.originX, view);
      const kindTracks = tracksOfKind(g.base, trackKindFor(g.anchor.kind));
      const row = rowAt(rows, y);
      const fromIdx = kindTracks.findIndex((t) => t.id === g.anchor.trackId);
      const toIdx = row ? kindTracks.findIndex((t) => t.id === row.track.id) : -1;
      const trackDelta = toIdx >= 0 ? toIdx - fromIdx : 0;

      let snapAt: Us | null = null;
      if (snapping && !e.altKey) {
        const ids = new Set(g.ids);
        const moving = g.base.clips.filter((c) => ids.has(c.id));
        const edges = moving.flatMap((c) => [c.start + delta, clipEnd(c) + delta]);
        const hit = findSnap(edges, snapPoints(g.base, playheadUs, ids), snapThreshold);
        if (hit) {
          delta += hit.shift;
          snapAt = hit.at;
        }
      }
      setPreview({ timeline: moveClips(g.base, g.ids, delta, trackDelta), snapAt });
    } else if (g.kind === 'trim') {
      let delta = pxToUs(x - g.originX, view);
      const edgeTime = (g.edge === 'start' ? g.clip.start : clipEnd(g.clip)) + delta;
      const snapped = snapTime(edgeTime, new Set([g.clip.id]), e.altKey);
      delta += snapped.t - edgeTime;
      const next = trimClip(g.base, g.clip.id, g.edge, delta);
      // Only show the guide if the trim actually reached the snap point.
      const trimmed = next.clips.find((c) => c.id === g.clip.id);
      const landed = trimmed && (g.edge === 'start' ? trimmed.start : clipEnd(trimmed));
      setPreview({ timeline: next, snapAt: landed === snapped.at ? snapped.at : null });
    }
  };

  const endGesture = (commit: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (commit && preview && (g?.kind === 'move' || g?.kind === 'trim')) {
      store().commit(preview.timeline);
    }
    setPreview(null);
    setCursor('default');
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const hit = hitTest(timeline, rows, view, x, y);
    if (hit.type !== 'clip') return;
    // Open the clip's source in the viewer.
    const item = useMediaStore.getState().items.find((i) => i.info?.id === hit.clip.mediaId);
    if (!item) return;
    usePlaybackStore.getState().pause();
    useMediaStore.getState().select(item.path);
    useUiStore.getState().setViewerMode('source');
  };

  // --- Drag from the media bin ---------------------------------------------

  const dragged = draggingMedia ? items.find((i) => i.path === draggingMedia) : undefined;

  const onDragOver = (e: ReactDragEvent) => {
    const info = dragged?.info;
    if (!info) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const { x, y } = local(e);
    const kind = trackKindFor(info.kind);
    const row = rowAt(rows, y);
    const track = row?.track.kind === kind ? row.track : primaryTrack(timeline, kind);
    if (!track) return;
    const range = { in: dragged.markIn, out: dragged.markOut };
    const { clip } = makeClip(timeline, mediaSource(info), track.id, 0, range, () => 'ghost');
    const raw = Math.max(0, xToTime(x, view));
    const points = snapping && !e.altKey ? snapPoints(timeline, playheadUs, new Set()) : [];
    const hit = findSnap([raw, raw + clip.duration], points, snapThreshold);
    const start = Math.max(0, raw + (hit?.shift ?? 0));
    setGhost({ trackId: track.id, start, duration: clip.duration, name: info.name });
  };

  const onDrop = (e: ReactDragEvent) => {
    e.preventDefault();
    const info = dragged?.info;
    if (info && ghost) {
      store().dropMedia(info, ghost.trackId, ghost.start, {
        in: dragged.markIn,
        out: dragged.markOut,
      });
    }
    setGhost(null);
    useUiStore.getState().setDraggingMedia(null);
    setActivePanel('timeline');
  };

  // --- Keyboard ---------------------------------------------------------------

  const zoomBy = (factor: number) =>
    setView((v) => {
      const anchor = Math.min(width, Math.max(0, ((playheadUs - v.scrollUs) / 1e6) * v.pxPerSec));
      return zoomAt(v, factor, anchor);
    });
  const fit = () => setView(fitView(timelineEnd(timeline), width));

  const editPoints = () =>
    [...new Set([0, ...timeline.clips.flatMap((c) => [c.start, clipEnd(c)])])].sort(
      (a, b) => a - b,
    );

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const s = store();
    const frame = frameDuration(fps);
    const mod = e.ctrlKey || e.metaKey;
    const playback = usePlaybackStore.getState();
    switch (e.key) {
      case ' ':
        playback.toggle();
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        playback.pause();
        const n = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1);
        s.setPlayhead(s.playheadUs + n * frame);
        break;
      }
      case 'ArrowUp': {
        const prev = editPoints()
          .filter((t) => t < s.playheadUs - 1)
          .at(-1);
        if (prev !== undefined) s.setPlayhead(prev);
        break;
      }
      case 'ArrowDown': {
        const next = editPoints().find((t) => t > s.playheadUs + 1);
        if (next !== undefined) s.setPlayhead(next);
        break;
      }
      case 'Home':
        s.setPlayhead(0);
        break;
      case 'End':
        s.setPlayhead(timelineEnd(s.timeline));
        break;
      case 'Delete':
      case 'Backspace':
        s.deleteSelection();
        break;
      case 'Escape':
        if (gesture.current) endGesture(false);
        else s.select([]);
        break;
      case '=':
      case '+':
        zoomBy(1.5);
        break;
      case '-':
        zoomBy(1 / 1.5);
        break;
      case '\\':
        fit();
        break;
      default: {
        const k = e.key.toLowerCase();
        if ((k === 's' && !mod) || (k === 'k' && mod)) s.splitAtPlayhead();
        else if (k === 'k' && !mod) playback.pause();
        else if (k === 'l' && !mod) playback.play();
        else if (k === 'a' && mod) s.selectAll();
        else if (k === 'n' && !mod) s.toggleSnapping();
        else if (k === 't' && !mod) s.addTitle();
        else return;
      }
    }
    e.preventDefault();
  };

  const playheadTc = formatTimecode(frameAt(playheadUs / 1e6, fps), fps);
  const s = store();

  return (
    <section
      className="panel timeline"
      onPointerDownCapture={() => setActivePanel('timeline')}
      onKeyDown={onKeyDown}
    >
      <div className="panel-header timeline-toolbar">
        <div className="toolbar-group">
          <h2>Timeline</h2>
          <span className="timecode playhead-tc" aria-label="Playhead">
            {playheadTc}
          </span>
        </div>
        <div className="toolbar-group">
          <button
            className="btn"
            disabled={!canUndo}
            onClick={() => s.undo()}
            title="Undo (Ctrl+Z)"
          >
            Undo
          </button>
          <button
            className="btn"
            disabled={!canRedo}
            onClick={() => s.redo()}
            title="Redo (Ctrl+Shift+Z)"
          >
            Redo
          </button>
          <span className="toolbar-sep" />
          <button className="btn" onClick={() => s.splitAtPlayhead()} title="Split at playhead (S)">
            Split
          </button>
          <button
            className="btn"
            disabled={selection.length === 0}
            onClick={() => s.deleteSelection()}
            title="Delete selected clips (Delete)"
          >
            Delete
          </button>
          <span className="toolbar-sep" />
          <button
            className={`btn toggle${snapping ? ' on' : ''}`}
            aria-pressed={snapping}
            onClick={() => s.toggleSnapping()}
            title="Snapping (N); hold Alt to bypass"
          >
            Snap
          </button>
          <span className="toolbar-sep" />
          <button className="btn" onClick={() => zoomBy(1 / 1.5)} title="Zoom out (-)">
            −
          </button>
          <button className="btn" onClick={fit} title="Zoom to fit (\)">
            Fit
          </button>
          <button className="btn" onClick={() => zoomBy(1.5)} title="Zoom in (=)">
            +
          </button>
          <span className="toolbar-sep" />
          <button className="btn" onClick={() => s.addTrack('video')} title="Add video track">
            +V
          </button>
          <button className="btn" onClick={() => s.addTrack('audio')} title="Add audio track">
            +A
          </button>
          <span className="toolbar-sep" />
          <button
            className="btn"
            onClick={() => {
              s.addTitle();
              setActivePanel('timeline'); // show it in the clip inspector
            }}
            title="Add a title at the playhead (T)"
          >
            + Title
          </button>
        </div>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-body" style={{ height }}>
          <div className="track-headers">
            <div className="track-header ruler-spacer" />
            {rows.map((r) => (
              <div
                key={r.track.id}
                className={`track-header ${r.track.kind}`}
                style={{ height: r.height }}
              >
                {r.track.name}
              </div>
            ))}
          </div>
          <div
            className="lanes"
            ref={lanesRef}
            onDragOver={onDragOver}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGhost(null);
            }}
            onDrop={onDrop}
          >
            <canvas
              ref={canvasRef}
              tabIndex={0}
              aria-label="Timeline"
              style={{ cursor }}
              data-scroll-us={view.scrollUs}
              data-px-per-sec={view.pxPerSec}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={() => endGesture(true)}
              onPointerCancel={() => endGesture(false)}
              onLostPointerCapture={() => gesture.current && endGesture(true)}
              onDoubleClick={onDoubleClick}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
