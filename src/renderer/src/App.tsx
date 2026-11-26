import { useEffect, useState } from 'react';
import type { FfmpegStatus } from '@shared/ipc';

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
        <section className="panel media-bin">
          <h2>Media</h2>
          <p className="placeholder">Import comes in phase 1</p>
        </section>
        <section className="panel preview">
          <h2>Preview</h2>
          <div className="viewer" />
        </section>
        <section className="panel inspector">
          <h2>Inspector</h2>
          <p className="placeholder">No clip selected</p>
        </section>
        <section className="panel timeline">
          <h2>Timeline</h2>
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
