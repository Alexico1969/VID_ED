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
| Space / L / K                             | Play-pause / play / pause the timeline                   |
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

## Preview and proxies

The viewer has two tabs: **Source** (the clip selected in the media bin) and **Timeline** (the
edit, composited with higher video tracks on top). Clicking the timeline or pressing Space there
switches to the Timeline tab; clicking a media item switches back to Source.

Timeline playback uses Chromium's own decoders, one media element per clip near the playhead,
locked to a shared clock that follows the playing audio. Files the preview can't decode directly
(ProRes, HEVC, 10-bit or 4:2:2 H.264, AVI/MXF/MPEG-TS, GIF, PCM outside WAV, anything above
1080p) get a 540p H.264/AAC **proxy**, made automatically in the background and cached next to
the thumbnails. If an original unexpectedly fails to decode, a proxy is made for it too. Export
(phase 5) always uses the originals.

## Clip effects

Select one clip on the timeline to edit it in the **Clip** inspector (right panel):

| Effect    | Notes                                                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Speed     | 25–400 %. Keeps the clip's start and source range; stops at the next clip. Pitch is kept.                                                                       |
| Colour    | Brightness, contrast, saturation (0–200 %). Double-click a slider to reset.                                                                                     |
| Fades     | Fade in/out from black and silence.                                                                                                                             |
| Crossfade | Dissolve from the clip that ends where this one starts, centred on the cut. It needs media beyond the cut on both sides and is shortened if there isn't enough. |
| Volume    | Gain −60 to +12 dB, or keyframes (added at the playhead) interpolated in dB.                                                                                    |
| Titles    | **+ Title** (or T) adds one at the playhead on the top video track: text, size, colour, position, bold, background box.                                         |

Preview and export use the same maths (render segments, envelopes and CSS-filter colour formulas
in `src/shared/effects.ts`), and titles are rasterised once by the app for both, so what you
see is what you export. Slider drags undo as a single step. Projects with effects are saved in
format 2; older builds refuse them rather than dropping the effects.

## Projects

| Key              | Action          |
| ---------------- | --------------- |
| Ctrl + N         | New project     |
| Ctrl + O         | Open project    |
| Ctrl + S         | Save            |
| Ctrl + Shift + S | Save as         |
| Ctrl + M         | Export timeline |

Projects are `.vedproj` files: versioned, human-readable JSON holding the timeline, the media
bin (with in/out marks) and the playhead. Each media file is stored by absolute path and by
path relative to the project, so moving a whole project folder keeps working. Dropping a
`.vedproj` on the media bin opens it.

If media can't be found when opening, it shows as **Missing** in the bin and its clips are drawn
as "Media offline". **Relink…** asks for the file and then relinks any other missing files with
the same names in that folder. A file whose length changed since saving is flagged.

Unsaved changes show as • in the title. They're autosaved a few seconds after each edit to a
separate slot (never over your project). Saving, or choosing **Don't save** on close, clears it;
if VideoEd exits any other way, the next launch offers to recover them.

## Export

**Export…** in the top bar (or Ctrl+M) renders the timeline from the original files:

| Format              | Use                                                  |
| ------------------- | ---------------------------------------------------- |
| H.264 (MP4)         | Plays everywhere; CRF 18, AAC 320 kb/s               |
| H.265 / HEVC (MP4)  | About half the size; slower; tagged `hvc1` for Apple |
| ProRes 422 HQ (MOV) | 10-bit master for further editing; PCM audio         |

Output is the sequence size or a smaller standard size (never upscaled), at the sequence
frame rate. Clips are letterboxed like the preview, gaps are black and silent, and audio is
mixed at 48 kHz without level normalisation. Exports write to `<name>.part` and are renamed
when finished; cancelling removes the partial file.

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
through the `media://clip/<id>` protocol (and proxies through `media://proxy/<id>`), which
supports HTTP range requests and only serves files that have been probed.
