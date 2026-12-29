import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { cssFilter, DEFAULT_TITLE, isNeutralColor, NEUTRAL_COLOR, speedOf } from '@shared/effects';
import type { Clip, ClipColor, TitleStyle } from '@shared/timeline';
import {
  applyEffect,
  CLIP_EFFECTS,
  LIBRARY_TABS,
  TEXT_PRESETS,
  BLOCK_PRESETS,
  grouped,
  type EffectTab,
  type ClipEffect,
  type LibraryTab,
  type TextPreset,
} from '../lib/library';
import { bannerThumb } from '../lib/bannerRaster';
import { LOGO_URLS } from '../lib/logoRaster';
import { isBanner } from '@shared/banner';
import { textFxDef } from '@shared/textFx';
import { blockThumb } from '../lib/blockRaster';
import { textFxThumb } from '../lib/textFxRaster';
import forcedEntryStinger from '../assets/stinger-forced-entry-3d.jpg';
import molloyStinger from '../assets/stinger-molloy-3d.jpg';
import slyceStinger from '../assets/stinger-slyce-alliance-3d.jpg';
import { effectContext, itemForMedia, useMediaStore } from '../state/media';
import { useTimelineStore } from '../state/timeline';
import { showOnTimeline, useUiStore, type LibraryDrag } from '../state/ui';
import { ChromaKeyPanel } from './ChromaKeyPanel';
import { MediaBin } from './MediaBin';

/** Drag payload type for presets dragged from the tool rail to the timeline. */
const LIBRARY_DRAG_TYPE = 'application/x-videoed-library';

const STINGER_THUMBS: Record<string, string> = {
  'molloy-3d': molloyStinger,
  'forced-entry-3d': forcedEntryStinger,
  'slyce-alliance-3d': slyceStinger,
};

// --- Rail ------------------------------------------------------------------------------------

