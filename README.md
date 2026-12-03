# Media Downloader

A cross-platform desktop app for downloading YouTube playlists and individual videos, with
selectable video and audio-only formats, built with **Tauri v2 + React + TypeScript** and
powered by **yt-dlp**.

## Features

- Download a single video or an entire playlist from a URL, choosing which entries to keep.
  Paste a link, drag one onto the window, or pick it from the clipboard with one click.
- A tidy library by default: everything lands under `Media Downloader/Video|Audio/Single|Playlist/...`,
  so single videos, playlists, video and audio never mix. Every token in the pattern is editable in Settings.
- Video formats: **MP4 / MKV / WebM** (360p up to 4K/8K, or best). MP4 prefers
  H.264/AAC so the file plays everywhere, while MKV/WebM keep AV1/VP9 + Opus for the
  highest quality.
- Audio-only extraction: **MP3 / M4A / AAC / OPUS / FLAC / WAV** with the common
  bitrates (320, 256, 192, 160, 128, 96, 64, 48 kbps) or best; FLAC/WAV stay lossless.
  Your last format and bitrate are remembered for the next download.
- Playlist order is preserved three ways: zero-padded filenames (`01 - Title.mp4`), a
  `track` tag in the media metadata, and an optional `<playlist>.m3u8` written next to the files.
- Queue with pause / resume / cancel, plus **bulk actions**: select any rows (or select all)
  and pause, resume or stop hundreds of downloads in one click, with one-click retry of every
  failure, concurrency limits, bandwidth caps, resume of partial files, and aggregate progress
  for the whole run on the taskbar/dock icon.
- Downloads interrupted by a quit or crash resume from their saved position on the next
  launch, marked **Interrupted** in the queue until they finish. A setting can leave them
  paused instead.
- Cookie support for private, members-only and age-restricted videos: read cookies straight
  from Chrome, Edge, Firefox, Brave, Chromium, Vivaldi, Opera or Safari, or point at an exported
  `cookies.txt` with the built-in step-by-step export guide. One source at a time, and only the
  browser name or file path is stored.
- Library with search, type filters, playlists as folders and local favorites; history
  survives restarts via SQLite.
  The grid is virtualized, so even thousands of downloads scroll smoothly.
- Download Doctor: plain-language explanations and one-click fixes for common yt-dlp errors,
  plus a collapsible raw log.
- A one-click **diagnostics report** in Settings redacts your home directory and proxy
  credentials, then copies app, engine and recent error details for a bug report.
- Desktop notifications on completion or failure, a native confirm dialog for destructive actions,
  light / dark / system theme and full i18n support (English today, more languages welcome).
- One-click **yt-dlp update** in Settings, plus optional close-to-tray so downloads keep running
  when the window is hidden.
- **In-app updates**: the app checks for a new release once at launch (or on demand in
  Settings), downloads it when you ask, verifies the signature, and restarts into it.
- Keyboard shortcuts: `Ctrl+1..4` switch tabs, `Ctrl+L` focuses the URL field.
- Open source (MIT).

## Install

Grab the installer for your platform from the
[latest release](https://github.com/noahstorm-work/media-downloader/releases/latest):

| Platform | Files                                   |
| -------- | --------------------------------------- |
| Windows  | `.exe` (NSIS installer) or `.msi`       |
| macOS    | `.dmg` (Apple Silicon and Intel builds) |
| Linux    | `.AppImage` or `.deb`                   |

The installers are not code-signed yet, so Windows SmartScreen and macOS Gatekeeper will
ask you to confirm the first launch. [INSTALL.md](INSTALL.md) walks through that prompt,
shows how to verify the SHA-256 checksum and GitHub build provenance, and covers updating
and uninstalling. From 0.3.0 on, the app can update itself from **Settings → Updates**.

The app bundles its own Deno JS runtime but does **not** ship yt-dlp or ffmpeg. Install them
and put them on your `PATH`, or drop the executables into the app's `bin` folder (Settings
shows the exact path for your platform):

