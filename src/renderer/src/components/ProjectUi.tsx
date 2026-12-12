import { useEffect, useRef, useState } from 'react';
import type { RecentProject } from '@shared/ipc';
import { useProjectStore } from '../state/project';

/** Project name with an unsaved-changes dot, plus New/Open/Save. */
export function ProjectBar() {
  const name = useProjectStore((s) => s.name);
  const dirty = useProjectStore((s) => s.dirty);
  const busy = useProjectStore((s) => s.busy);
  const path = useProjectStore((s) => s.path);
  const p = useProjectStore.getState();
  return (
    <div className="project-bar">
      <span className="project-name" title={path ?? 'Not saved yet'}>
        {name}
        {dirty && (
          <span className="dirty-dot" aria-label="Unsaved changes" title="Unsaved changes">
            •
          </span>
        )}
      </span>
      <button
        className="btn"
        disabled={busy}
        onClick={() => void p.newProject()}
        title="New project (Ctrl+N)"
      >
        New
      </button>
      <button
        className="btn"
        disabled={busy}
        onClick={() => void p.open()}
        title="Open project (Ctrl+O)"
      >
        Open…
      </button>
      <RecentMenu disabled={busy} />
      <button className="btn" disabled={busy} onClick={() => void p.save()} title="Save (Ctrl+S)">
        Save
      </button>
      <button
        className="btn"
        disabled={busy}
        onClick={() => void p.saveAs()}
        title="Save as (Ctrl+Shift+S)"
      >
        Save As…
      </button>
    </div>
  );
}

/** "Recent ▾": the last few projects saved or opened, one click to open. */
function RecentMenu({ disabled }: { disabled: boolean }) {
  const [list, setList] = useState<RecentProject[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const open = list !== null;

  // Close on a click elsewhere or Esc.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setList(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setList(null);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = async () => {
    if (open) return setList(null);
    setList(await window.api.recentProjects().catch(() => []));
  };
  const pick = (r: RecentProject) => {
    setList(null);
    void useProjectStore.getState().open(r.path);
  };

  return (
    <div className="recent-menu" ref={ref}>
      <button
        className={`btn${open ? ' active' : ''}`}
        disabled={disabled}
        onClick={() => void toggle()}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Open a recent project"
      >
        Recent ▾
      </button>
      {open && (
        <div className="recent-list" role="menu">
          {list.length === 0 ? (
            <div className="recent-empty">Projects you save or open will show here.</div>
          ) : (
            list.map((r) => (
              <button
                key={r.path}
                role="menuitem"
                className={`recent-item${r.exists ? '' : ' missing'}`}
                onClick={() => pick(r)}
                title={r.path}
              >
                <span className="recent-name">
                  {r.name}
                  {!r.exists && <span className="recent-tag">not found</span>}
                </span>
                <span className="recent-folder">{r.folder}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function NoticeBar() {
  const notices = useProjectStore((s) => s.notices);
  if (notices.length === 0) return null;
  return (
    <div className="notices" role="status">
      {notices.map((n, i) => (
        <div key={`${i}:${n}`} className="notice">
          <span>{n}</span>
          <button
            className="notice-close"
            aria-label="Dismiss"
            onClick={() => useProjectStore.getState().dismissNotice(i)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/** Offered at startup when the last session left unsaved work behind. */
export function RecoveryDialog() {
  const recovery = useProjectStore((s) => s.recovery);
  if (!recovery) return null;
  const when = recovery.savedAt ? new Date(recovery.savedAt).toLocaleString() : 'recently';
  const what = recovery.projectPath
    ? `“${recovery.projectPath.split(/[\\/]/).pop()}”`
    : 'an unsaved project';
  const clips = recovery.project.timeline.clips.length;
  const p = useProjectStore.getState();
  return (
    <div className="modal-backdrop">
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="recover-title">
        <h2 id="recover-title">Recover unsaved changes?</h2>
        <p>
          {`VideoEd didn’t close normally last time. There are unsaved changes to ${what} from ${when} (${clips} clip${clips === 1 ? '' : 's'}).`}
        </p>
        <div className="modal-actions">
          <button className="btn" onClick={() => void p.discardRecovery()}>
            Discard
          </button>
          <button className="btn primary" onClick={() => void p.recover()}>
            Recover
          </button>
        </div>
      </div>
    </div>
  );
}
