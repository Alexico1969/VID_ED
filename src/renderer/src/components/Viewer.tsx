import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MediaInfo, Waveform } from '@shared/media';
import { mediaUrl } from '@shared/mediaUrl';
import { formatDuration } from '../lib/format';
import { frameAt, frameCount, formatTimecode, lastFrameIndex } from '../lib/timecode';
import { PlayerController, type PlayerSnapshot } from '../player/controller';
import { playbackUrl, useMediaStore, type MediaItem } from '../state/media';
import { usePlaybackStore } from '../state/playback';
import { useTimelineStore } from '../state/timeline';
import { isTypingTarget, useUiStore } from '../state/ui';
import { ProgramMonitor } from './ProgramMonitor';
import { WaveformCanvas } from './WaveformCanvas';

/** The viewer panel: the selected source clip, or the timeline's program output. */
export function Viewer() {
  const item = useMediaStore((s) => s.items.find((i) => i.path === s.selectedPath));
  const info = item?.status === 'ready' ? item.info : undefined;
  const mode = useUiStore((s) => s.viewerMode);
  const setActivePanel = useUiStore((s) => s.setActivePanel);
  const setViewerMode = useUiStore((s) => s.setViewerMode);

  const append = () => {
    if (!info || !item) return;
    useTimelineStore.getState().appendMedia(info, { in: item.markIn, out: item.markOut });
  };

  // E appends the source (or its marked range) to the timeline.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'e' || e.ctrlKey || e.metaKey || e.altKey) return;
      const ui = useUiStore.getState();
      if (isTypingTarget(e.target) || ui.activePanel === 'timeline' || ui.viewerMode !== 'source') {
        return;
      }
      e.preventDefault();
      append();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const switchTo = (next: 'source' | 'timeline') => {
    if (next === 'source') usePlaybackStore.getState().pause();
    setViewerMode(next);
  };

  return (
    <section className="panel preview" onPointerDownCapture={() => setActivePanel('source')}>
      <div className="panel-header">
        <div className="viewer-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={mode === 'source'}
            className={`tab${mode === 'source' ? ' active' : ''}`}
            onClick={() => switchTo('source')}
          >
            Source
          </button>
          <button
            role="tab"
            aria-selected={mode === 'timeline'}
            className={`tab${mode === 'timeline' ? ' active' : ''}`}
            onClick={() => switchTo('timeline')}
          >
            Timeline
          </button>
        </div>
        {mode === 'source' && info && <span className="clip-name">{info.name}</span>}
        {mode === 'source' && info && (
          <button className="btn append" onClick={append} title="Append to timeline (E)">
            Add to timeline
          </button>
        )}
      </div>
      {mode === 'timeline' ? (
        <ProgramMonitor />
      ) : !info || !item ? (
        <div className="viewer">
          <span className="placeholder">
            {item?.status === 'probing' ? 'Loading…' : 'Select a clip in the media bin'}
          </span>
        </div>
      ) : info.kind === 'image' ? (
        <div className="viewer">
          <img className="viewer-media" src={mediaUrl(info.id)} alt={info.name} />
        </div>
      ) : (
        <SourcePlayer info={info} item={item} />
      )}
    </section>
  );
}

/** Plays the original, or the proxy when the original can't be previewed. */
function SourcePlayer({ info, item }: { info: MediaInfo; item: MediaItem }) {
  const url = playbackUrl(item);
  if (!url) {
    const failed = item.proxy?.status === 'error';
    return (
      <div className="viewer">
        <div className="viewer-message">
          <p>{info.proxyReason ?? 'The original could not be decoded.'}</p>
          {failed ? (
            <p className="error-text">Proxy failed: {item.proxy?.error}</p>
          ) : (
            <p className="placeholder">
              Generating a preview proxy… {Math.round((item.proxy?.progress ?? 0) * 100)}%
            </p>
          )}
        </div>
      </div>
    );
  }
  // Keyed so each clip (and the switch to its proxy) gets a fresh controller and element.
  return <Player key={`${info.id}:${url}`} info={info} item={item} url={url} />;
}

