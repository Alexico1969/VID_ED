import { create } from 'zustand';

/** Which panel owns the keyboard (arrows, Delete, Home/End mean different things in each). */
export type Panel = 'media' | 'source' | 'timeline';

interface UiState {
  activePanel: Panel;
  /** Path of the media item being dragged from the bin, if any (dragover can't read the payload). */
  draggingMedia: string | null;
  setActivePanel(panel: Panel): void;
  setDraggingMedia(path: string | null): void;
}

export const useUiStore = create<UiState>()((set) => ({
  activePanel: 'media',
  draggingMedia: null,
  setActivePanel: (activePanel) => set({ activePanel }),
  setDraggingMedia: (draggingMedia) => set({ draggingMedia }),
}));

/** True when a key event comes from a text field and shortcuts should stay out of the way. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}
