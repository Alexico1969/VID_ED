# VideoEd

Desktop video editor built with Electron, React, TypeScript and FFmpeg.

## Requirements

- Node.js 24+
- FFmpeg and ffprobe on `PATH`, or point to them with `VIDEOED_FFMPEG` / `VIDEOED_FFPROBE`

## Scripts

| Command             | What it does                                  |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Run the app with hot reload                   |
| `npm run build`     | Typecheck and build to `out/`                 |
| `npm run preview`   | Run the production build                      |
| `npm test`          | Unit tests (Vitest)                           |
| `npm run lint`      | ESLint                                        |
| `npm run typecheck` | TypeScript for main/preload and renderer      |
| `npm run format`    | Prettier                                      |
| `npm run pack`      | Build the app unpacked in `dist/win-unpacked` |
| `npm run dist`      | Build the Windows installer in `dist/`        |

## Keyboard shortcuts

Press **?** (or F1, or the **?** button in the top bar) for the full shortcut map. Shortcuts go to
whichever panel you last clicked: the media bin and viewer share the viewer shortcuts; the
timeline has its own. The list lives in `src/renderer/src/lib/shortcuts.ts`.

## Edit modes and markers

The timeline toolbar has three edit modes for dragging clip edges:

| Mode   | Key | Dragging an edge…                                                            |
| ------ | --- | ---------------------------------------------------------------------------- |
| Select | V   | trims the clip, stopping at its neighbours                                   |
| Ripple | B   | trims and moves every later clip on the track with it, so no gap opens       |
| Roll   | R   | moves the cut between two touching clips: one gets longer, the other shorter |

**Shift + Delete** (or Delete in Ripple mode) deletes the selection and closes the gap on each
clip's track. Other tracks are left alone.

**M** (or **+ Marker**) adds a marker at the playhead. Markers show as flags on the ruler: click to
jump, drag to move, double-click to rename or delete. They're snap points and edit points (↑/↓),
and export as chapters in MP4 and MOV files.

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
| Colour    | Brightness, contrast, saturation (0–200 %), sepia (0–100 %) and hue (±180°). Double-click a slider to reset.                                                    |
| Fades     | Fade in/out from black and silence.                                                                                                                             |
| Crossfade | Dissolve from the clip that ends where this one starts, centred on the cut. It needs media beyond the cut on both sides and is shortened if there isn't enough. |
| Logo      | **Logo in**: the Molloy, F0rced Entry or Slyce Alliance logo zooms over the clip's start, dipping through black (see below). Replaces a crossfade.              |
| Volume    | Gain −60 to +12 dB, or keyframes (added at the playhead) interpolated in dB.                                                                                    |
| Titles    | **+ Title** (or T) adds one at the playhead on the top video track: text, size, colour, position, bold, background box.                                         |

Preview and export use the same maths (render segments, envelopes and CSS-filter colour formulas
in `src/shared/effects.ts`), and titles are rasterised once by the app for both, so what you
see is what you export. Slider drags undo as a single step. Projects with effects are saved in
format 2 (format 3 adds markers, format 4 logo transitions and stingers, format 5 chroma keys, format 6 banner titles, format 7 F0rced Entry branding, format 8 text effects, format 9 blocks, format 10 Slyce Alliance branding); older builds refuse newer files rather than dropping what they don’t understand.

## Built-in clips

Video files in `assets/clips` ship with the app (installed to `resources\clips` in the app
folder) and are listed under **Built-in clips** at the top of the Media panel. **+ Add** puts
one in the bin and appends it to the end of the timeline. To ship different clips, change the
files in `assets/clips` and rebuild (`npm.cmd run dist`).

## Tool rail

The strip on the far left switches the panel next to it between **Media** (the bin) and
ready-made presets (`src/renderer/src/lib/library.ts`):