- `yt-dlp` — [releases](https://github.com/yt-dlp/yt-dlp/releases)
- `ffmpeg` and `ffprobe` — [ffmpeg.org](https://ffmpeg.org/download.html)

Once installed they show up in **Settings → Engine**, where you can also update yt-dlp in
one click.

## Tech stack

| Layer    | Choice                                              |
| -------- | --------------------------------------------------- |
| Shell    | Tauri v2 (Rust)                                     |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui |
| State    | Zustand, TanStack Query                             |
| Engine   | yt-dlp + ffmpeg + bundled Deno (JS runtime)         |
| Storage  | SQLite (rusqlite)                                   |

## Prerequisites

- [Node.js](https://nodejs.org/) 22+
- [Rust](https://rustup.rs/) stable (MSVC toolchain on Windows)
- On Windows: Visual Studio C++ Build Tools
- On Linux: `libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf`
- On macOS: Xcode Command Line Tools
- Engine binaries: drop `yt-dlp`, `ffmpeg` and `ffprobe` into
  `%APPDATA%\media-downloader\bin` (Windows) or `~/.local/share/media-downloader/bin`
  (Linux/macOS). They are also picked up from your `PATH`.
- Deno is bundled: `pnpm fetch-deno` downloads the pinned release into
  `src-tauri/binaries/` (gitignored) and Tauri ships it as a sidecar, so users do not
  need Node.js or Deno installed. `tauri dev` and `tauri build` run it automatically;
  a system Deno or Node.js is only a fallback.

## Getting started

```bash
pnpm install
pnpm tauri dev
```

Build installers:

```bash
pnpm tauri build
```

## Scripts

| Command                  | Description                                        |
| ------------------------ | -------------------------------------------------- |
| `pnpm dev`               | Start the Vite dev server                          |
| `pnpm build`             | Type-check and build the frontend                  |
| `pnpm tauri dev`         | Run the app in development                         |
| `pnpm tauri build`       | Build production installers                        |
| `pnpm fetch-deno`        | Download the Deno sidecar for this platform        |
| `pnpm lint`              | ESLint                                             |
| `pnpm format`            | Prettier                                           |
| `pnpm typecheck`         | TypeScript type-check                              |
| `pnpm test`              | Unit tests (Vitest)                                |
| `pnpm test:scripts`      | Release tooling tests (Node test runner)           |
| `pnpm test:e2e`          | End-to-end tests (Playwright, mocked Tauri bridge) |
| `pnpm release:notes`     | Preview the release notes for a tag                |
| `cmd /c build-check.bat` | `cargo check` with the MSVC environment            |
| `cmd /c test-check.bat`  | `cargo test` with the MSVC environment             |
| `cmd /c smoke-check.bat` | Real download smoke tests (needs network)          |

The smoke tests under `src-tauri/tests/` are ignored by default so CI stays offline.
They exercise the real yt-dlp pipeline against a short Creative Commons clip, including
playlist ordering: zero-padded file names, the `track` tag read back with `ffprobe`, and
the generated M3U8 order. The full procedure, including the crash-and-resume rehearsal,
is in [docs/TESTING.md](docs/TESTING.md).

## Project structure

```
src/                     Frontend (React)
  components/            UI primitives, layout, error boundary, feature components
  features/              Home, Queue, Library, Settings
  stores/                Zustand stores (downloads, settings, theme)
  lib/                   Tauri bindings, types, helpers, i18n
scripts/                 Release tooling and manual test harnesses
src-tauri/               Rust backend
  src/commands/          Tauri commands
  src/engine/            yt-dlp wrapper, download manager, organizer
  src/db/                SQLite layer
  tests/                 Ignored end-to-end engine smoke tests
tests/e2e/               Playwright UI tests with a mocked Tauri IPC bridge
```

## Notes

Downloading videos may be subject to the terms of service of the source site and
copyright law. This tool is intended for personal, lawful use only.

Security reports: see [SECURITY.md](SECURITY.md). Do not open a public issue for a
vulnerability.