/** The vertical tab strip on the far left. */
export function ToolRail() {
  const tab = useUiStore((s) => s.libraryTab);
  const setTab = useUiStore((s) => s.setLibraryTab);
  return (
    <nav className="tool-rail" aria-label="Tools">
      {LIBRARY_TABS.map((t) => (
        <button
          key={t.id}
          className={`rail-btn${tab === t.id ? ' active' : ''}`}
          aria-pressed={tab === t.id}
          onClick={() => setTab(t.id)}
          title={t.label}
        >
          <RailIcon tab={t.id} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

function RailIcon({ tab }: { tab: LibraryTab }) {
  const paths: Record<LibraryTab, ReactNode> = {
    media: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" />
      </>
    ),
    text: <path d="M5 6h14M12 6v13M9 19h6" />,
    blocks: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" strokeDasharray="3 2" />
        <rect x="7" y="9" width="10" height="6" fill="currentColor" />
      </>
    ),
    transitions: (
      <>
        <rect x="2.5" y="6" width="11" height="12" rx="1.5" />
        <rect x="10.5" y="6" width="11" height="12" rx="1.5" strokeDasharray="2.5 2" />
      </>
    ),
    filters: (
      <>
        <circle cx="9" cy="9.5" r="5" />
        <circle cx="15" cy="9.5" r="5" />
        <circle cx="12" cy="14.5" r="5" />
      </>
    ),
    key: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" strokeDasharray="3 2" />
        <path d="M12 8.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM8 18c.5-2.5 2-3.5 4-3.5s3.5 1 4 3.5" />
      </>
    ),
    speed: (
      <>
        <path d="M4 17a8 8 0 1 1 16 0" />
        <path d="M12 17l4.5-5" />
      </>
    ),
    audio: (
      <>
        <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" />
        <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths[tab]}
    </svg>
  );
}

// --- Panel -----------------------------------------------------------------------------------

/** The panel next to the rail: the media bin, or the presets of the chosen tab. */
export function LibraryPanel() {
  const tab = useUiStore((s) => s.libraryTab);
  if (tab === 'media') return <MediaBin />;
  if (tab === 'key') return <ChromaKeyPanel />;
  return <PresetPanel key={tab} tab={tab} />;
}

type Status = { tone: 'ok' | 'warn'; text: string } | null;

const WHY_NOT: Record<EffectTab, string> = {
  transitions:
    'Crossfades and dips need two clips that touch on the same track; logos need a picture. Blocks always stay solid.',
  filters: 'Filters work on video, image and title clips.',
  speed: 'Speed works on video and audio clips (not stills or titles).',
  audio: 'The selected clips have no sound.',
};

const plural = (n: number) => `${n} clip${n === 1 ? '' : 's'}`;

function PresetPanel({ tab }: { tab: Exclude<LibraryTab, 'media' | 'key'> }) {
  const [status, setStatus] = useState<Status>(null);
  const selectedCount = useTimelineStore((s) => s.selection.length);

  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), 4000);
    return () => clearTimeout(t);
  }, [status]);

  const label = LIBRARY_TABS.find((t) => t.id === tab)!.label;
  const hint =
    tab === 'text'
      ? 'Click to add at the playhead, or drag onto the timeline.'
      : tab === 'blocks'
        ? 'Click to cover part of the picture from the playhead on. In the viewer, drag the block to move it and its edges to stretch it.'
        : selectedCount > 0
          ? `Click to apply to the ${plural(selectedCount)} selected, or drag onto a clip.`
          : 'Select clips on the timeline and click, or drag onto a clip.';

  const run = (effect: ClipEffect) => {
    const tl = useTimelineStore.getState();
    if (tl.selection.length === 0) {
      setStatus({ tone: 'warn', text: 'Select clips on the timeline first, or drag onto a clip.' });
      return;
    }
    const ctx = effectContext(useMediaStore.getState().items);
    const { timeline, applied } = applyEffect(tl.timeline, effect, tl.selection, ctx);
    if (applied === 0) {
      setStatus({
        tone: 'warn',
        text: effect.id === 'no-transition' ? 'No transitions to remove.' : WHY_NOT[effect.tab],
      });
      return;
    }
    tl.commit(timeline);
    showOnTimeline();
    const skipped = tl.selection.length - applied;
    setStatus({
      tone: 'ok',
      text: `${effect.label} → ${plural(applied)}${skipped ? ` (${skipped} skipped)` : ''}`,
    });
  };

  const addText = (preset: TextPreset) => {
    useTimelineStore.getState().addTitle({ style: preset.style, name: preset.label });
    showOnTimeline();
    setStatus({
      tone: 'ok',
      text: preset.style.block
        ? `${preset.label} added — drag it over what you want to hide.`
        : `${preset.label} added — edit its text in the Clip panel.`,
    });
  };

  return (
    <section className="panel library">
      <div className="panel-header">
        <h2>{label}</h2>
      </div>
      <p className="library-hint">{hint}</p>
      <div className={`tile-grid ${tab}`}>
        {tab === 'text' || tab === 'blocks'
          ? grouped(tab === 'text' ? TEXT_PRESETS : BLOCK_PRESETS).map(([name, presets]) => (
              <Fragment key={name}>
                <h3 className="tile-group">{name}</h3>
                {presets.map((p) => (
                  <Tile
                    key={p.id}
                    drag={{ type: 'text', id: p.id }}
                    label={p.label}
                    title={`${p.label}: ${p.hint ? `${p.hint} Click` : 'click'} to add at the playhead`}
                    onClick={() => addText(p)}
                  >
                    <TextPreview preset={p} />
                  </Tile>
                ))}
              </Fragment>
            ))
          : grouped(CLIP_EFFECTS.filter((e) => e.tab === tab)).map(([name, effects]) => (
              <Fragment key={name}>
                {name && <h3 className="tile-group">{name}</h3>}
                {effects.map((e) => (
                  <EffectTile key={e.id} effect={e} onClick={() => run(e)} />
                ))}
              </Fragment>
            ))}
      </div>
      {tab === 'filters' && (
        <p className="library-hint">
          Fine-tune any filter with the Colour sliders in the Clip panel.
        </p>
      )}
      <div className={`library-status ${status?.tone ?? ''}`} role="status">
        {status?.text}
      </div>
    </section>
  );
}

function Tile(props: {
  drag: LibraryDrag;
  label: string;
  title: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className={`tile${props.active ? ' active' : ''}`}
      title={props.title}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(LIBRARY_DRAG_TYPE, `${props.drag.type}:${props.drag.id}`);
        e.dataTransfer.effectAllowed = 'copy';
        useUiStore.getState().setDraggingLibrary(props.drag);
      }}
      onDragEnd={() => useUiStore.getState().setDraggingLibrary(null)}
      onClick={props.onClick}
    >
      <div className="tile-art">{props.children}</div>
      <div className="tile-label">{props.label}</div>
    </button>
  );
}