| Tab         | Presets                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text        | Banners (Molloy, F0rced Entry, Slyce Alliance), five text effects in the last two looks, title, headline, lower third, subtitle, top caption, callout, chapter, end |
| Blocks      | Steel plate, hazard, classified, recruiting, emblem, blackout, full logo: solid rectangles that hide things, in both looks                                          |
| Transitions | Crossfade 0.5/1/2 s, 3D logo and logo 1/2 s (Molloy, F0rced Entry, Slyce Alliance), dip to black, fades, remove                                                     |
| Filters     | Original, black & white, noir, vivid, warm, vintage, sepia, faded, bright, moody, dreamy                                                                            |
| Chroma key  | Settings panel for the selected clip (see below)                                                                                                                    |
| Speed       | 0.25× to 4×                                                                                                                                                         |
| Audio       | Mute, −12, −6, 0 and +6 dB (replaces volume keyframes)                                                                                                              |

Click a preset to apply it to the selected timeline clips (text is added at the playhead), or
drag it onto a clip. Dropped on a clip, a cut transition goes on the cut nearest the cursor. Each
application is one undo step; clips a preset doesn't suit are skipped. Filter tiles preview on
the selected clip's thumbnail, and every preset is an ordinary clip setting you can fine-tune in
the Clip inspector.

## Blocks

**Blocks** cover part of the picture to hide it (chat, names, locations), in the F0rced Entry
or Slyce Alliance look. Click one to add it from the playhead to the end of the footage under it, on its own track
above everything. With playback paused, drag it in the viewer to move it and pull its edges or
corners to stretch it; it snaps to the frame's edges and centre (Alt turns that off), and arrow
keys nudge it (Shift: 10 pixels). Style, look, label, colour and exact position are in the Clip inspector.

Blocks are solid from their first frame to their last: fades and crossfades are ignored, and
edges round outwards to whole pixels. They stay put, so follow something that moves with several
shorter blocks, or a bigger one. If you later move, lengthen or crossfade the footage, check the
block still covers it. Geometry is in `src/shared/block.ts`, drawing in
`src/renderer/src/lib/blockRaster.ts`.

## F0rced Entry set

Everything Molloy has, for the EVE Online corporation F0rced Entry (ivory flame, crossed swords,
black and red):

- **Built-in clips:** _F0rced Entry Intro_ (9 s, "PRESENTS") and _F0rced Entry Mini Intro_ (6.1 s,
  fades out): a sealed door is cut open and blown apart, the swords clash and the flame ignites.
- **Transitions:** _F0rced 3D_ (stinger) and _F0rced 1 s / 2 s_ (logo over a red glow). The Clip
  inspector can switch an existing transition between the logos.
- **Text:** _F0rced Entry_ banner, same layout and animation as the Molloy one. Banner designs are
  colour tables in `src/shared/banner.ts`.

- **Text effects:** _Terminal_ (typed on a monitor with a blinking block cursor), _Decrypt_
  (scrambled characters resolve), _Target lock_ (brackets lock on), _Torch cut_ (letters burnt
  out by a torch) and _Warp in_ (letters drop out of warp). Text, size, colour and position are
  editable, and the Clip inspector can switch effects. Timing is in `src/shared/textFx.ts`,
  drawing in `src/renderer/src/lib/textFxRaster.ts`. The export renders the intro, one turn of
  the hold's loop and the outro as frames, and FFmpeg repeats the loop.

The sources are in `assets/source/forced-entry`. Run from the repo root (needs Python with numpy
and Pillow, Blender and FFmpeg):

```
python assets/source/forced-entry/trace_logo.py
npx.cmd electron assets/source/forced-entry/render.cjs logo src/renderer/src/assets/logo-forced-entry.png
python assets/source/intro-sound/mix.py forced-entry intro intro.wav
npx.cmd electron assets/source/forced-entry/render.cjs video intro intro.wav "assets/clips/F0rced Entry Intro.mp4"
blender -b assets/source/logo-stinger.blend --python assets/source/forced-entry/build_stinger.py
blender -b assets/source/forced-entry/stinger.blend -o C:/temp/f_#### -a
node assets/source/forced-entry/sound.mjs stinger whoosh.wav
```

