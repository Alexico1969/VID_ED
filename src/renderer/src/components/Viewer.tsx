import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MediaInfo, Waveform } from '@shared/media';
import { mediaUrl } from '@shared/mediaUrl';
import { formatDuration } from '../lib/format';
import { frameAt, frameCount, formatTimecode, lastFrameIndex } from '../lib/timecode';
import { PlayerController, type PlayerSnapshot } from '../player/controller';
import { useMediaStore } from '../state/media';
import { WaveformCanvas } from './WaveformCanvas';

/** Source viewer for the clip selected in the media bin. */
export function Viewer() {
  const item = useMediaStore((s) => s.items.find((i) => i.path === s.selectedPath));
  const info = item?.status === 'ready' ? item.info : undefined;

  return (
    <section className="panel preview">
      <div className="panel-header">
        <h2>Preview</h2>
        {info && <span className="clip-name">{info.name}</span>}
      </div>
      {!info ? (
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
        // Keyed so each clip gets a fresh controller and media element.
        <Player key={info.id} info={info} waveform={item?.waveform ?? null} />
      )}
    </section>
  );
}

function Player({ info, waveform }: { info: MediaInfo; waveform: Waveform | null }) {
  const [controller] = useState(
    () =>
      new PlayerController({
        fps: info.video?.fps ?? null,
        durationSec: info.durationUs !== null ? info.durationUs / 1e6 : null,
      }),
  );
  const snap = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  usePlayerShortcuts(controller);

  const attach = useCallback(
    (el: HTMLMediaElement | null) => {
      if (!el) return;
      controller.attach(el);
      return () => controller.detach();
    },
    [controller],
  );

  const src = mediaUrl(info.id);
  const progress = snap.durationSec > 0 ? snap.timeSec / snap.durationSec : 0;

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
        onSeek={(p) => controller.seek(p * snap.durationSec)}
      />
      <Transport controller={controller} snap={snap} info={info} />
    </>
  );
}

function errorText(code: number, info: MediaInfo): string {
  const codec = info.video?.codec ?? info.audio?.codec ?? 'unknown';
  if (code === 4) {
    return `The preview can't decode this file (${codec}). Proxy playback is planned for phase 4.`;
  }
  if (code === 3) return `Decoding failed partway through this file (${codec}).`;
  if (code === 2) return 'The file could not be read. It may have been moved or deleted.';
  return 'Playback was aborted.';
}

function Scrubber({
  progress,
  disabled,
  waveform,
  onSeek,
}: {
  progress: number;
  disabled: boolean;
  waveform: Waveform | null;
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
      <div className="scrubber-fill" style={{ width: `${progress * 100}%` }} />
      <div className="scrubber-head" style={{ left: `${progress * 100}%` }} />
    </div>
  );
}

function Transport({
  controller,
  snap,
  info,
}: {
  controller: PlayerController;
  snap: PlayerSnapshot;
  info: MediaInfo;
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
      <div className="timecode" aria-label="Timecode">
        <span className="tc-current">{current}</span>
        <span className="tc-sep">/</span>
        <span className="tc-total">{total}</span>
      </div>
    </div>
  );
}

/** Window-level shortcuts for the active viewer. Ignored while typing in a field. */
function usePlayerShortcuts(controller: PlayerController) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;

      const big = e.shiftKey ? 10 : 1;
      switch (e.key) {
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
  }, [controller]);
}
