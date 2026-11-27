import { useEffect, useState } from 'react';
import type { FfmpegStatus } from '@shared/ipc';
import { Inspector } from './components/Inspector';
import { MediaBin } from './components/MediaBin';
import { Timeline } from './components/Timeline';
import { Viewer } from './components/Viewer';
import { useTimelineStore } from './state/timeline';
import { isTypingTarget } from './state/ui';

type Status =
  | { state: 'loading' }
  | { state: 'done'; result: FfmpegStatus }
  | { state: 'error'; message: string };

export function App() {
  const [status, setStatus] = useState<Status>({ state: 'loading' });

  useEffect(() => {
    window.api
      .detectFfmpeg()
      .then((result) => setStatus({ state: 'done', result }))
      .catch((err: unknown) => setStatus({ state: 'error', message: String(err) }));
  }, []);

  // Undo/redo work from any panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      const tl = useTimelineStore.getState();
      if (k === 'z' && !e.shiftKey) tl.undo();
      else if ((k === 'z' && e.shiftKey) || k === 'y') tl.redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">VideoEd</span>
        <FfmpegBadge status={status} />
      </header>

      <main className="workspace">
        <MediaBin />
        <Viewer />
        <Inspector />
        <Timeline />
      </main>

      {status.state === 'done' && status.result.errors.length > 0 && (
        <footer className="errors">
          {status.result.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </footer>
      )}
    </div>
  );
}

function FfmpegBadge({ status }: { status: Status }) {
  if (status.state === 'loading') return <span className="badge">Checking FFmpeg…</span>;
  if (status.state === 'error') return <span className="badge bad">FFmpeg check failed</span>;
  const { ffmpeg, ffprobe } = status.result;
  if (ffmpeg && ffprobe) {
    return (
      <span className="badge ok" title={`ffmpeg: ${ffmpeg.path}\nffprobe: ${ffprobe.path}`}>
        FFmpeg {ffmpeg.version.split('-')[0]}
      </span>
    );
  }
  return <span className="badge bad">FFmpeg not found</span>;
}