function Player({ info, item, url }: { info: MediaInfo; item: MediaItem; url: string }) {
  const waveform = item.waveform ?? null;
  const [controller] = useState(
    () =>
      new PlayerController({
        fps: info.video?.fps ?? null,
        durationSec: info.durationUs !== null ? info.durationUs / 1e6 : null,
      }),
  );
  const snap = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  usePlayerShortcuts(controller, info, item.path);

  const attach = useCallback(
    (el: HTMLMediaElement | null) => {
      if (!el) return;
      controller.attach(el);
      return () => controller.detach();
    },
    [controller],
  );

  const src = url;
  const progress = snap.durationSec > 0 ? snap.timeSec / snap.durationSec : 0;

  // The original turned out to be undecodable: fall back to a proxy.
  const undecodable = snap.errorCode === 3 || snap.errorCode === 4;
  useEffect(() => {
    if (undecodable && !item.proxy) void useMediaStore.getState().requestProxy(item.path);
  }, [undecodable, item.proxy, item.path]);

  return (
    <>
      <div className="viewer" onClick={() => controller.togglePlay()}>
        {info.kind === 'video' ? (
          <video ref={attach} className="viewer-media" src={src} preload="auto" playsInline />
        ) : (
          <>
            <audio ref={attach} src={src} preload="auto" />
            {waveform ? (
              <div className="viewer-wave">
                <WaveformCanvas waveform={waveform} className="viewer-wave-canvas" />
                <div className="viewer-wave-playhead" style={{ left: `${progress * 100}%` }} />
              </div>
            ) : (
              <span className="placeholder">Audio</span>
            )}
          </>
        )}
        {snap.errorCode !== null && (
          <div className="viewer-error">{errorText(snap.errorCode, info)}</div>
        )}
      </div>

      <Scrubber
        progress={progress}
        disabled={!snap.ready || snap.errorCode !== null}
        waveform={info.kind === 'video' ? waveform : null}
        marks={markFractions(item, snap.durationSec)}
        onSeek={(p) => controller.seek(p * snap.durationSec)}
      />
      <Transport controller={controller} snap={snap} info={info} item={item} />
    </>
  );
}

function markFractions(item: MediaItem, durationSec: number) {
  if (durationSec <= 0 || (item.markIn === undefined && item.markOut === undefined)) return null;
  const d = durationSec * 1e6;
  return { from: (item.markIn ?? 0) / d, to: (item.markOut ?? d) / d };
}

/** Mark positions on frame boundaries: in = start of the current frame, out = its end. */
function markTimes(timeSec: number, info: MediaInfo) {
  const fps = info.video?.fps;
  const durUs = info.durationUs ?? Number.POSITIVE_INFINITY;
  if (!fps) return { markIn: timeSec * 1e6, markOut: Math.min(durUs, timeSec * 1e6) };
  const n = frameAt(timeSec, fps);
  const frameStart = (k: number) => Math.round((k * 1e6 * fps.den) / fps.num);
  return { markIn: frameStart(n), markOut: Math.min(durUs, frameStart(n + 1)) };
}

function errorText(code: number, info: MediaInfo): string {
  const codec = info.video?.codec ?? info.audio?.codec ?? 'unknown';
  if (code === 4) return `The preview can't decode this file (${codec}); making a proxy…`;
  if (code === 3) return `Decoding failed partway through this file (${codec}).`;
  if (code === 2) return 'The file could not be read. It may have been moved or deleted.';
  return 'Playback was aborted.';
}

function Scrubber({
  progress,
  disabled,
  waveform,
  marks,
  onSeek,
}: {
  progress: number;
  disabled: boolean;
  waveform: Waveform | null;
  marks: { from: number; to: number } | null;
  onSeek: (fraction: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const fractionAt = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    return rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  };

  return (
    <div
      ref={ref}
      className={`scrubber${disabled ? ' disabled' : ''}`}
      role="slider"
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        onSeek(fractionAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onSeek(fractionAt(e.clientX));
      }}
    >
      {waveform && <WaveformCanvas waveform={waveform} className="scrubber-wave" />}
      {marks && (
        <div
          className="scrubber-marks"
          style={{ left: `${marks.from * 100}%`, width: `${(marks.to - marks.from) * 100}%` }}
        />
      )}
      <div className="scrubber-fill" style={{ width: `${progress * 100}%` }} />
      <div className="scrubber-head" style={{ left: `${progress * 100}%` }} />
    </div>
  );
}

