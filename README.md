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
| Delete (media bin) | Remove the focused item from the bin                  |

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
