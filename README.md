# VideoEd

Desktop video editor built with Electron, React, TypeScript and FFmpeg.

## Requirements

- Node.js 24+
- FFmpeg and ffprobe on `PATH`, or point to them with `VIDEOED_FFMPEG` / `VIDEOED_FFPROBE`

## Scripts

| Command             | What it does                             |
| ------------------- | ---------------------------------------- |
| `npm run dev`       | Run the app with hot reload              |
| `npm run build`     | Typecheck and build to `out/`            |
| `npm run preview`   | Run the production build                 |
| `npm test`          | Unit tests (Vitest)                      |
| `npm run lint`      | ESLint                                   |
| `npm run typecheck` | TypeScript for main/preload and renderer |
| `npm run format`    | Prettier                                 |

## Viewer shortcuts

| Key                | Action                                                |
| ------------------ | ----------------------------------------------------- |
| Space              | Play / pause                                          |
| J / K / L          | Shuttle reverse / stop / forward (repeat: 2×, 4×, 8×) |
| ← / →              | Step one frame (audio: 100 ms)                        |
| Shift + ← / →      | Step ten frames                                       |
| Home / End         | First / last frame                                    |
| I / O              | Mark in / out                                         |
| Alt + X            | Clear marks                                           |
| E                  | Append source (or its marked range) to the timeline   |
| Delete (media bin) | Remove the focused item from the bin                  |

Shortcuts go to whichever panel you last clicked: the media bin and viewer share the
viewer shortcuts; the timeline has its own.

## Timeline shortcuts

| Key / gesture                             | Action                                                   |
| ----------------------------------------- | -------------------------------------------------------- |
| Drag from media bin                       | Place a clip (overwrites what's underneath)              |
| Click / Shift+click                       | Select / add to selection                                |
| Drag clip                                 | Move in time or to another track of the same kind        |
| Drag clip edge                            | Trim                                                     |
| Hold Alt while dragging                   | Bypass snapping                                          |
| Click or drag ruler                       | Move the playhead                                        |
| ← / →, Shift + ← / →                      | Playhead one / ten frames                                |
| ↑ / ↓                                     | Previous / next edit point                               |
| Home / End                                | Start / end of the timeline                              |
| S or Ctrl + K                             | Split at the playhead (selected clips, else all)         |
| Delete / Backspace                        | Delete selected clips                                    |
| Ctrl + A                                  | Select all                                               |
| N                                         | Toggle snapping                                          |
| = / - / \                                 | Zoom in / out / fit                                      |
| Ctrl + wheel                              | Zoom around the pointer; wheel scrolls; middle-drag pans |
| Double-click clip                         | Open its source in the viewer                            |
| Ctrl + Z / Ctrl + Shift + Z (or Ctrl + Y) | Undo / redo (any panel)                                  |

## Layout

```
src/
  main/       Electron main process (window, IPC handlers, FFmpeg)
  preload/    contextBridge API exposed as window.api
  renderer/   React UI
  shared/     Types and IPC channel names used by all three
```

The renderer is sandboxed with context isolation; it only reaches Node through the typed
`window.api` defined in `src/shared/ipc.ts`. Media bytes are streamed to `<video>`/`<audio>`
through the `media://clip/<id>` protocol, which supports HTTP range requests and only serves
files that have been probed.
