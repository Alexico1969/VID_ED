import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { dragRect, isBlock, type BlockHandle } from '@shared/block';
import type { BlockRect, Clip } from '@shared/timeline';
import { usePlaybackStore } from '../state/playback';
import { useTimelineStore } from '../state/timeline';
import { showOnTimeline } from '../state/ui';

const HANDLES: ReadonlyArray<BlockHandle & { cursor: string; name: string }> = [
  { x: -1, y: -1, cursor: 'nwse-resize', name: 'top left' },
  { x: 0, y: -1, cursor: 'ns-resize', name: 'top' },
  { x: 1, y: -1, cursor: 'nesw-resize', name: 'top right' },
  { x: 1, y: 0, cursor: 'ew-resize', name: 'right' },
  { x: 1, y: 1, cursor: 'nwse-resize', name: 'bottom right' },
  { x: 0, y: 1, cursor: 'ns-resize', name: 'bottom' },
  { x: -1, y: 1, cursor: 'nesw-resize', name: 'bottom left' },
  { x: -1, y: 0, cursor: 'ew-resize', name: 'left' },
];
/** How close (in screen pixels) an edge must come to the frame's edges or centre to snap. */
const SNAP_PX = 7;

interface Drag {
  clip: string;
  handle: BlockHandle;
  from: BlockRect;
  x: number;
  y: number;
  key: string;
}

let dragCount = 0;

const setRect = (id: string, rect: BlockRect, coalesce: string) => {
  const s = useTimelineStore.getState();
  const title = s.timeline.clips.find((c) => c.id === id)?.title;
  if (!title?.block) return;
  s.updateClip(id, { title: { ...title, block: { ...title.block, ...rect } } }, coalesce);
};

/**
 * Lies over the picture in the program viewer: blocks at the playhead can be clicked, dragged
 * and stretched by their edges and corners. Hidden while playing.
 */
export function BlockOverlay({ width, height }: { width: number; height: number }) {
  const playing = usePlaybackStore((s) => s.playing);
  const timeline = useTimelineStore((s) => s.timeline);
  const playheadUs = useTimelineStore((s) => s.playheadUs);
  const selection = useTimelineStore((s) => s.selection);
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const drag = useRef<Drag | null>(null);

  // The picture is letterboxed in the viewer; the frame below matches it exactly.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const k = Math.min(el.clientWidth / width, el.clientHeight / height);
      setBox({ w: width * k, h: height * k });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width, height]);

  // Bottom track first, so the top block gets the click. The selected one is raised
  // with z-index: moving its element would drop the keyboard focus and end the drag.
  const order = timeline.tracks.map((t) => t.id);
  const blocks = playing
    ? []
    : timeline.clips
        .filter((c) => isBlock(c) && c.start <= playheadUs && playheadUs < c.start + c.duration)
        .sort((a, b) => order.indexOf(b.trackId) - order.indexOf(a.trackId));
  const chosen = selection.length === 1 ? selection[0] : undefined;

  const begin = (e: ReactPointerEvent, clip: Clip, handle: BlockHandle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (clip.id !== chosen) useTimelineStore.getState().select([clip.id]);
    showOnTimeline(); // puts the block's settings in the inspector
    const key = `${clip.id}:block:${++dragCount}`;
    drag.current = {
      clip: clip.id,
      handle,
      from: clip.title!.block!,
      x: e.clientX,
      y: e.clientY,
      key,
    };
  };
  const end = () => {
    drag.current = null;
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || box.w === 0) return;
    if ((e.buttons & 1) === 0) return end(); // the release was missed
    e.stopPropagation();
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const snap = e.altKey ? { x: 0, y: 0 } : { x: SNAP_PX / box.w, y: SNAP_PX / box.h };
    // A plain click selects; it shouldn't nudge the block onto a guide.
    if (dx === 0 && dy === 0) return;
    setRect(d.clip, dragRect(d.from, d.handle, dx / box.w, dy / box.h, snap), d.key);
  };
  const on = (clip: Clip, handle: BlockHandle) => ({
    onPointerDown: (e: ReactPointerEvent) => begin(e, clip, handle),
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  });

  const onKey = (e: React.KeyboardEvent, clip: Clip) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      useTimelineStore.getState().deleteSelection();
    } else {
      const step = e.shiftKey ? 10 : 1;
      const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] ?? 0;
      const dy = { ArrowUp: -step, ArrowDown: step }[e.key] ?? 0;
      if (!dx && !dy) return;
      const rect = dragRect(clip.title!.block!, { x: 0, y: 0 }, dx / width, dy / height);
      setRect(clip.id, rect, `${clip.id}:block:nudge`);
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="block-overlay" ref={root}>
      <div className="block-frame" style={{ width: box.w, height: box.h }}>
        {blocks.map((clip) => {
          const b = clip.title!.block!;
          const active = clip.id === chosen;
          return (
            <div
              key={clip.id}
              className={`block-box${active ? ' active' : ''}`}
              style={{
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
                zIndex: active ? 1 : 0,
              }}
              tabIndex={0}
              role="group"
              aria-label={`Block: ${clip.name}`}
              title={active ? undefined : 'Click to select, drag to move'}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => onKey(e, clip)}
              {...on(clip, { x: 0, y: 0 })}
            >
              {active &&
                HANDLES.map((h) => (
                  <span
                    key={h.name}
                    className="block-handle"
                    data-handle={h.name}
                    style={{
                      left: `${(h.x + 1) * 50}%`,
                      top: `${(h.y + 1) * 50}%`,
                      cursor: h.cursor,
                    }}
                    {...on(clip, h)}
                  />
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