Use `mini` instead of `intro` for the short clip; what happens when, and the wording, is in
`times.mjs`. The stinger is then encoded with the FFmpeg command under _3D logo transition_.

## Slyce Alliance set

The same set for the EVE Online alliance Slyce Alliance (two-part S in indigo and silver, segmented
lettering, mining ship). Presets are listed under a heading per group in each tab:

- **Built-in clips:** _Slyce Alliance Intro_ (9 s, "PRESENTS") and _Slyce Alliance Mini Intro_
  (6.1 s, fades out): the ship drops out of warp, a blade of light slices the picture, the halves
  of the S lock together along the cut and the name lights up.
- **Transitions:** _Slyce 3D_ (stinger) and _Slyce 1 s / 2 s_ (the whole logo over an indigo glow).
- **Text:** _Slyce banner_, and the five text effects in indigo and silver (_Torch cut_ becomes
  _Laser cut_).
- **Blocks:** all six, with gold warning stripes and _SLYCE ALLIANCE IS RECRUITING_, plus _Full
  logo_. An emblem block without a label shows the whole logo once it is wide enough.

**Look** in the Clip inspector switches a text effect or block between the two groups; the colours
are in `src/renderer/src/lib/fxPalette.ts`, the groups in `src/shared/brand.ts`.

The sources are in `assets/source/slyce-alliance` and work like the F0rced Entry ones above, with
two differences: `make_logo.py` redraws the logo from measurements of `original.png` (and cuts out
the ship), and the logo is rendered twice:

```
python assets/source/slyce-alliance/make_logo.py
npx.cmd electron assets/source/slyce-alliance/render.cjs logo emblem src/renderer/src/assets/logo-slyce-alliance.png
npx.cmd electron assets/source/slyce-alliance/render.cjs logo full src/renderer/src/assets/logo-slyce-alliance-full.png
```

Render videos to a path without spaces and rename them; `npx.cmd` trips over quoted ones.

## Molloy banner

The first **Text** preset is an animated lower third in the school's colours (sampled from the
logo). The logo pops in on a round badge, a light-blue banner with a slanted end and accent
stripes sweeps out from behind it with a sheen, and the dark-blue text slides in; at the end it
plays out in reverse (about 1.4 s in, 0.7 s out; both shrink to fit short clips). New banners
last 6 s.

In the Clip inspector, line 1 of the text is the main line and line 2 an optional smaller one;
leave the text empty for just the badge and banner. **Size** scales the whole banner, **Text
colour** changes the text (**School blue** resets it). The animation timing lives in
`src/shared/banner.ts` and the drawing in `src/renderer/src/lib/bannerRaster.ts`; for export the
app renders the intro and outro frames plus one still for the hold, which FFmpeg joins.

## Chroma key

The **Chroma key** tab makes one colour of the selected video or image clip see-through, so the
clips on the tracks below show through it (put the green-screen clip on V2 over a background on
V1). Turn it on, then pick the key colour with **Pick from preview** (click the backdrop in the
program viewer; Esc cancels) or the colour box, and adjust:

- **Tolerance**: how close to the key colour a pixel must be to disappear.
- **Edge softness**: how gradually edges fade from see-through to solid.
- **Spill removal**: pulls the green or blue tint out of the edges of what's kept (green and
  blue keys only).
- **Show matte**: shows the mask in the viewer (white kept, black see-through) while tuning.

Keyed clips show **KEY** on the timeline. The distance is measured in RGB, so neutral colours
such as black can be keyed too. The preview keys each frame with exactly the maths of FFmpeg's
`colorkey` and `despill` filters, which the export uses (`src/shared/chromaKey.ts`); the key is
taken from the clip's own colours, before its colour correction.

## 3D logo transition (stinger)

**3D logo** (Transitions tab, or **3D logo in** in the Clip inspector) plays a
3-second pre-rendered clip over a cut: the Molloy logo spins in from the distance, holds for a
second while a light sweeps across it and the picture dims, then rushes the camera, covering
the whole frame at the cut, with its own whoosh-and-hit sound. The new clip starts 2.33 s into
it, while the frame is covered, and the stinger is snapped to the timeline's frame grid so the
preview and export switch at the same frame. It plays over all tracks, needs no media beyond the
cut, and shows as a **3D LOGO** band on the timeline.

