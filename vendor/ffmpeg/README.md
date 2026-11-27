# Bundling FFmpeg (optional)

Put `ffmpeg.exe` and `ffprobe.exe` in this folder before running `npm run dist` to ship them
inside the installer (they're copied to `resources/ffmpeg`, which VideoEd checks after the
`VIDEOED_FFMPEG`/`VIDEOED_FFPROBE` overrides and before `PATH`).

They are not committed. Check the licence of the build you ship: the common Windows "full"
builds are GPL, which puts obligations on distributing the installer (offering the FFmpeg
source, and the licence terms). An LGPL build avoids most of that but lacks some encoders
(such as libx264 and libx265, which the H.264/HEVC software presets use).