function Transport({
  controller,
  snap,
  info,
  item,
}: {
  controller: PlayerController;
  snap: PlayerSnapshot;
  info: MediaInfo;
  item: MediaItem;
}) {
  const fps = info.video?.fps ?? null;
  // When the element parks at its very end, show the last real frame rather than one past it.
  const current = fps
    ? formatTimecode(
        Math.min(frameAt(snap.timeSec, fps), lastFrameIndex(snap.durationSec, fps)),
        fps,
      )
    : formatDuration(snap.timeSec * 1e6, true);
  const total = fps
    ? formatTimecode(frameCount(snap.durationSec, fps), fps)
    : formatDuration(snap.durationSec * 1e6, true);
  const disabled = !snap.ready || snap.errorCode !== null;
  const stepLabel = fps ? 'frame' : '100 ms';

  return (
    <div className="transport">
      <div className="transport-buttons">
        <button
          className="tbtn"
          disabled={disabled}
          onClick={() => controller.seekToStart()}
          title="Go to start (Home)"
          aria-label="Go to start"
        >
          ⏮
        </button>
        <button
          className="tbtn"
          disabled={disabled}
          onClick={() => controller.stepFrames(-1)}
          title={`Back one ${stepLabel} (←)`}
          aria-label={`Back one ${stepLabel}`}
        >
          ◂|
        </button>
        <button
          className="tbtn play"
          disabled={disabled}
          onClick={() => controller.togglePlay()}
          title="Play/pause (Space, K)"
          aria-label={snap.rate !== 0 ? 'Pause' : 'Play'}
        >
          {snap.rate !== 0 ? '❚❚' : '▶'}
        </button>
        <button
          className="tbtn"
          disabled={disabled}
          onClick={() => controller.stepFrames(1)}
          title={`Forward one ${stepLabel} (→)`}
          aria-label={`Forward one ${stepLabel}`}
        >
          |▸
        </button>
        <button
          className="tbtn"
          disabled={disabled}
          onClick={() => controller.seekToEnd()}
          title="Go to end (End)"
          aria-label="Go to end"
        >
          ⏭
        </button>
        {snap.rate !== 0 && snap.rate !== 1 && (
          <span className="rate" aria-label="Playback speed">
            {snap.rate < 0 ? '◂ ' : ''}
            {Math.abs(snap.rate)}×
          </span>
        )}
      </div>
      {(item.markIn !== undefined || item.markOut !== undefined) && (
        <div className="marks" aria-label="Marked range">
          <span title="In (I)">I {fmtMark(item.markIn ?? 0, info)}</span>
          <span title="Out (O): last included frame">
            O {fmtMark(Math.max(0, (item.markOut ?? info.durationUs ?? 0) - 1), info)}
          </span>
          <button
            className="mark-clear"
            title="Clear marks (Alt+X)"
            aria-label="Clear marks"
            onClick={() =>
              useMediaStore
                .getState()
                .setMarks(item.path, { markIn: undefined, markOut: undefined })
            }
          >
            ×
          </button>
        </div>
      )}
      <div className="timecode" aria-label="Timecode">
        <span className="tc-current">{current}</span>
        <span className="tc-sep">/</span>
        <span className="tc-total">{total}</span>
      </div>
    </div>
  );
}

function fmtMark(us: number, info: MediaInfo): string {
  const fps = info.video?.fps;
  return fps ? formatTimecode(frameAt(us / 1e6, fps), fps) : formatDuration(us, true);
}

/**
 * Window-level shortcuts for the viewer. Inactive while the timeline panel owns the keyboard
 * or while typing in a field.
 */
function usePlayerShortcuts(controller: PlayerController, info: MediaInfo, path: string) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUiStore.getState();
      if (isTypingTarget(e.target) || ui.activePanel === 'timeline' || ui.viewerMode !== 'source') {
        return;
      }
      const setMarks = (m: { markIn?: number; markOut?: number }) =>
        useMediaStore.getState().setMarks(path, m);

      if (e.altKey && e.key.toLowerCase() === 'x') {
        setMarks({ markIn: undefined, markOut: undefined });
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const big = e.shiftKey ? 10 : 1;
      const marks = () => markTimes(controller.getSnapshot().timeSec, info);
      switch (e.key) {
        case 'i':
        case 'I':
          setMarks({ markIn: marks().markIn });
          break;
        case 'o':
        case 'O':
          setMarks({ markOut: marks().markOut });
          break;
        case ' ':
          controller.togglePlay();
          break;
        case 'k':
        case 'K':
          controller.shuttle('k');
          break;
        case 'j':
        case 'J':
          controller.shuttle('j');
          break;
        case 'l':
        case 'L':
          controller.shuttle('l');
          break;
        case 'ArrowLeft':
          controller.stepFrames(-big);
          break;
        case 'ArrowRight':
          controller.stepFrames(big);
          break;
        case 'Home':
          controller.seekToStart();
          break;
        case 'End':
          controller.seekToEnd();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller, info, path]);
}
