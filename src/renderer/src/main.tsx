import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { renderAllTitles, renderTitles, useExportStore } from './state/export';
import { renderLogoFrames } from './lib/logoRaster';
import { useStingerStore } from './state/stingers';
import { useMediaStore } from './state/media';
import { usePlaybackStore } from './state/playback';
import { useProjectStore } from './state/project';
import { useTimelineStore } from './state/timeline';
import { useUiStore } from './state/ui';
import './styles.css';

// Dropping a file anywhere outside the media bin must not open it in the window.
for (const type of ['dragover', 'drop'] as const) {
  document.addEventListener(type, (e) => e.preventDefault());
}

// Dev-only handle for driving the app from DevTools or automation.
if (import.meta.env.DEV) {
  (window as Window & { __videoed?: unknown }).__videoed = {
    useMediaStore,
    useTimelineStore,
    usePlaybackStore,
    useUiStore,
    useExportStore,
    useProjectStore,
    renderTitles,
    renderAllTitles,
    renderLogoFrames,
    useStingerStore,
  };
}

void useStingerStore.getState().load();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
