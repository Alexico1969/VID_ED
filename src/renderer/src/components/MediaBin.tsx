import { useRef, useState, type DragEvent } from 'react';
import { formatDuration, formatFps } from '../lib/format';
import { useMediaStore, type MediaItem } from '../state/media';
import { WaveformCanvas } from './WaveformCanvas';

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

export function MediaBin() {
  const items = useMediaStore((s) => s.items);
  const importPaths = useMediaStore((s) => s.importPaths);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const openDialog = async () => {
    const paths = await window.api.openMediaDialog();
    await importPaths(paths);
  };

  return (
    <section
      className={`panel media-bin${dragging ? ' dragging' : ''}`}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => window.api.getPathForFile(f))
          .filter(Boolean);
        void importPaths(paths);
      }}
    >
      <div className="panel-header">
        <h2>Media</h2>
        <button className="btn" onClick={() => void openDialog()}>
          Import…
        </button>
      </div>

      {items.length === 0 ? (
        <div className="empty-drop">
          <p>Drop video, audio or image files here</p>
          <p className="placeholder">or use Import…</p>
        </div>
      ) : (
        <ul className="media-list" aria-label="Media">
          {items.map((item) => (
            <li key={item.path}>
              <MediaCard item={item} />
            </li>
          ))}
        </ul>
      )}

      {dragging && <div className="drop-overlay">Drop to import</div>}
    </section>
  );
}

function MediaCard({ item }: { item: MediaItem }) {
  const selected = useMediaStore((s) => s.selectedPath === item.path);
  const select = useMediaStore((s) => s.select);
  const remove = useMediaStore((s) => s.remove);
  const { info } = item;

  return (
    <button
      className={`media-card${selected ? ' selected' : ''}${item.status === 'error' ? ' failed' : ''}`}
      title={`${item.path}\nDelete to remove from the bin`}
      onClick={() => select(item.path)}
      onKeyDown={(e) => {
        if (e.key === 'Delete' || e.key === 'Backspace') remove(item.path);
      }}
    >
      <div className="thumb">
        <Thumb item={item} />
        {info?.durationUs != null && (
          <span className="duration">{formatDuration(info.durationUs)}</span>
        )}
      </div>
      <div className="card-meta">
        <div className="name">{item.name}</div>
        <div className={`sub${item.status === 'error' ? ' error-text' : ''}`}>{summary(item)}</div>
      </div>
    </button>
  );
}

function Thumb({ item }: { item: MediaItem }) {
  if (item.status === 'probing') return <span className="thumb-label">…</span>;
  if (item.status === 'error') return <span className="thumb-label error-text">!</span>;
  if (item.thumbnail) return <img src={item.thumbnail} alt="" draggable={false} />;
  if (item.info?.kind === 'audio' && item.waveform) {
    return <WaveformCanvas waveform={item.waveform} className="thumb-wave" />;
  }
  if (item.thumbnail === undefined && item.info?.video)
    return <span className="thumb-label">…</span>;
  return <span className="thumb-label">{item.info?.kind ?? ''}</span>;
}

function summary(item: MediaItem): string {
  if (item.status === 'probing') return 'Reading…';
  if (item.status === 'error' || !item.info) return item.error ?? 'Failed';
  const { kind, video, audio } = item.info;
  if (kind === 'audio' && audio) {
    return `${(audio.sampleRate / 1000).toFixed(1)} kHz · ${audio.channels}ch · ${audio.codec}`;
  }
  if (!video) return kind;
  const size = `${video.displayWidth}×${video.displayHeight}`;
  return kind === 'image'
    ? `${size} · ${video.codec}`
    : `${size} · ${formatFps(video.fps)} fps · ${video.codec}`;
}
