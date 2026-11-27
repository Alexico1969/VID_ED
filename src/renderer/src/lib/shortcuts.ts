/**
 * Every keyboard shortcut and gesture, grouped by where it works. Shown by the shortcut map
 * (? or F1). Keep in step with the handlers in App, Viewer, ProgramMonitor and Timeline.
 */
export interface Shortcut {
  keys: string[];
  action: string;
}

export interface ShortcutGroup {
  title: string;
  note?: string;
  items: Shortcut[];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'Anywhere',
    items: [
      { keys: ['Ctrl', 'N'], action: 'New project' },
      { keys: ['Ctrl', 'O'], action: 'Open project' },
      { keys: ['Ctrl', 'S'], action: 'Save' },
      { keys: ['Ctrl', 'Shift', 'S'], action: 'Save as' },
      { keys: ['Ctrl', 'M'], action: 'Export' },
      { keys: ['Ctrl', 'Z'], action: 'Undo' },
      { keys: ['Ctrl', 'Shift', 'Z'], action: 'Redo (also Ctrl+Y)' },
      { keys: ['?'], action: 'Show this list (also F1)' },
    ],
  },
  {
    title: 'Source viewer',
    note: 'When the media bin or viewer was clicked last',
    items: [
      { keys: ['Space'], action: 'Play / pause' },
      { keys: ['J', 'K', 'L'], action: 'Reverse / stop / forward; repeat for 2×, 4×, 8×' },
      { keys: ['←', '→'], action: 'Previous / next frame (Shift: 10 frames)' },
      { keys: ['Home', 'End'], action: 'First / last frame' },
      { keys: ['I', 'O'], action: 'Mark in / out' },
      { keys: ['Alt', 'X'], action: 'Clear marks' },
      { keys: ['E'], action: 'Append to the timeline' },
      { keys: ['Delete'], action: 'Remove the focused media from the bin' },
    ],
  },
  {
    title: 'Timeline',
    note: 'When the timeline was clicked last',
    items: [
      { keys: ['Space'], action: 'Play / pause the timeline' },
      { keys: ['K', 'L'], action: 'Pause / play' },
      { keys: ['←', '→'], action: 'Playhead one frame (Shift: 10)' },
      { keys: ['↑', '↓'], action: 'Previous / next edit point or marker' },
      { keys: ['Home', 'End'], action: 'Start / end' },
      { keys: ['S'], action: 'Split at the playhead (also Ctrl+K)' },
      { keys: ['Delete'], action: 'Delete selected clips' },
      { keys: ['Shift', 'Delete'], action: 'Ripple delete: close the gap' },
      { keys: ['V'], action: 'Select mode: edges trim' },
      { keys: ['B'], action: 'Ripple mode: trims move later clips' },
      { keys: ['R'], action: 'Roll mode: drag a cut between two clips' },
      { keys: ['M'], action: 'Add a marker at the playhead' },
      { keys: ['T'], action: 'Add a title at the playhead' },
      { keys: ['N'], action: 'Snapping on/off (hold Alt to bypass)' },
      { keys: ['Ctrl', 'A'], action: 'Select all' },
      { keys: ['=', '-', '\\'], action: 'Zoom in / out / fit' },
      { keys: ['Esc'], action: 'Cancel a drag, or clear the selection' },
    ],
  },
  {
    title: 'Timeline mouse',
    items: [
      { keys: ['Drag'], action: 'Move clips (also to another track)' },
      { keys: ['Drag edge'], action: 'Trim (or ripple/roll, by mode)' },
      { keys: ['Shift', 'Click'], action: 'Add to / remove from the selection' },
      { keys: ['Click ruler'], action: 'Move the playhead' },
      { keys: ['Click marker'], action: 'Jump to it; drag to move; double-click to rename' },
      { keys: ['Ctrl', 'Wheel'], action: 'Zoom around the pointer' },
      { keys: ['Wheel'], action: 'Scroll (Shift: tracks); middle-drag pans' },
      { keys: ['Double-click clip'], action: 'Open its source in the viewer' },
    ],
  },
];
