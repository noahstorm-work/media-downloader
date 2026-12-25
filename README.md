# Media Downloader

A cross-platform desktop app for downloading videos, tracks and playlists, with
selectable video and audio-only formats, built with **Tauri v2 + React + TypeScript** and
powered by **yt-dlp**.

## Features

- Download a single video or an entire playlist from a URL, choosing which entries to keep.
  Paste a link anywhere with Ctrl+V, drag one onto the window, or pick it from the clipboard with one click.
- A tidy library by default: everything lands under `Media Downloader/Video|Audio/Single|Playlist/...`,
  so single videos, playlists, video and audio never mix. Every token in the pattern is editable in Settings.
- Video formats: **MP4 / MKV / WebM / MOV / AVI** (144p up to 8K, or best), with an
  optional codec preference (H.264, H.265, VP9 or AV1) and a 24/30/60 fps cap. MP4,
  MOV and AVI prefer H.264/AAC so the file plays everywhere, while MKV/WebM keep
  AV1/VP9 + Opus for the highest quality.
- Audio-only extraction: **original stream / MP3 / M4A / AAC / OPUS / Vorbis / FLAC /
  WAV / ALAC** with the common bitrates (320 down to 48 kbps), sample rates (96, 48,
  44.1 or 22.05 kHz) and mono/stereo output. FLAC/WAV/ALAC stay lossless, and
  "Original (best)" extracts without re-encoding. Your last choices are remembered
  for the next download.
- Subtitle tools: SRT/VTT/ASS/LRC sidecars, language filters, and optional embedding
  into MP4/MKV/MOV. Metadata, chapters, cover art and SponsorBlock categories are
  independent toggles.
- Playlist order is preserved three ways: zero-padded filenames (`01 - Title.mp4`), a
  `track` tag in the media metadata, and an optional `<playlist>.m3u8` written next to the files.
- Queue with pause / retry / cancel, plus **bulk actions**: select any rows (or select all)
  and pause, retry or stop hundreds of downloads in one click, with one-click retry of
  recoverable failures, of the needs-action group after fixing cookies or settings, or of
  selected failed rows, concurrency limits, bandwidth caps, resume
  of partial files, and aggregate progress for the whole run on the taskbar/dock icon. A
  queued row can be moved to the front with **Download next**. When failed downloads are waiting, saving Settings offers a **Review failed** link that opens the queue filtered to them. Failed downloads also have **Copy failed report (N)** for support, which copies a grouped summary with counts, links, diagnoses and error lines plus a reminder to review it before sharing. **Remove unavailable (N)** asks once, then clears permanently unavailable or removed failures from the list with a six-second **Undo**, leaving other failures alone.
- Downloads interrupted by a quit or crash resume from their saved position on the next
  launch, marked **Interrupted** in the queue until they finish. A setting can leave them
  paused instead.
- Cookie support for private, members-only and age-restricted videos: read cookies straight
  from Chrome, Edge, Firefox, Brave, Chromium, Vivaldi, Opera or Safari, or point at an exported
  `cookies.txt` with the built-in step-by-step export guide. One source at a time, only the
  browser name or file path is stored, and **Test cookies** in Settings checks it before a
  download depends on it.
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

## Supported sites

