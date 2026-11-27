import { create } from 'zustand';

/** Which panel owns the keyboard (arrows, Delete, Home/End mean different things in each). */
export type Panel = 'media' | 'source' | 'timeline';

/** What the viewer shows: the selected source clip, or the timeline (program) output. */
export type ViewerMode = 'source' | 'timeline';

interface UiState {
  activePanel: Panel;
  viewerMode: ViewerMode;
  /** Path of the media item being dragged from the bin, if any (dragover can't read the payload). */
  draggingMedia: string | null;
  /** The keyboard shortcut map is showing. */
  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
  setActivePanel(panel: Panel): void;
  setViewerMode(mode: ViewerMode): void;
  setDraggingMedia(path: string | null): void;
}

export const useUiStore = create<UiState>()((set) => ({
  activePanel: 'media',
  viewerMode: 'source',
  draggingMedia: null,
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setActivePanel: (activePanel) => set({ activePanel }),
  setViewerMode: (viewerMode) => set({ viewerMode }),
  setDraggingMedia: (draggingMedia) => set({ draggingMedia }),
}));

/** True when a key event comes from a text field and shortcuts should stay out of the way. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}
