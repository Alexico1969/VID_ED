import { useEffect, useState } from 'react';
import {
  ENCODER_LABELS,
  GPU_FAMILIES,
  gpuEncoderName,
  PRESET_IDS,
  PRESETS,
  sizeOptions,
  type EncoderId,
} from '@shared/export';
import { formatDuration } from '../lib/format';
import { etaSeconds, useExportStore } from '../state/export';
import { useTimelineStore } from '../state/timeline';
import { timelineEnd } from '../timeline/ops';

export function ExportDialog() {
  const s = useExportStore();
  const width = useTimelineStore((t) => t.timeline.width);
  const height = useTimelineStore((t) => t.timeline.height);
  const endUs = useTimelineStore((t) => timelineEnd(t.timeline));
  const sizes = sizeOptions(width, height);
  const busy = s.status === 'running' || s.status === 'choosing';

  // Wall clock, refreshed once a second while running so elapsed/ETA stay current.
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (s.status !== 'running') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [s.status]);

  useEffect(() => {
    if (!s.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useExportStore.getState().closeDialog();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.open]);

  // Which hardware encoders work (main test-encodes once and caches the answer).
  const [gpu, setGpu] = useState<string[] | null>(null);
  useEffect(() => {
    if (!s.open) return;
    let live = true;
    void window.api.gpuEncoders().then((list) => live && setGpu(list));
    return () => {
      live = false;
    };
  }, [s.open]);
  const families: EncoderId[] = [
    'software',
    ...GPU_FAMILIES.filter((f) => {
      const name = gpuEncoderName(s.presetId, f);
      return name !== null && (gpu ?? []).includes(name);
    }),
  ];

  if (!s.open) return null;

  const elapsed = s.startedAt ? Math.max(0, (s.finishedAt ?? now) - s.startedAt) : 0;
  const eta = s.status === 'running' ? etaSeconds(s.progress, elapsed) : null;

  return (
    <div className="modal-backdrop" onMouseDown={() => s.closeDialog()}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="export-title">Export timeline</h2>
        <p className="placeholder">
          {formatDuration(endUs, true)} · uses the original files, not preview proxies
        </p>

        <fieldset className="presets" disabled={busy}>
          <legend>Format</legend>
          {PRESET_IDS.map((id) => (
            <label key={id} className={`preset${s.presetId === id ? ' selected' : ''}`}>
              <input
                type="radio"
                name="preset"
                checked={s.presetId === id}
                onChange={() => s.setPreset(id)}
              />
              <span className="preset-label">{PRESETS[id].label}</span>
              <span className="preset-desc">{PRESETS[id].description}</span>
            </label>
          ))}
        </fieldset>

        <label className="field">
          <span>Size</span>
          <select
            value={Math.min(s.sizeIndex, sizes.length - 1)}
            disabled={busy}
            onChange={(e) => s.setSize(Number(e.target.value))}
          >
            {sizes.map((o, i) => (
              <option key={o.label} value={i}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Encoder</span>
          <select
            value={families.includes(s.encoder) ? s.encoder : 'software'}
            disabled={busy || families.length === 1}
            onChange={(e) => s.setEncoder(e.target.value as EncoderId)}
          >
            {families.map((f) => (
              <option key={f} value={f}>
                {ENCODER_LABELS[f]}
              </option>
            ))}
          </select>
          {gpu === null && <span className="hint">Checking for GPU encoders…</span>}
          {gpu !== null && families.length === 1 && s.presetId !== 'prores' && (
            <span className="hint">No working GPU encoder found; using the CPU.</span>
          )}
        </label>

        {(s.status === 'running' || s.status === 'done') && (
          <div className="export-progress">
            <div
              className="progress-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(s.progress * 100)}
            >
              <div className="progress-fill" style={{ width: `${s.progress * 100}%` }} />
            </div>
            <div className="progress-text">
              <span>{Math.round(s.progress * 100)}%</span>
              <span>
                {formatDuration(elapsed * 1000)} elapsed
                {eta !== null && ` · about ${formatDuration(eta * 1e6)} left`}
              </span>
            </div>
          </div>
        )}

        {s.status === 'done' && s.outputPath && (
          <p className="export-done">
            Saved <span className="path">{s.outputPath}</span>
          </p>
        )}
        {s.status === 'cancelled' && <p className="placeholder">Export cancelled.</p>}
        {s.status === 'error' && <p className="error-text export-error">{s.error}</p>}

        <div className="modal-actions">
          {s.status === 'running' ? (
            <button className="btn" onClick={() => s.cancel()}>
              Cancel export
            </button>
          ) : (
            <>
              {s.status === 'done' && s.outputPath && (
                <button className="btn" onClick={() => void window.api.revealExport(s.outputPath!)}>
                  Show in folder
                </button>
              )}
              <button className="btn" onClick={() => s.closeDialog()} disabled={busy}>
                Close
              </button>
              <button
                className="btn primary"
                onClick={() => void s.start()}
                disabled={busy || endUs === 0}
              >
                {s.status === 'done' ? 'Export again…' : 'Export…'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
