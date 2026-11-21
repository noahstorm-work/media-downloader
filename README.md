# Media Downloader

A cross-platform desktop app for downloading YouTube playlists and individual videos, with
selectable video and audio-only formats, built with **Tauri v2 + React + TypeScript** and
powered by **yt-dlp**.

## Features

- Download a single video or an entire playlist from a URL.
- Video formats: **MP4 / MKV / WebM** (360p up to 4K/8K, or best).
- Audio-only extraction: **MP3 / M4A / AAC / OPUS / FLAC / WAV** with bitrate control.
- Playlist order is preserved: files are zero-padded (`01 - Title.mp4`), audio gets
  `track`/`tracktotal` tags, and an optional `playlist.m3u8` is generated.
- Queue with pause / resume / cancel, concurrent downloads, and resume of partial files.
- Library with search, tags and storage info; history survives restarts.
- Download Doctor: plain-language explanations and one-click fixes for common yt-dlp errors.
- Light / dark theme, full keyboard support, open source (MIT).

## Tech stack

| Layer    | Choice                                              |
| -------- | --------------------------------------------------- |
| Shell    | Tauri v2 (Rust)                                     |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui |
| State    | Zustand, TanStack Query                             |
| Engine   | yt-dlp + ffmpeg + Deno (JS challenge runtime)       |
| Storage  | SQLite (rusqlite)                                   |

## Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Rust](https://rustup.rs/) stable (MSVC toolchain on Windows)
- On Windows: Visual Studio C++ Build Tools
- On Linux: `libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf`
- On macOS: Xcode Command Line Tools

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

| Command            | Description                       |
| ------------------ | --------------------------------- |
| `pnpm dev`         | Start the Vite dev server         |
| `pnpm build`       | Type-check and build the frontend |
| `pnpm tauri dev`   | Run the app in development        |
| `pnpm tauri build` | Build production installers       |
| `pnpm lint`        | ESLint                            |
| `pnpm format`      | Prettier                          |
| `pnpm typecheck`   | TypeScript type-check             |
| `pnpm test`        | Unit tests (Vitest)               |
| `pnpm test:e2e`    | End-to-end tests (Playwright)     |

## Project structure

```
src/                     Frontend (React)
  components/            UI primitives and feature components
  features/              Home, Queue, Library, Settings
  stores/                Zustand stores
  lib/                   Tauri bindings, types, helpers
src-tauri/               Rust backend
  src/commands/          Tauri commands
  src/engine/            yt-dlp wrapper, download manager, organizer
  src/db/                SQLite layer
tests/e2e/               Playwright tests
```

## Notes

Downloading videos may be subject to the terms of service of the source site and
copyright law. This tool is intended for personal, lawful use only.
