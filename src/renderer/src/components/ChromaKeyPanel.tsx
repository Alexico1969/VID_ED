import { useEffect } from 'react';
import {
  DEFAULT_KEY,
  MAX_BLEND,
  MIN_SIMILARITY,
  spillChannel,
  type ChromaKey,
} from '@shared/chromaKey';
import type { Clip } from '@shared/timeline';
import { useTimelineStore } from '../state/timeline';
import { useUiStore } from '../state/ui';
import { Slider } from './ClipInspector';

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The Chroma key tab: makes a colour of the selected clip see-through. */
export function ChromaKeyPanel() {
  const clip = useTimelineStore((s) =>
    s.selection.length === 1 ? s.timeline.clips.find((c) => c.id === s.selection[0]) : undefined,
  );
  const lowestVideo = useTimelineStore(
    (s) => s.timeline.tracks.filter((t) => t.kind === 'video').at(-1)?.id,
  );
  const picking = useUiStore((s) => s.pickingKey);
  const showMatte = useUiStore((s) => s.showMatte);

  // Stop picking when the clip it was for is no longer selected.
  useEffect(() => {
    if (picking && picking !== clip?.id) useUiStore.getState().setPickingKey(null);
  }, [picking, clip?.id]);

  const keyable = !!clip && (clip.kind === 'video' || clip.kind === 'image');

  return (
    <section className="panel library chroma-key">
      <div className="panel-header">
        <h2>Chroma key</h2>
      </div>
      {!keyable ? (
        <p className="library-hint">
          Select one video or image clip on the timeline. Put it on V2 (or higher) over your
          background, then make its backdrop colour see-through here.
        </p>
      ) : (
        <KeyControls
          clip={clip}
          onLowest={clip.trackId === lowestVideo}
          picking={picking === clip.id}
          showMatte={showMatte}
        />
      )}
    </section>
  );
}

function KeyControls(props: {
  clip: Clip;
  onLowest: boolean;
  picking: boolean;
  showMatte: boolean;
}) {
  const { clip, onLowest, picking, showMatte } = props;
  const key = clip.chromaKey;
  const ui = useUiStore.getState();
  const update = (next: ChromaKey | null, coalesce?: string) =>
    useTimelineStore.getState().updateClip(clip.id, { chromaKey: next }, coalesce);
  const set = (patch: Partial<ChromaKey>, field?: string) =>
    update({ ...(key ?? DEFAULT_KEY), ...patch }, field ? `${clip.id}:key:${field}` : undefined);
  const pick = () => {
    ui.setViewerMode('timeline');
    ui.setPickingKey(picking ? null : clip.id);
  };
  const spill = spillChannel(key?.color ?? DEFAULT_KEY.color);

  return (
    <div className="key-controls">
      <p className="library-hint">
        <strong>{clip.name}</strong>
      </p>
      <label className="key-toggle">
        <input
          type="checkbox"
          checked={!!key}
          onChange={(e) => update(e.target.checked ? DEFAULT_KEY : null)}
        />{' '}
        Chroma key on
      </label>
      {onLowest && (
        <p className="hint warn">
          This clip is on the bottom video track, so only black shows through. Drag it to V2 and put
          the background on V1.
        </p>
      )}

      <div className="key-color-row">
        <span className="slider-label">Key colour</span>
        <input
          type="color"
          aria-label="Key colour"
          value={key?.color ?? DEFAULT_KEY.color}
          onChange={(e) => set({ color: e.target.value }, 'color')}
        />
        <button
          className={`btn${picking ? ' active' : ''}`}
          onClick={pick}
          title="Then click the colour to remove in the program viewer"
        >
          {picking ? 'Cancel pick' : 'Pick from preview'}
        </button>
      </div>
      {picking && (
        <p className="hint">
          Click the backdrop in the viewer (with the playhead over this clip). Esc cancels.
        </p>
      )}

      <fieldset className="key-sliders" disabled={!key}>
        <Slider
          label="Tolerance"
          value={key?.similarity ?? DEFAULT_KEY.similarity}
          min={MIN_SIMILARITY}
          max={1}
          step={0.005}
          format={pct}
          onChange={(v) => set({ similarity: v }, 'similarity')}
          reset={DEFAULT_KEY.similarity}
        />
        <Slider
          label="Edge softness"
          value={key?.blend ?? DEFAULT_KEY.blend}
          min={0}
          max={MAX_BLEND}
          step={0.005}
          format={pct}
          onChange={(v) => set({ blend: v }, 'blend')}
          reset={DEFAULT_KEY.blend}
        />
        <Slider
          label="Spill removal"
          value={key?.spill ?? DEFAULT_KEY.spill}
          min={0}
          max={1}
          step={0.01}
          format={pct}
          onChange={(v) => set({ spill: v }, 'spill')}
          reset={DEFAULT_KEY.spill}
        />
        {!spill && <p className="hint">Spill removal only works on green or blue key colours.</p>}
        <label className="key-toggle">
          <input
            type="checkbox"
            checked={showMatte}
            onChange={(e) => ui.setShowMatte(e.target.checked)}
          />{' '}
          Show matte (white = kept, black = see-through)
        </label>
      </fieldset>
      <p className="library-hint">
        Raise Tolerance until the backdrop is gone; add Edge softness for smoother edges.
        Double-click a slider to reset it.
      </p>
    </div>
  );
}
