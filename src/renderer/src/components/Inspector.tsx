import type { ReactNode } from 'react';
import type { MediaInfo } from '@shared/media';
import { formatBitRate, formatBytes, formatDuration, formatFps } from '../lib/format';
import { useMediaStore, type MediaItem } from '../state/media';
import { useTimelineStore } from '../state/timeline';
import { useUiStore } from '../state/ui';
import { ClipInspector } from './ClipInspector';
import { WaveformCanvas } from './WaveformCanvas';

export function Inspector() {
  const item = useMediaStore((s) => s.items.find((i) => i.path === s.selectedPath));
  // With the timeline in charge and one clip selected, show that clip's properties.
  const clip = useTimelineStore((s) =>
    s.selection.length === 1 ? s.timeline.clips.find((c) => c.id === s.selection[0]) : undefined,
  );
  const timelineActive = useUiStore((s) => s.activePanel === 'timeline');

  if (clip && timelineActive) {
    return (
      <section className="panel inspector">
        <div className="panel-header">
          <h2>Clip</h2>
        </div>
        <ClipInspector clip={clip} />
      </section>
    );
  }

  return (
    <section className="panel inspector">
      <div className="panel-header">
        <h2>Inspector</h2>
      </div>
      {!item ? (
        <p className="placeholder">No clip selected</p>
      ) : (
        <div className="inspector-body">
          {item.thumbnail && <img className="inspector-thumb" src={item.thumbnail} alt="" />}
          {item.waveform && <WaveformCanvas waveform={item.waveform} className="inspector-wave" />}
          <dl className="props">
            <Prop label="File">{item.name}</Prop>
            <Prop label="Path">
              <span className="path">{item.path}</span>
            </Prop>
            {item.status === 'probing' && <Prop label="Status">Reading…</Prop>}
            {item.status === 'error' && (
              <Prop label="Error">
                <span className="error-text">{item.error}</span>
              </Prop>
            )}
            {item.status === 'missing' && (
              <>
                <Prop label="Status">
                  <span className="error-text">Missing: not found at this path</span>
                </Prop>
                <Prop label="Type">{item.saved?.kind}</Prop>
                {item.saved?.durationUs != null && (
                  <Prop label="Duration">{formatDuration(item.saved.durationUs, true)}</Prop>
                )}
              </>
            )}
            {item.info && item.info.kind !== 'image' && (
              <Prop label="Preview">{previewText(item)}</Prop>
            )}
            {item.info && <MediaProps info={item.info} />}
          </dl>
        </div>
      )}
    </section>
  );
}

function previewText(item: MediaItem): ReactNode {
  const reason = item.info?.proxyReason;
  const proxy = item.proxy;
  if (!proxy) return 'Original file';
  const why = reason ?? 'the original could not be decoded';
  if (proxy.status === 'generating') {
    return `Making 540p proxy (${Math.round(proxy.progress * 100)}%): ${why}`;
  }
  if (proxy.status === 'error')
    return <span className="error-text">Proxy failed: {proxy.error}</span>;
  return `540p proxy: ${why}`;
}

function MediaProps({ info }: { info: MediaInfo }) {
  const { video, audio } = info;
  return (
    <>
      <Prop label="Type">{info.kind}</Prop>
      <Prop label="Container">{info.container}</Prop>
      {info.durationUs !== null && (
        <Prop label="Duration">{formatDuration(info.durationUs, true)}</Prop>
      )}
      <Prop label="Size">{formatBytes(info.sizeBytes)}</Prop>
      {info.bitRate !== null && <Prop label="Bit rate">{formatBitRate(info.bitRate)}</Prop>}

      {video && (
        <>
          <dt className="group">Video</dt>
          <dd className="group" />
          <Prop label="Codec">{video.codec}</Prop>
          <Prop label="Resolution">
            {video.displayWidth}×{video.displayHeight}
            {video.rotation !== 0 && ` (rotated ${video.rotation}°)`}
          </Prop>
          {info.kind !== 'image' && (
            <Prop label="Frame rate">
              {formatFps(video.fps)}
              {video.fps && video.fps.den !== 1 && ` (${video.fps.num}/${video.fps.den})`}
            </Prop>
          )}
          {video.pixFmt && <Prop label="Pixel format">{video.pixFmt}</Prop>}
        </>
      )}

      {audio && (
        <>
          <dt className="group">Audio</dt>
          <dd className="group" />
          <Prop label="Codec">{audio.codec}</Prop>
          <Prop label="Sample rate">{audio.sampleRate.toLocaleString()} Hz</Prop>
          <Prop label="Channels">
            {audio.channels}
            {audio.channelLayout && ` (${audio.channelLayout})`}
          </Prop>
        </>
      )}
    </>
  );
}

function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}
