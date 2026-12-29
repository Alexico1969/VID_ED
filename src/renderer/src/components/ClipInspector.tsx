import type { ReactNode } from 'react';
import { bannerDesign } from '@shared/banner';
import { blockTextColor, BLOCK_STYLES, clampRect } from '@shared/block';
import { BRANDS } from '@shared/brand';
import { TEXT_FX, textFxDef, textFxInfo } from '@shared/textFx';
import { STINGERS } from '@shared/stinger';
import { MAX_LOGO_US } from '@shared/logoTransition';
import {
  dbAt,
  MAX_DB,
  MAX_SPEED,
  MIN_DB,
  MIN_SPEED,
  NEUTRAL_COLOR,
  speedOf,
  transitionHalf,
} from '@shared/effects';
import type {
  BlockRect,
  BlockStyle,
  Clip,
  ClipColor,
  LogoBrand,
  TextFxTemplate,
  TitlePosition,
  TitleStyle,
} from '@shared/timeline';
import { formatDuration } from '../lib/format';
import { formatTimecode, frameAt } from '../lib/timecode';
import { itemForMedia, useMediaStore } from '../state/media';
import { useStingerStore } from '../state/stingers';
import { useTimelineStore } from '../state/timeline';

const secs = (us: number) => Number((us / 1e6).toFixed(2));