The app hands links to the bundled [yt-dlp](https://github.com/yt-dlp/yt-dlp), so it can
read many sites. We only claim support for the ones we test on every release:

| Site                  | What is tested                                                                          |
| --------------------- | --------------------------------------------------------------------------------------- |
| **YouTube**           | Videos, Shorts, playlists, channels, live replays, subtitles, chapters and SponsorBlock |
| **SoundCloud**        | Tracks and profile pages, saved as audio                                                |
| **archive.org**       | Item pages with downloadable audio or video                                             |
| **Dailymotion**       | Videos, including HLS-only streams                                                      |
| **Bandcamp**          | Tracks and albums, saved as audio                                                       |
| **Mixcloud**          | Shows and profile pages, saved as audio                                                 |
| **TikTok**            | Videos and profile feeds, downloaded as video or audio                                  |
| **PeerTube**          | Videos and playlists on public instances                                                |
| **Twitch**            | Clips, past broadcasts and channel video pages                                          |
| **Streamable**        | Single videos, including short clips                                                    |
| **Kick**              | Clips and channel clip listings; live streams are not queued                            |
| **TED**               | Talks and playlists                                                                     |
| **Odysee**            | Videos and channel pages                                                                |
| **Rumble**            | Single videos                                                                           |
| **Wikimedia Commons** | File pages with video or audio                                                          |
| **media.ccc.de**      | Talks and conference playlists                                                          |
| **Jamendo**           | Single tracks, saved as audio                                                           |
| **Rutube**            | Videos and channel video pages                                                          |
| **Medal.tv**          | Single clips                                                                            |
| **Loom**              | Share pages                                                                             |
| **VK**                | Single videos                                                                           |
| **Niconico**          | Single videos                                                                           |
| **ARTE**              | Single videos                                                                           |
| **9GAG**              | Animated posts as single videos                                                         |

Other yt-dlp sites often work: paste the link and try. They are not covered by our tests,
and site-specific extras such as chapters, subtitles or SponsorBlock only apply where the
site provides them. If a listed site breaks, open an issue with the link and a diagnostics
report. [docs/SITES.md](docs/SITES.md) explains what "supported" means, lists the stable
test URLs, and shows how a site is added.

## Install

Grab the installer for your platform from the
[latest release](https://github.com/noahstorm-work/media-downloader/releases/latest):

| Platform | Files                                   |
| -------- | --------------------------------------- |
| Windows  | `.exe` (NSIS installer) or `.msi`       |
| macOS    | `.dmg` (Apple Silicon and Intel builds) |
| Linux    | `.AppImage`, `.deb` or `.rpm`           |

The installers are not code-signed yet, so Windows SmartScreen and macOS Gatekeeper will
ask you to confirm the first launch. [INSTALL.md](INSTALL.md) walks through that prompt,
shows how to verify the SHA-256 checksum and GitHub build provenance, and covers updating
and uninstalling. From 0.3.0 on, the app can update itself from **Settings → Updates**.

The app bundles yt-dlp and its own Deno JS runtime, so a fresh install can
download without installing anything else. ffmpeg is too large to put in every
installer, so **Settings > Engine** offers a one-click **Install ffmpeg** button:
it downloads pinned ffmpeg and ffprobe builds, verifies their SHA-256, and stores
them in the app's `bin` folder. You can still use your own copies from `PATH`.

Once installed they show up in **Settings > Engine**, where you can also update
yt-dlp and ffmpeg in one click. If a download fails because the site changed,
the app updates yt-dlp once and retries automatically; the queue log shows what
happened.

## Tech stack

| Layer    | Choice                                              |
| -------- | --------------------------------------------------- |
| Shell    | Tauri v2 (Rust)                                     |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui |
| State    | Zustand                                             |
| Engine   | yt-dlp + ffmpeg + bundled Deno (JS runtime)         |
| Storage  | SQLite (rusqlite)                                   |

## Prerequisites

- [Node.js](https://nodejs.org/) 22+
- [Rust](https://rustup.rs/) stable (MSVC toolchain on Windows)
- On Windows: Visual Studio C++ Build Tools
- On Linux: `libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf`
- On macOS: Xcode Command Line Tools
- Engine binaries: `pnpm fetch-engines` downloads the pinned yt-dlp and Deno
  releases into `src-tauri/binaries/` (gitignored) and Tauri ships them as
  sidecars, so users do not need Node.js or Deno installed. `tauri dev` and
  `tauri build` need them present. ffmpeg is installed on demand from
  **Settings > Engine**, or can come from your `PATH`; for development you can
  also drop `ffmpeg` and `ffprobe` into the app's `bin` folder.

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

| Command              | Description                                        |
| -------------------- | -------------------------------------------------- |
| `pnpm dev`           | Start the Vite dev server                          |
| `pnpm build`         | Type-check and build the frontend                  |
| `pnpm tauri dev`     | Run the app in development                         |
| `pnpm tauri build`   | Build production installers                        |
| `pnpm fetch-deno`    | Download the Deno sidecar for this platform        |
| `pnpm fetch-engines` | Download the pinned Deno and yt-dlp sidecars       |
| `pnpm lint`          | ESLint                                             |
| `pnpm format`        | Prettier                                           |
| `pnpm typecheck`     | TypeScript type-check                              |
| `pnpm format:check`  | Check formatting without writing files             |
| `pnpm test`          | Unit tests (Vitest)                                |
| `pnpm test:scripts`  | Release tooling tests (Node test runner)           |
| `pnpm test:e2e`      | End-to-end tests (Playwright, mocked Tauri bridge) |
| `pnpm test:rust`     | Rust unit and integration tests                    |
| `pnpm release:notes` | Preview the release notes for a tag                |
| `pnpm probe:site`    | Check a site with the pinned yt-dlp                |
| `pnpm probe:canary`  | Re-probe every canary row in docs/SITES.md         |

The smoke tests under `src-tauri/tests/` are ignored by default so CI stays offline.
Run them against the network with
`cargo test --manifest-path src-tauri/Cargo.toml --test engine_smoke --locked -- --ignored --nocapture`.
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

## Privacy

The app has no accounts, telemetry or analytics. Your library and settings stay
in a local SQLite database, and diagnostics are built locally and copied by you.
[PRIVACY.md](PRIVACY.md) lists every network request and the data each one
carries; [THIRD_PARTY.md](THIRD_PARTY.md) lists the bundled and on-demand engine
licenses.

## Notes

Downloading videos may be subject to the terms of service of the source site and
copyright law. This tool is intended for personal, lawful use only.

Security reports: see [SECURITY.md](SECURITY.md). Do not open a public issue for a
vulnerability.
