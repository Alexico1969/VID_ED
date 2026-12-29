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
import type { Clip, Marker, Timeline as TimelineModel, Us } from '@shared/timeline';
import { trackKindFor } from '@shared/timeline';
import { formatTimecode, frameAt } from '../lib/timecode';
import { applyEffect, cutFor, effectById, textPresetById, type Side } from '../lib/library';
import { effectContext, useMediaStore, type MediaItem } from '../state/media';
import { usePlaybackStore } from '../state/playback';
import { mediaSource, useTimelineStore, type EditMode } from '../state/timeline';
import { blockSlot } from '../timeline/ops';
import { showOnTimeline, useUiStore, type LibraryDrag } from '../state/ui';
import { drawTimeline, type ClipAssets } from '../timeline/draw';
import {
  clipEnd,
  findSnap,
  markersOf,
  neighbourAt,
  rippleTrim,
  rollEdit,
  updateMarker,
  frameDuration,
  makeClip,
  moveClips,
  primaryTrack,
  quantize,
  titleDuration,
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
  | {
      kind: 'trim';
      base: TimelineModel;
      clip: Clip;
      edge: Edge;
      originX: number;
      /** Trim, ripple trim, or roll with `partner` (the clip on the other side of the cut). */
      mode: EditMode;
      partner?: Clip;
    }
  | { kind: 'marker'; base: TimelineModel; marker: Marker; originX: number; moved: boolean };

/** Pointer distance (px) that grabs a marker flag on the ruler. */
const MARKER_GRAB_PX = 6;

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
  const editMode = useTimelineStore((s) => s.editMode);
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
      const marker = hit.type === 'ruler' ? markerAt(x) : undefined;
      if (marker) {
        gesture.current = { kind: 'marker', base: timeline, marker, originX: x, moved: false };
      } else if (hit.type === 'ruler') {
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
          ? {
              kind: 'trim',
              base: timeline,
              clip,
              edge: hit.edge,
              originX: x,
              mode: editMode,
              partner: editMode === 'roll' ? neighbourAt(timeline, clip, hit.edge) : undefined,
            }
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
      const rollable =
        hit.type === 'clip' &&
        hit.edge &&
        editMode === 'roll' &&
        neighbourAt(timeline, hit.clip, hit.edge);
      setCursor(
        hit.type === 'clip'
          ? hit.edge
            ? rollable
              ? 'col-resize'
              : 'ew-resize'
            : 'grab'
          : hit.type === 'ruler'
            ? markerAt(x)
              ? 'pointer'
              : 'text'
            : 'default',
      );
      return;
    }

    if (g.kind === 'marker') {
      if (!g.moved && Math.abs(x - g.originX) < DRAG_THRESHOLD_PX) return;
      g.moved = true;
      const raw = g.marker.t + pxToUs(x - g.originX, view);
      const others = {
        ...g.base,
        markers: (g.base.markers ?? []).filter((m) => m.id !== g.marker.id),
      };
      const pts = snapping && !e.altKey ? snapPoints(others, playheadUs, new Set()) : [];
      const hit = findSnap([raw], pts, snapThreshold);
      const t = raw + (hit?.shift ?? 0);
      setPreview({ timeline: updateMarker(g.base, g.marker.id, { t }), snapAt: hit?.at ?? null });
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
      // A ripple trim of the head leaves the clip in place, so there's no edge to snap.
      const snappable = !(g.mode === 'ripple' && g.edge === 'start');
      const edgeTime = (g.edge === 'start' ? g.clip.start : clipEnd(g.clip)) + delta;
      const exclude = new Set([g.clip.id, ...(g.partner ? [g.partner.id] : [])]);
      const snapped = snappable
        ? snapTime(edgeTime, exclude, e.altKey)
        : { t: edgeTime, at: null as Us | null };
      delta += snapped.t - edgeTime;

      let next: TimelineModel;
      if (g.mode === 'roll' && g.partner) {
        const [left, right] = g.edge === 'end' ? [g.clip, g.partner] : [g.partner, g.clip];
        next = rollEdit(g.base, left.id, right.id, delta);
      } else if (g.mode === 'ripple') {
        next = rippleTrim(g.base, g.clip.id, g.edge, delta);
      } else {
        next = trimClip(g.base, g.clip.id, g.edge, delta);
      }
      // Only show the guide if the edge actually reached the snap point.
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
    if (commit && g?.kind === 'marker') {
      // A click jumps to the marker; a drag moves it.
      if (g.moved && preview) store().commit(preview.timeline);
      else store().setPlayhead(g.marker.t);
    }
    setPreview(null);
    setCursor('default');
  };

  const markerAt = (x: number): Marker | undefined => {
    let best: Marker | undefined;
    let bestD = MARKER_GRAB_PX + 1;
    for (const m of timeline.markers ?? []) {
      const d = Math.abs(((m.t - view.scrollUs) / 1e6) * view.pxPerSec - x);
      if (d < bestD) {
        best = m;
        bestD = d;
      }
    }
    return best;
  };

  /** Marker being renamed, with its on-screen x. */
  const [editingMarker, setEditingMarker] = useState<{ id: string; x: number } | null>(null);

  const onDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const hit = hitTest(timeline, rows, view, x, y);
    const marker = hit.type === 'ruler' ? markerAt(x) : undefined;
    if (marker) {
      setEditingMarker({ id: marker.id, x: ((marker.t - view.scrollUs) / 1e6) * view.pxPerSec });
      return;
    }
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

  // --- Drag from the tool rail (text presets and clip effects) ---------------

  /** Where a dragged effect would land: the clip under the cursor and which cut. */
  const effectTarget = useRef<{ clipId: string; side: Side } | null>(null);

  const onLibraryDragOver = (e: ReactDragEvent, drag: LibraryDrag) => {
    const { x, y } = local(e);
    if (drag.type === 'text') {
      const preset = textPresetById(drag.id);
      const row = rowAt(rows, y);
      const track = row?.track.kind === 'video' ? row.track : tracksOfKind(timeline, 'video')[0];
      if (!preset || !track) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      const duration = quantize(titleDuration(preset.style), fps);
      const raw = Math.max(0, xToTime(x, view));
      const points = snapping && !e.altKey ? snapPoints(timeline, playheadUs, new Set()) : [];
      const hit = findSnap([raw, raw + duration], points, snapThreshold);
      const start = Math.max(0, raw + (hit?.shift ?? 0));
      if (preset.style.block) {
        // Blocks pick their own track and length.
        const slot = blockSlot(timeline, start);
        const top = tracksOfKind(timeline, 'video')[0]!.id;
        setGhost({ ...slot, trackId: slot.trackId ?? top, name: preset.label });
        return;
      }
      setGhost({ trackId: track.id, start, duration, name: preset.label });
      return;
    }
    const effect = effectById(drag.id);
    const hit = hitTest(timeline, rows, view, x, y);
    const ctx = effectContext(items);
    if (
      !effect ||
      hit.type !== 'clip' ||
      !effect.accepts(hit.clip, timeline, ctx) ||
      (hit.clip.title?.block && effect.tab === 'transitions')
    ) {
      effectTarget.current = null;
      setGhost(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const clip = hit.clip;
    const side: Side = xToTime(x, view) < clip.start + clip.duration / 2 ? 'start' : 'end';
    effectTarget.current = { clipId: clip.id, side };
    const cut = effect.cut ? cutFor(timeline, clip, side) : undefined;
    if (cut) {
      // Highlight the cut itself.
      const half = Math.min(pxToUs(14, view), cut.out.duration, cut.in.duration);
      setGhost({ trackId: clip.trackId, start: cut.in.start - half, duration: half * 2, name: '' });
    } else {
      setGhost({ trackId: clip.trackId, start: clip.start, duration: clip.duration, name: '' });
    }
  };

  const onLibraryDrop = (drag: LibraryDrag) => {
    if (drag.type === 'text') {
      const preset = textPresetById(drag.id);
      if (preset && ghost) {
        store().addTitle({
          start: ghost.start,
          trackId: ghost.trackId,
          style: preset.style,
          name: preset.label,
        });
      }
    } else {
      const effect = effectById(drag.id);
      const target = effectTarget.current;
      if (effect && target) {
        const s = store();
        const ctx = effectContext(items);
        const { timeline: next, applied } = applyEffect(
          s.timeline,
          effect,
          [target.clipId],
          ctx,
          target.side,
        );
        if (applied) {
          s.commit(next);
          s.select([target.clipId]);
        }
      }
    }
    effectTarget.current = null;
    setGhost(null);
    useUiStore.getState().setDraggingLibrary(null);
    showOnTimeline();
    canvasRef.current?.focus();
  };

  const onDragOver = (e: ReactDragEvent) => {
    const drag = useUiStore.getState().draggingLibrary;
    if (drag) return onLibraryDragOver(e, drag);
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
    const drag = useUiStore.getState().draggingLibrary;
    if (drag) return onLibraryDrop(drag);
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
    [
      ...new Set([
        0,
        ...timeline.clips.flatMap((c) => [c.start, clipEnd(c)]),
        ...markersOf(timeline).map((m) => m.t),
      ]),
    ].sort((a, b) => a - b);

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
        // Shift (or Ripple mode) closes the gap; otherwise the clips are lifted out.
        if (e.shiftKey || s.editMode === 'ripple') s.rippleDeleteSelection();
        else s.deleteSelection();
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
        else if (k === 'm' && !mod) s.addMarker();
        else if (k === 'v' && !mod) s.setEditMode('select');
        else if (k === 'b' && !mod) s.setEditMode('ripple');
        else if (k === 'r' && !mod) s.setEditMode('roll');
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
          <div className="mode-group" role="radiogroup" aria-label="Edit mode">
            {(
              [
                ['select', 'Select', 'V', 'Drag edges to trim'],
                ['ripple', 'Ripple', 'B', 'Trims and deletes close gaps, moving later clips'],
                ['roll', 'Roll', 'R', 'Drag a cut to move it between two clips'],
              ] as Array<[EditMode, string, string, string]>
            ).map(([mode, label, key, hint]) => (
              <button
                key={mode}
                role="radio"
                aria-checked={editMode === mode}
                className={`btn toggle${editMode === mode ? ' on' : ''}`}
                onClick={() => s.setEditMode(mode)}
                title={`${label} (${key}): ${hint}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            className="btn"
            onClick={() => s.addMarker()}
            title="Add a marker at the playhead (M)"
          >
            + Marker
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
            {editingMarker && (
              <MarkerEditor
                marker={timeline.markers?.find((m) => m.id === editingMarker.id)}
                x={editingMarker.x}
                onClose={() => {
                  setEditingMarker(null);
                  canvasRef.current?.focus();
                }}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Small popover on the ruler to rename or delete a marker. */
function MarkerEditor({
  marker,
  x,
  onClose,
}: {
  marker: Marker | undefined;
  x: number;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(marker?.label ?? '');
  if (!marker) return null;
  const s = useTimelineStore.getState();
  const save = () => {
    if (label.trim() && label !== marker.label) s.updateMarker(marker.id, { label: label.trim() });
    onClose();
  };
  return (
    <div
      className="marker-editor"
      style={{ left: Math.max(4, x - 8) }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <input
        autoFocus
        value={label}
        aria-label="Marker name"
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') onClose();
        }}
        onBlur={save}
      />
      <button
        className="btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          s.removeMarker(marker.id);
          onClose();
        }}
      >
        Delete
      </button>
    </div>
  );
}