/** Properties of the single selected timeline clip. */
export function ClipInspector({ clip }: { clip: Clip }) {
  const tl = useTimelineStore((s) => s.timeline);
  const playheadUs = useTimelineStore((s) => s.playheadUs);
  const hasMediaAudio = useMediaStore((s) => !!itemForMedia(s.items, clip.mediaId)?.info?.audio);
  const update = useTimelineStore.getState().updateClip;
  const { fps } = tl;

  const visual = clip.kind !== 'audio';
  const audible = clip.kind === 'audio' || (clip.kind === 'video' && hasMediaAudio);
  const timed = clip.kind === 'video' || clip.kind === 'audio';
  const prev = tl.clips.find(
    (c) => c.trackId === clip.trackId && c.start + c.duration === clip.start,
  );
  const effectiveTransition = transitionHalf(prev, clip) * 2;
  const stingerReady = useStingerStore((s) => !!clip.stinger && !!s.table[clip.stinger]);
  const color = clip.color ?? NEUTRAL_COLOR;
  const setColor = (k: keyof ClipColor, v: number) =>
    update(clip.id, { color: { ...color, [k]: v } }, `${clip.id}:color:${k}`);

  return (
    <div className="inspector-body clip-inspector">
      <dl className="props">
        <Prop label="Clip">{clip.name}</Prop>
        <Prop label="Start">{formatTimecode(frameAt(clip.start / 1e6, fps), fps)}</Prop>
        <Prop label="Duration">{formatDuration(clip.duration, true)}</Prop>
      </dl>

      {clip.kind === 'title' &&
        clip.title &&
        (clip.title.block ? <BlockSection clip={clip} /> : <TitleSection clip={clip} />)}

      {timed && (
        <Section title="Speed">
          <Slider
            label="Speed"
            value={speedOf(clip)}
            min={MIN_SPEED}
            max={MAX_SPEED}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => useTimelineStore.getState().setSpeed(clip.id, v)}
            reset={1}
          />
          <p className="hint">Keeps the clip’s start and source range; stops at the next clip.</p>
        </Section>
      )}

      {visual && (
        <Section title="Colour">
          {(['brightness', 'contrast', 'saturation'] as const).map((k) => (
            <Slider
              key={k}
              label={k[0]!.toUpperCase() + k.slice(1)}
              value={color[k]}
              min={0}
              max={2}
              step={0.01}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setColor(k, v)}
              reset={1}
            />
          ))}
          <Slider
            label="Sepia"
            value={color.sepia ?? 0}
            min={0}
            max={1}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setColor('sepia', v)}
            reset={0}
          />
          <Slider
            label="Hue"
            value={color.hue ?? 0}
            min={-180}
            max={180}
            step={1}
            format={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}°`}
            onChange={(v) => setColor('hue', v)}
            reset={0}
          />
        </Section>
      )}

      {!clip.title?.block && (
        <Section title="Fades">
          <SecondsField
            label="Fade in"
            value={clip.fadeInUs ?? 0}
            max={clip.duration}
            onChange={(us) => update(clip.id, { fadeInUs: us })}
          />
          <SecondsField
            label="Fade out"
            value={clip.fadeOutUs ?? 0}
            max={clip.duration}
            onChange={(us) => update(clip.id, { fadeOutUs: us })}
          />
          {prev ? (
            <>
              <SecondsField
                label="Crossfade in"
                value={clip.transitionInUs ?? 0}
                max={Math.min(clip.duration, prev.duration) * 2}
                onChange={(us) => update(clip.id, { transitionInUs: us })}
              />
              {(clip.transitionInUs ?? 0) > 0 &&
                effectiveTransition < (clip.transitionInUs ?? 0) && (
                  <p className="hint warn">
                    {effectiveTransition > 0
                      ? `Limited to ${secs(effectiveTransition)} s by the media available beyond the cut.`
                      : 'No media beyond the cut on one side, so there is nothing to crossfade.'}
                  </p>
                )}
            </>
          ) : (
            <p className="hint">Crossfades need a clip ending exactly where this one starts.</p>
          )}
          {visual && (
            <>
              <div className="field-row">
                <label>
                  3D logo in{' '}
                  <select
                    value={clip.stinger ?? ''}
                    onChange={(e) => update(clip.id, { stinger: e.target.value })}
                  >
                    <option value="">None</option>
                    {STINGERS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {clip.stinger && !stingerReady && (
                <p className="hint warn">The 3D logo isn’t available in this build.</p>
              )}
              <SecondsField
                label="Logo in"
                value={clip.logoInUs ?? 0}
                max={Math.min(MAX_LOGO_US, clip.duration * 2)}
                onChange={(us) => update(clip.id, { logoInUs: us })}
              />
              {(clip.logoInUs ?? 0) > 0 && (
                <div className="field-row">
                  <label>
                    Logo{' '}
                    <select
                      value={clip.logoBrand ?? 'molloy'}
                      onChange={(e) =>
                        update(clip.id, { logoBrand: e.target.value as LogoBrand | 'molloy' })
                      }
                    >
                      <option value="molloy">Molloy</option>
                      {Object.entries(BRANDS).map(([id, b]) => (
                        <option key={id} value={id}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {(clip.logoInUs ?? 0) > 0 && (
                <p className="hint">
                  The logo zooms over this clip’s start, dipping through black. Setting a crossfade
                  replaces it.
                </p>
              )}
            </>
          )}
        </Section>
      )}

      {audible && <VolumeSection clip={clip} playheadUs={playheadUs} />}
    </div>
  );
}

function VolumeSection({ clip, playheadUs }: { clip: Clip; playheadUs: number }) {
  const update = useTimelineStore.getState().updateClip;
  const fps = useTimelineStore((s) => s.timeline.fps);
  const kf = clip.keyframes ?? [];
  const rel = playheadUs - clip.start;
  const canAdd = rel >= 0 && rel <= clip.duration && !kf.some((k) => Math.abs(k.t - rel) < 1000);

  return (
    <Section title="Volume">
      {kf.length === 0 ? (
        <Slider
          label="Gain"
          value={clip.gainDb ?? 0}
          min={MIN_DB}
          max={MAX_DB}
          step={0.5}
          format={(v) => (v <= MIN_DB ? '−∞ dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`)}
          onChange={(v) => update(clip.id, { gainDb: v }, `${clip.id}:gain`)}
          reset={0}
        />
      ) : (
        <ul className="keyframes">
          {kf.map((k, i) => (
            <li key={`${k.t}:${i}`}>
              <span className="kf-time">{formatTimecode(frameAt(k.t / 1e6, fps), fps)}</span>
              <input
                type="number"
                step={0.5}
                min={MIN_DB}
                max={MAX_DB}
                value={k.db}
                aria-label="Level (dB)"
                onChange={(e) => {
                  const db = Number(e.target.value);
                  if (!Number.isFinite(db)) return;
                  update(
                    clip.id,
                    { keyframes: kf.map((x, j) => (j === i ? { ...x, db } : x)) },
                    `${clip.id}:kf:${i}`,
                  );
                }}
              />
              <span className="unit">dB</span>
              <button
                className="mark-clear"
                aria-label="Remove keyframe"
                onClick={() => update(clip.id, { keyframes: kf.filter((_, j) => j !== i) })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        className="btn"
        disabled={!canAdd}
        title={
          canAdd ? 'Add a volume keyframe at the playhead' : 'Move the playhead over this clip'
        }
        onClick={() =>
          update(clip.id, {
            keyframes: [...kf, { t: rel, db: Number(dbAt(clip, rel).toFixed(1)) }],
          })
        }
      >
        Add keyframe at playhead
      </button>
    </Section>
  );
}

/** Whose colours a text effect or block has. Text still in the old look's own colour follows. */
function LookField(props: {
  title: TitleStyle;
  colorIn: (brand: LogoBrand) => string;
  onChange: (patch: Partial<TitleStyle>) => void;
}) {
  const { title, colorIn, onChange } = props;
  const now = title.brand ?? 'forced-entry';
  return (
    <label>
      Look{' '}
      <select
        value={now}
        onChange={(e) => {
          const brand = e.target.value as LogoBrand;
          onChange({
            brand,
            ...(title.color === colorIn(now) ? { color: colorIn(brand) } : {}),
          });
        }}
      >
        {Object.entries(BRANDS).map(([id, b]) => (
          <option key={id} value={id}>
            {b.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function BlockSection({ clip }: { clip: Clip }) {
  const title = clip.title!;
  const block = title.block!;
  const set = (patch: Partial<typeof title>, key?: string) =>
    useTimelineStore
      .getState()
      .updateClip(
        clip.id,
        { title: { ...title, ...patch } },
        key ? `${clip.id}:title:${key}` : undefined,
      );
  const place = (r: Partial<BlockRect>, key?: string) =>
    set({ block: { ...block, ...clampRect({ ...block, ...r }) } }, key);
  const field = (k: keyof BlockRect, label: string) => (
    <label className="seconds-field">
      <span>{label}</span>
      <input
        type="number"
        min={k === 'w' || k === 'h' ? 1 : 0}
        max={100}
        step={0.5}
        value={Math.round(block[k] * 1000) / 10}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(v)) place({ [k]: v / 100 }, `block-${k}`);
        }}
      />
      <span className="unit">%</span>
    </label>
  );
  return (
    <Section title="Block">
      <div className="field-row">
        <label>
          Style{' '}
          <select
            value={block.style}
            onChange={(e) => set({ block: { ...block, style: e.target.value as BlockStyle } })}
          >
            {Object.entries(BLOCK_STYLES).map(([id, s]) => (
              <option key={id} value={id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <LookField
          title={title}
          colorIn={(brand) => blockTextColor(block.style, brand)}
          onChange={set}
        />
      </div>
      <p className="hint">
        Drag the block in the viewer to move it, and its edges or corners to stretch it. Hold Alt to
        stop it snapping; arrow keys nudge it.
      </p>
      <textarea
        className="title-text"
        rows={2}
        value={title.text}
        placeholder="Label (optional)"
        aria-label="Block label"
        onChange={(e) => set({ text: e.target.value }, 'text')}
      />
      <Slider
        label="Label size"
        value={title.size}
        min={0.02}
        max={0.25}
        step={0.005}
        format={(v) => `${Math.round(v * 1000) / 10}%`}
        onChange={(v) => set({ size: v }, 'size')}
        reset={0.05}
      />
      <div className="field-row">
        <label>
          Label colour{' '}
          <input
            type="color"
            value={title.color}
            onChange={(e) => set({ color: e.target.value }, 'color')}
          />
        </label>
      </div>
      {field('x', 'Left')}
      {field('y', 'Top')}
      {field('w', 'Width')}
      {field('h', 'Height')}
      <div className="field-row">
        <button className="btn" onClick={() => place({ x: 0, w: 1 })}>
          Full width
        </button>
        <button className="btn" onClick={() => place({ y: 0, h: 1 })}>
          Full height
        </button>
      </div>
      <p className="hint">Blocks are always solid, so fades and crossfades don’t apply to them.</p>
    </Section>
  );
}

function TitleSection({ clip }: { clip: Clip }) {
  const title = clip.title!;
  const set = (patch: Partial<typeof title>, key?: string) =>
    useTimelineStore
      .getState()
      .updateClip(
        clip.id,
        { title: { ...title, ...patch } },
        key ? `${clip.id}:title:${key}` : undefined,
      );
  const banner = bannerDesign(title);
  const fx = textFxDef(title);
  return (
    <Section title={banner?.label ?? (fx ? 'Text effect' : 'Title')}>
      {banner && (
        <p className="hint">
          Line 1 is the main text, line 2 an optional smaller line. Leave it empty for just the logo
          and banner.
        </p>
      )}
      {fx && (
        <>
          <div className="field-row">
            <label>
              Effect{' '}
              <select
                value={title.template}
                onChange={(e) => set({ template: e.target.value as TextFxTemplate })}
              >
                {(Object.keys(TEXT_FX) as TextFxTemplate[]).map((id) => (
                  <option key={id} value={id}>
                    {textFxInfo(id, title.brand).label}
                  </option>
                ))}
              </select>
            </label>
            <LookField
              title={title}
              colorIn={(brand) => textFxInfo(title.template as TextFxTemplate, brand).color}
              onChange={set}
            />
          </div>
          <p className="hint">{fx.hint}</p>
        </>
      )}
      <textarea
        className="title-text"
        rows={3}
        value={title.text}
        aria-label="Title text"
        onChange={(e) => set({ text: e.target.value }, 'text')}
      />
      <Slider
        label="Size"
        value={title.size}
        min={0.02}
        max={0.25}
        step={0.005}
        format={(v) => `${Math.round(v * 1000) / 10}%`}
        onChange={(v) => set({ size: v }, 'size')}
        reset={0.08}
      />
      <div className="field-row">
        <label>
          {banner ? 'Text colour' : 'Colour'}{' '}
          <input
            type="color"
            value={title.color}
            onChange={(e) => set({ color: e.target.value }, 'color')}
          />
        </label>
        {!banner && (
          <label>
            Position{' '}
            <select
              value={title.position}
              onChange={(e) => set({ position: e.target.value as TitlePosition })}
            >
              <option value="top">Top</option>
              <option value="center">Centre</option>
              <option value="lower-third">Lower third</option>
            </select>
          </label>
        )}
        {banner && (
          <button
            className="btn"
            onClick={() => set({ color: banner.text })}
            title="Back to the design's own text colour"
          >
            {banner.textLabel}
          </button>
        )}
        {fx && title.color !== fx.color && (
          <button className="btn" onClick={() => set({ color: fx.color })}>
            Effect’s colour
          </button>
        )}
      </div>
      <div className="field-row">
        <label>
          <input
            type="checkbox"
            checked={title.bold}
            onChange={(e) => set({ bold: e.target.checked })}
          />{' '}
          Bold
        </label>
        {!banner && !fx && (
          <label>
            <input
              type="checkbox"
              checked={title.background}
              onChange={(e) => set({ background: e.target.checked })}
            />{' '}
            Background box
          </label>
        )}
      </div>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="insp-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  reset: number;
}) {
  const { label, value, min, max, step, format, onChange, reset } = props;
  return (
    <div className="slider-row">
      <span className="slider-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(reset)}
        title="Double-click to reset"
      />
      <span className="slider-value">{format(value)}</span>
    </div>
  );
}

function SecondsField(props: {
  label: string;
  value: number;
  max: number;
  onChange: (us: number) => void;
}) {
  return (
    <label className="seconds-field">
      <span>{props.label}</span>
      <input
        type="number"
        min={0}
        max={secs(props.max)}
        step={0.1}
        value={secs(props.value)}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) props.onChange(Math.round(Math.max(0, v) * 1e6));
        }}
      />
      <span className="unit">s</span>
    </label>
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
