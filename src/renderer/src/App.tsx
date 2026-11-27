import { useEffect, useState } from 'react';
import type { FfmpegStatus } from '@shared/ipc';
import { ExportDialog } from './components/ExportDialog';
import { Inspector } from './components/Inspector';
import { MediaBin } from './components/MediaBin';
import { Timeline } from './components/Timeline';
import { Viewer } from './components/Viewer';
import { useExportStore } from './state/export';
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
      if (useExportStore.getState().open) return; // the export dialog is modal
      const k = e.key.toLowerCase();
      const tl = useTimelineStore.getState();
      if (k === 'z' && !e.shiftKey) tl.undo();
      else if ((k === 'z' && e.shiftKey) || k === 'y') tl.redo();
      else if (k === 'm' && !e.shiftKey) useExportStore.getState().openDialog();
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
        <div className="topbar-actions">
          <ExportButton ffmpegReady={status.state === 'done' && !!status.result.ffmpeg} />
          <FfmpegBadge status={status} />
        </div>
      </header>

      <main className="workspace">
        <MediaBin />
        <Viewer />
        <Inspector />
        <Timeline />
      </main>
      <ExportDialog />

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

function ExportButton({ ffmpegReady }: { ffmpegReady: boolean }) {
  const empty = useTimelineStore((s) => s.timeline.clips.length === 0);
  const running = useExportStore((s) => s.status === 'running');
  const progress = useExportStore((s) => s.progress);
  const open = useExportStore((s) => s.openDialog);
  return (
    <button
      className="btn primary"
      disabled={(empty || !ffmpegReady) && !running}
      onClick={open}
      title={empty ? 'Add clips to the timeline to export' : 'Export the timeline (Ctrl+M)'}
    >
      {running ? `Exporting ${Math.round(progress * 100)}%` : 'Export…'}
    </button>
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
