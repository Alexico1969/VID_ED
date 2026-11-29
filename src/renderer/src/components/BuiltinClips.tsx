import { useEffect, useState } from 'react';
import type { BuiltinClip } from '@shared/ipc';
import type { MediaInfo } from '@shared/media';
import { errorMessage, formatDuration } from '../lib/format';
import { useMediaStore } from '../state/media';
import { useProjectStore } from '../state/project';
import { useTimelineStore } from '../state/timeline';
import { showOnTimeline } from '../state/ui';

interface ClipCard extends BuiltinClip {
  info?: MediaInfo;
  thumbnail?: string | null;
  error?: string;
}

/** Loaded once per session: the folder doesn't change while the app runs. */
let cache: Promise<ClipCard[]> | null = null;

function loadClips(): Promise<ClipCard[]> {
  cache ??= window.api.builtinClips().then((clips) =>
    Promise.all(
      clips.map(async (c): Promise<ClipCard> => {
        try {
          const info = await window.api.probeMedia(c.path);
          const thumbnail = info.video ? await window.api.mediaThumbnail(info.id) : null;
          return { ...c, info, thumbnail };
        } catch (err) {
          return { ...c, error: errorMessage(err) };
        }
      }),
    ),
  );
  return cache;
}

/**
 * Puts a built-in clip in the bin (so the project saves it like any other media) and appends
 * it to the end of the timeline.
 */
export async function addBuiltinClip(path: string): Promise<void> {
  const media = useMediaStore.getState();
  await media.importPaths([path]);
  const item = useMediaStore.getState().items.find((i) => i.path === path);
  if (!item?.info) throw new Error(item?.error ?? 'The clip could not be read');
  useTimelineStore.getState().appendMedia(item.info);
  showOnTimeline();
}

/** The clips shipped with VideoEd, each one click from the timeline. */
export function BuiltinClips() {
  const [clips, setClips] = useState<ClipCard[] | null>(null);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadClips().then((c) => live && setClips(c));
    return () => {
      live = false;
    };
  }, []);

  if (!clips || clips.length === 0) return null;

  const add = async (c: ClipCard) => {
    setBusy(c.path);
    try {
      await addBuiltinClip(c.path);
    } catch (err) {
      useProjectStore.getState().addNotice(`Couldn't add ${c.name}: ${errorMessage(err)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="builtin">
      <button className="builtin-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`chevron${open ? ' open' : ''}`} aria-hidden>
          ▸
        </span>
        Built-in clips <span className="count">{clips.length}</span>
      </button>
      {open && (
        <ul className="builtin-list" aria-label="Built-in clips">
          {clips.map((c) => (
            <li key={c.path} className="builtin-row">
              <div className="thumb small">
                {c.thumbnail ? (
                  <img src={c.thumbnail} alt="" draggable={false} />
                ) : (
                  <span className="thumb-label">{c.error ? '!' : '…'}</span>
                )}
                {c.info?.durationUs != null && (
                  <span className="duration">{formatDuration(c.info.durationUs)}</span>
                )}
              </div>
              <div className="builtin-name" title={c.error ?? c.path}>
                {c.name}
              </div>
              <button
                className="btn primary builtin-add"
                disabled={!!c.error || busy !== null}
                onClick={() => void add(c)}
                title="Add to the end of the timeline"
              >
                {busy === c.path ? '…' : '+ Add'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