function EffectTile({ effect, onClick }: { effect: ClipEffect; onClick: () => void }) {
  const active = useIsActive(effect);
  return (
    <Tile
      drag={{ type: 'effect', id: effect.id }}
      label={effect.label}
      title={`${effect.label}: ${effect.hint}`}
      active={active}
      onClick={onClick}
    >
      {effect.tab === 'filters' && <FilterPreview color={effect.color!} />}
      {effect.tab === 'transitions' &&
        (effect.stinger ? (
          <img
            className="tile-photo"
            src={STINGER_THUMBS[effect.stinger]}
            alt=""
            draggable={false}
          />
        ) : (
          <TransitionArt id={effect.id} logo={LOGO_URLS[effect.brand ?? 'molloy']} />
        ))}
      {effect.tab === 'speed' && <span className="tile-big">{effect.speed}×</span>}
      {effect.tab === 'audio' && <LevelArt id={effect.id} />}
    </Tile>
  );
}

/** The selected clips, when they all already have this filter or speed. */
function useIsActive(effect: ClipEffect): boolean {
  const clips = useTimelineStore((s) => s.selection);
  const timeline = useTimelineStore((s) => s.timeline);
  return useMemo(() => {
    if (clips.length === 0 || (!effect.color && effect.speed === undefined)) return false;
    const selected = timeline.clips.filter((c) => clips.includes(c.id));
    if (selected.length === 0) return false;
    if (effect.color) return selected.every((c) => sameColor(c.color, effect.color!));
    return selected.every((c) => c.sourceDuration !== null && speedOf(c) === effect.speed);
  }, [clips, timeline, effect]);
}

function sameColor(a: ClipColor | undefined, b: ClipColor): boolean {
  if (isNeutralColor(a) || isNeutralColor(b)) return isNeutralColor(a) && isNeutralColor(b);
  const x = { ...NEUTRAL_COLOR, sepia: 0, hue: 0, ...a };
  const y = { ...NEUTRAL_COLOR, sepia: 0, hue: 0, ...b };
  return (Object.keys(x) as Array<keyof ClipColor>).every((k) => x[k] === y[k]);
}

// --- Tile art --------------------------------------------------------------------------------

/** A picture to preview filters on: the selected clip's thumbnail, else any media thumbnail. */
function usePreviewImage(): string | undefined {
  const items = useMediaStore((s) => s.items);
  const selectedPath = useMediaStore((s) => s.selectedPath);
  const timeline = useTimelineStore((s) => s.timeline);
  const selection = useTimelineStore((s) => s.selection);
  return useMemo(() => {
    const clip: Clip | undefined = timeline.clips.find(
      (c) => selection.includes(c.id) && c.mediaId,
    );
    const fromClip = clip ? itemForMedia(items, clip.mediaId)?.thumbnail : undefined;
    return (
      fromClip ??
      items.find((i) => i.path === selectedPath)?.thumbnail ??
      items.find((i) => i.thumbnail)?.thumbnail ??
      undefined
    );
  }, [items, selectedPath, timeline, selection]);
}

function FilterPreview({ color }: { color: ClipColor }) {
  const src = usePreviewImage();
  const filter = cssFilter(color);
  return src ? (
    <img src={src} alt="" draggable={false} style={{ filter }} />
  ) : (
    <div className="sample-swatch" style={{ filter }} />
  );
}

function BannerPreview({ style }: { style: TitleStyle }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const draw = style.block ? blockThumb : bannerThumb;
    void draw(style, 220, 124).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [style]);
  return (
    <div className="text-sample banner-sample">
      {src && <img src={src} alt="" draggable={false} />}
    </div>
  );
}

function TextFxPreview({ style }: { style: TitleStyle }) {
  const src = useMemo(() => textFxThumb(style, 220, 124), [style]);
  return (
    <div className="text-sample banner-sample">
      <img src={src} alt="" draggable={false} />
    </div>
  );
}

