import { useEffect } from 'react';
import { SHORTCUTS } from '../lib/shortcuts';
import { useUiStore } from '../state/ui';

/** The keyboard shortcut map (? or F1). */
export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsOpen);
  const close = () => useUiStore.getState().setShortcutsOpen(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <div
        className="modal shortcuts"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button className="btn" onClick={close}>
            Close
          </button>
        </div>
        <div className="shortcut-groups">
          {SHORTCUTS.map((g) => (
            <section key={g.title} className="shortcut-group">
              <h3>{g.title}</h3>
              {g.note && <p className="hint">{g.note}</p>}
              <dl>
                {g.items.map((it) => (
                  <div key={it.action} className="shortcut-row">
                    <dt>
                      {it.keys.map((k, i) => (
                        <kbd key={i}>{k}</kbd>
                      ))}
                    </dt>
                    <dd>{it.action}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
