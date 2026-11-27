import { useEffect, useState } from 'react';
import type { FfmpegStatus } from '@shared/ipc';
import { Inspector } from './components/Inspector';
import { MediaBin } from './components/MediaBin';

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

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">VideoEd</span>
        <FfmpegBadge status={status} />
      </header>

      <main className="workspace">
        <MediaBin />
        <section className="panel preview">
          <div className="panel-header">
            <h2>Preview</h2>
          </div>
          <div className="viewer" />
        </section>
        <Inspector />
        <section className="panel timeline">
          <div className="panel-header">
            <h2>Timeline</h2>
          </div>
          <p className="placeholder">Timeline comes in phase 3</p>
        </section>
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
