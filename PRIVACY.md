# Privacy

Media Downloader is a local desktop app. It has no account system, no
telemetry, and no analytics. Nothing you download or configure is sent to the
maintainer.

## What stays on your machine

- The download library and settings live in a SQLite database in the app's
  per-user data folder:
  - Windows: `%APPDATA%\io.github.noahstorm-work.media-downloader\`
  - macOS: `~/Library/Application Support/io.github.noahstorm-work.media-downloader/`
  - Linux: `~/.local/share/io.github.noahstorm-work.media-downloader/`
- Downloaded media stays wherever you chose in Settings.
- Engine binaries live in a separate `bin` folder under the same per-user data
  directory (`media-downloader/bin` on every platform).
- Cookies are never copied into the app. It stores only the browser name or the
  path to a `cookies.txt` file you selected; yt-dlp reads the cookies locally.
- Proxy settings are stored locally. Diagnostics reports show only
  "configured" or "not configured", never the proxy URL or credentials.

## Network requests

The app itself only contacts:

- **The site you ask it to download from**, through yt-dlp. That site sees the
  request as it would from a browser, including your IP address and any cookies
  you configured.
- **GitHub** for update checks, release downloads, and the optional ffmpeg
  download (`github.com/eugeneware/ffmpeg-static`). These requests include the
  app name and version in the HTTP user agent; they do not include
  your library, settings or download history.
- **GitHub** when you press **Update yt-dlp**, because yt-dlp updates itself
  from its own release page.

No other server is contacted by the app. The sites you download from may have
their own privacy policies.

## Diagnostics

**Settings > Copy diagnostics** builds a report locally, copies it to your
clipboard, and shows it to you. It is never uploaded automatically. Before
copying, the report shortens paths under your home directory, replaces proxy
credentials with "configured" or "not configured", and includes only the five
most recent failures rather than your full history. Review the report before
pasting it into an issue.

## Removing your data

Removing the app and deleting its per-user data folder removes the local
database, settings and engine binaries. The app does not keep a copy anywhere
else.

## Changes

This policy is part of the source repository. Material changes are noted in
[CHANGELOG.md](CHANGELOG.md).
