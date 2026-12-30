# Third-party notices and corresponding source

Nomi runs FFmpeg and ffprobe as separate command-line programs. Their respective licenses apply to the bundled executables.

## FFmpeg

Nomi uses `ffmpeg-static@5.3.0` to locate FFmpeg. All three desktop installers ship FFmpeg 6.1.1 builds compiled without `--enable-nonfree`. Nomi verifies each downloaded archive before extraction and checks the executable’s SHA-256 digest and size before use.

### Desktop builds

FFmpeg’s [macOS download page](https://ffmpeg.org/download.html#build-mac) lists evermeet.cx for Intel Macs only, and [evermeet.cx does not provide Apple Silicon arm64 builds](https://evermeet.cx/ffmpeg/apple-silicon-arm). For Apple silicon, Nomi uses Martin Riedl’s arm64 build linked below. FFmpeg’s [Windows download page](https://ffmpeg.org/download.html#build-windows) lists gyan.dev (GyanD).

**macOS arm64 (`darwin-arm64`)** uses [Martin Riedl’s static FFmpeg 6.1.1 build](https://ffmpeg.martin-riedl.de/info/detail/macos/arm64/1708546399_6.1.1). Built with `--enable-gpl`, it is redistributable under `GPL-2.0-or-later`.

- [FFmpeg 6.1.1 source](https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz), [Riedl’s build scripts (`c74db197c505`)](https://git.martin-riedl.de/ffmpeg/build-script/src/commit/c74db197c505ed82a62c95a8c0e31f343807e972) ([repository](https://git.martin-riedl.de/ffmpeg/build-script)), and [build configuration and library versions](https://ffmpeg.martin-riedl.de/download/macos/arm64/1708546399_6.1.1/versions.txt)
- [ZIP archive](https://ffmpeg.martin-riedl.de/download/macos/arm64/1708546399_6.1.1/ffmpeg.zip) SHA-256 `b2511beca5ee12d537b45201ade0a64f61e8c670725955bed81a8f600fa886a1`
- Executable (59,209,024 bytes) SHA-256 `275e0e8c62e3a2f7a75ddd11930ee515913a2bf4082fe18f3fb572dbb5e37d4b`

**macOS x64 (`darwin-x64`)** uses FFmpeg `6.1.1-tessus` from [evermeet.cx](https://evermeet.cx/ffmpeg/) via `eugeneware/ffmpeg-static` release `b6.1.1`. Built with `--enable-gpl --enable-version3`, it is licensed under `GPL-3.0-or-later`.

- [FFmpeg 6.1.1 source](https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz), [evermeet.cx build details](https://evermeet.cx/ffmpeg/info/ffmpeg/6.1.1) and [packaging script](https://github.com/eugeneware/ffmpeg-static/blob/b6.1.1/download-binaries/index.sh#L93-L102)
- Executable SHA-256 `ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894`

**Windows x64 (`win32-x64`)** uses FFmpeg `6.1.1-essentials_build-www.gyan.dev` from [GyanD/codexffmpeg](https://www.gyan.dev/ffmpeg/builds/) via `eugeneware/ffmpeg-static` release `b6.1.1`. It is licensed under GPL v3 or later (`GPL-3.0-or-later`).

- [FFmpeg 6.1.1 source](https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz), [GyanD’s release and source revision](https://github.com/GyanD/codexffmpeg/releases/tag/6.1.1) and [packaging script](https://github.com/eugeneware/ffmpeg-static/blob/b6.1.1/download-binaries/index.sh#L36-L46)
- Executable SHA-256 `04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00`

All three desktop builds may be redistributed under GPL v3. Section 13 of [GPL v3](https://www.gnu.org/licenses/gpl-3.0.html#section13) and [AGPL v3](https://www.gnu.org/licenses/agpl-3.0.html#section13) provides compatibility with Nomi’s `AGPL-3.0-only` license. Each program retains its own license.

### CI and development only

**Linux x64 and arm64** use static FFmpeg `7.0.2` builds from [johnvansickle.com](https://johnvansickle.com/ffmpeg/) via `eugeneware/ffmpeg-static` release `b6.1.1`, licensed under `GPL-3.0-or-later`. Desktop installers exclude these builds.

### Corresponding source and builds

- [FFmpeg 6.1.1 source archive](https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz) and [upstream commit e38092ef93](https://github.com/FFmpeg/FFmpeg/commit/e38092ef93)
- [FFmpeg license terms](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/LICENSE.md), [GPL v2](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/COPYING.GPLv2) and [GPL v3](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/COPYING.GPLv3)
- [ffmpeg-static build scripts](https://github.com/eugeneware/ffmpeg-static/tree/b6.1.1) and [release artifacts](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)

## ffprobe

Nomi obtains ffprobe through `@ffprobe-installer/ffprobe@^2.1.2`. The platform-specific builds use `LGPL-2.1` or `GPL-3.0`. The [FFmpeg download page](https://ffmpeg.org/download.html) provides the upstream source.

## libheif (HEIC photos)

Nomi opens HEIC photos with `heic-decode@2.1.0` (ISC, © Kiril Vatev) and `libheif-js@1.23.7`, an Emscripten build of libheif 1.23 that includes the libde265 decoder. Both libraries are licensed under `LGPL-3.0`. The license texts ship inside the package, and `node_modules/libheif-js` can be replaced with your own build.

- Source: [libheif](https://github.com/strukturag/libheif), [libde265](https://github.com/strukturag/libde265), [libheif-js build scripts](https://github.com/catdad-experiments/libheif-js) and [heic-decode](https://github.com/catdad-experiments/heic-decode)

## The bundled example film

`resources/first-film/` holds the film shown the first time Nomi is opened.

- Music: *Blessed is the Wood* by Daniel William Lawrence, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), from [Zenodo record 20898495](https://zenodo.org/records/20898495), shortened to fit the film.
- Clips and product photo: generated for Nomi through APIMart, whose [terms](https://apimart.ai/terms) (clause 5) assign the output to the account holder. The brand and the product are fictional.

## rea-video (shot boundary detection)

Nomi’s TypeScript shot boundary detector (`electron/video/shotTrack.ts`, `electron/video/shotFrameOps.ts`, `electron/video/shotTransitions.ts`, and `electron/video/shotBoundaryDetect.ts`) is derived from `rea-video` (`rea_video/shots.py`, `rea_video/transitions.py`, and `rea_video/media.py`), Copyright 2026 JuneYaooo, licensed under the [Apache License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0).

- Modifications: ported from Python/NumPy/OpenCV to pure TypeScript typed arrays so Nomi detects shot boundaries locally without bundling Python or OpenCV, replacing OpenCV optical flow and LK/RANSAC similarity with compact block-matching motion estimation and Shi-Tomasi + RANSAC 2D similarity on 96px thumbnails.
