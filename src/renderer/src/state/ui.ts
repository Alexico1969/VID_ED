import { create } from 'zustand';
import type { LibraryTab } from '../lib/library';

/** A text preset or clip effect being dragged from the tool rail. */
export type LibraryDrag = { type: 'text' | 'effect'; id: string };

/** Which panel owns the keyboard (arrows, Delete, Home/End mean different things in each). */
export type Panel = 'media' | 'source' | 'timeline';

/** What the viewer shows: the selected source clip, or the timeline (program) output. */
export type ViewerMode = 'source' | 'timeline';

interface UiState {
  activePanel: Panel;
  viewerMode: ViewerMode;
  /** Path of the media item being dragged from the bin, if any (dragover can't read the payload). */
  draggingMedia: string | null;
  /** Which tool-rail tab fills the left panel. */
  libraryTab: LibraryTab;
  setLibraryTab(tab: LibraryTab): void;
  /** Preset being dragged from the tool rail, if any. */
  draggingLibrary: LibraryDrag | null;
  setDraggingLibrary(drag: LibraryDrag | null): void;
  /** Clip whose key colour the next click on the program viewer picks, if any. */
  pickingKey: string | null;
  setPickingKey(clipId: string | null): void;
  /** Show the selected clip's chroma-key matte in the viewer (while the Chroma key tab is open). */
  showMatte: boolean;
  setShowMatte(on: boolean): void;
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
  libraryTab: 'media',
  setLibraryTab: (libraryTab) => set({ libraryTab, pickingKey: null }),
  pickingKey: null,
  setPickingKey: (pickingKey) => set({ pickingKey }),
  showMatte: false,
  setShowMatte: (showMatte) => set({ showMatte }),
  draggingLibrary: null,
  setDraggingLibrary: (draggingLibrary) => set({ draggingLibrary }),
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

/** After an edit from the tool rail: hand the keyboard to the timeline and show its output. */
export function showOnTimeline(): void {
  useUiStore.setState({ activePanel: 'timeline', viewerMode: 'timeline' });
}