Stingers live in `assets/stingers` (installed to `resources\stingers`) as VP9 WebM with alpha
and Opus sound, listed in `src/shared/stinger.ts` with their cut point. The 3D logo was
rendered in Blender from `assets/source/logo-stinger.blend` (scene "Logo Stinger", EEVEE,
1920×1080, 30 fps, transparent film) with the sound from `assets/source/stinger-sound.mjs`, and encoded with:

```
ffmpeg -framerate 30 -i f_%04d.png -i whoosh.wav -filter_complex "[0:v]format=rgba,tpad=stop=14:color=black@0,format=yuva420p[v]" -map "[v]" -map 1:a -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 0 -crf 30 -row-mt 1 -auto-alt-ref 0 -c:a libopus -b:a 128k molloy-3d.webm
```

If you re-render it, measure where the frame is fully covered (alpha 255 everywhere) and set
`cutUs` to the middle of that span. Export decodes stingers with `libvpx-vp9`, which keeps
the alpha channel (FFmpeg's built-in VP9 decoder drops it).

## Logo transition

**Logo 1 s / 2 s** (Transitions tab, or **Logo in** in the Clip inspector) is a stinger centred on
a clip's start: the logo grows over the outgoing picture while it dims to black, the frame is the
logo on black at the cut, and the next clip comes up from black as the logo keeps growing and
fades out. Underneath it's a plain cut, so it needs no extra media either side, and on a clip with
nothing before it, it works as an intro. It draws over all tracks and shows as a **LOGO** band on
the timeline.

The logo is `src/renderer/src/assets/logo-transition.png`: the artwork with its black background
keyed out (FFmpeg `colorkey`), cropped to the logo. To use another logo, replace that PNG with
any transparent image. The animation is in `src/shared/logoTransition.ts`. Export uses the
same drawing code: the app renders each frame of the transition and FFmpeg lays them over the
edit.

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

VideoEd remembers the folder of the last project you saved or opened: **Open…** and **Save As…**
start there. **Recent ▾** next to Open lists the last 5 projects saved or opened, with their
folders, for one-click opening (they're also in the taskbar icon's jump list); a project that
has been moved or deleted is marked and dropped from the list when you try it. Once a project is
saved, **Export…** suggests its name for the movie file. This is kept in `recent.json` in the
app's data folder.

Unsaved changes show as • in the title. They're autosaved 3 seconds after each edit (at least
every 15 seconds while you keep editing) to a separate slot, never over your project. Saving, or
choosing **Don't save** on close, clears it. If VideoEd exits any other way (a crash, a kill, a
power cut), the next launch offers to **Recover** them; closing VideoEd before answering keeps
the offer for next time. If only the window crashes or stops responding, VideoEd says so and
offers **Reload and recover**, which brings back the work from the last autosave straight away.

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

**Encoder:** H.264 and HEVC can use the GPU (NVIDIA NVENC, Intel Quick Sync, AMD AMF) for much
faster exports at slightly larger sizes. The dialog only offers encoders that work on this
machine: each is tried with a tiny test encode the first time the dialog opens. ProRes is
always encoded on the CPU.

## Installer

`npm run dist` builds `dist/VideoEd Setup <version>.exe`: a per-user NSIS installer with a choice
of folder, Start-menu and desktop shortcuts, and a `.vedproj` file association (double-clicking a
project opens it; with VideoEd already open, it opens in the existing window).

FFmpeg is **not** bundled. The installed app finds it through `VIDEOED_FFMPEG`/`VIDEOED_FFPROBE`,
then `resources/ffmpeg` next to the app, then `PATH`. To ship it inside the installer, see
`vendor/ffmpeg/README.md` (and mind the licence of the build you ship). The installer is not
code-signed, so Windows SmartScreen will warn on first run until it's signed.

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
