# Third-party notices

Media Downloader is MIT-licensed. It bundles or downloads the components below.
The full dependency inventory is in `pnpm-lock.yaml` and
`src-tauri/Cargo.lock`; `pnpm licenses list` and `cargo about` (or
`cargo license`) can print the resolved licenses.

## Bundled with every installer

| Component | Version    | License   | Source                           |
| --------- | ---------- | --------- | -------------------------------- |
| yt-dlp    | 2026.11.23 | Unlicense | https://github.com/yt-dlp/yt-dlp |
| Deno      | 2.9.8      | MIT       | https://github.com/denoland/deno |

The yt-dlp and Deno binaries are shipped unmodified. Their license texts are in
their upstream repositories.

## Downloaded on demand

| Component        | Version                                   | License | Source                                      |
| ---------------- | ----------------------------------------- | ------- | ------------------------------------------- |
| ffmpeg / ffprobe | 6.1.1 (`eugeneware/ffmpeg-static` b6.1.1) | GPL-3.0 | https://github.com/eugeneware/ffmpeg-static |

**Settings > Engine > Install ffmpeg** downloads these builds from the pinned
GitHub release and verifies their SHA-256 before use. They are not part of the
installer. The upstream release publishes the GPLv3 license and build notes next
to the binaries. The app does not modify them; the corresponding source is
available from the FFmpeg project and the build recipe linked from
`eugeneware/ffmpeg-static`.

If you prefer a different FFmpeg build, install ffmpeg and ffprobe on `PATH` or
in the app's `bin` folder; the app uses whichever it finds first.

## Application dependencies

- Tauri v2: Apache-2.0 or MIT.
- React, React DOM, Vite, Tailwind CSS, and the other npm packages: see
  `pnpm-lock.yaml` and `pnpm licenses list`.
- Rust crates: see `src-tauri/Cargo.lock` and `cargo license`.

## Attribution

YouTube is a trademark of Google LLC. Media Downloader is not affiliated with
YouTube, yt-dlp, FFmpeg or Deno.