function TextPreview({ preset }: { preset: TextPreset }) {
  const s = useMemo(() => ({ ...DEFAULT_TITLE, ...preset.style }), [preset]);
  if (isBanner(s) || s.block) return <BannerPreview style={s} />;
  if (textFxDef(s)) return <TextFxPreview style={s} />;
  return (
    <div className={`text-sample ${s.position}`}>
      <span
        style={{
          // The tile is ~62px tall; titles scale with the frame height (a little enlarged to stay legible).
          fontSize: `${Math.max(8, s.size * 62 * 1.35)}px`,
          fontWeight: s.bold ? 700 : 400,
          color: s.color,
          background: s.background ? 'rgb(0 0 0 / 55%)' : undefined,
        }}
      >
        {s.text}
      </span>
    </div>
  );
}

function TransitionArt({ id, logo }: { id: string; logo: string }) {
  // Clip A (blue) and B (orange) on a little timeline; gradients show how they blend.
  const a = '#4ea1ff';
  const b = '#f0883e';
  const body = (() => {
    if (id.startsWith('crossfade')) {
      return (
        <>
          <rect x="4" y="12" width="42" height="18" rx="2" fill={a} />
          <rect x="34" y="12" width="42" height="18" rx="2" fill="url(#xf)" />
        </>
      );
    }
    if (id.startsWith('logo')) {
      return (
        <>
          <rect x="4" y="12" width="36" height="18" rx="2" fill="url(#fo)" />
          <rect x="40" y="12" width="36" height="18" rx="2" fill="url(#fi)" />
          <image href={logo} x="27" y="5" width="26" height="32" />
        </>
      );
    }
    if (id === 'dip-black') {
      return (
        <>
          <rect x="4" y="12" width="36" height="18" rx="2" fill="url(#fo)" />
          <rect x="40" y="12" width="36" height="18" rx="2" fill="url(#fi)" />
        </>
      );
    }
    if (id === 'fade-in')
      return <rect x="10" y="12" width="60" height="18" rx="2" fill="url(#fi)" />;
    if (id === 'fade-out')
      return <rect x="10" y="12" width="60" height="18" rx="2" fill="url(#fo2)" />;
    if (id === 'fade-in-out') {
      return <rect x="10" y="12" width="60" height="18" rx="2" fill="url(#fio)" />;
    }
    return (
      <>
        <rect x="10" y="12" width="60" height="18" rx="2" fill={a} />
        <path d="M30 9l20 24M50 9L30 33" stroke="#f85149" strokeWidth="2.5" />
      </>
    );
  })();
  return (
    <svg viewBox="0 0 80 42" className="tile-svg" aria-hidden>
      <defs>
        <linearGradient id="xf">
          <stop offset="0" stopColor={b} stopOpacity="0" />
          <stop offset="0.3" stopColor={b} stopOpacity="1" />
        </linearGradient>
        <linearGradient id="fi">
          <stop offset="0" stopColor={b} stopOpacity="0" />
          <stop offset="0.45" stopColor={b} />
        </linearGradient>
        <linearGradient id="fo">
          <stop offset="0.55" stopColor={a} />
          <stop offset="1" stopColor={a} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="fo2">
          <stop offset="0.6" stopColor={a} />
          <stop offset="1" stopColor={a} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="fio">
          <stop offset="0" stopColor={a} stopOpacity="0" />
          <stop offset="0.25" stopColor={a} />
          <stop offset="0.75" stopColor={a} />
          <stop offset="1" stopColor={a} stopOpacity="0" />
        </linearGradient>
      </defs>
      {body}
    </svg>
  );
}

function LevelArt({ id }: { id: string }) {
  const bars = {
    'audio-mute': 0,
    'audio-quiet': 1,
    'audio-softer': 2,
    'audio-normal': 3,
    'audio-louder': 4,
  }[id];
  return (
    <svg viewBox="0 0 80 42" className="tile-svg" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x={22 + i * 10}
          y={30 - (i + 1) * 5}
          width="7"
          height={(i + 1) * 5}
          rx="1"
          fill={i < (bars ?? 0) ? (i === 3 && bars === 4 ? '#f0883e' : '#3fb950') : '#3a3e45'}
        />
      ))}
      {bars === 0 && <path d="M18 8l44 28" stroke="#f85149" strokeWidth="2.5" />}
      {bars === 4 && <path d="M66 14v10M61 19h10" stroke="#f0883e" strokeWidth="2.5" />}
    </svg>
  );
}
