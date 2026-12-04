# Security policy

## Supported versions

The latest release is supported. Security fixes are shipped as a new release;
older versions are not patched.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Use GitHub's private reporting:
[Report a vulnerability](https://github.com/noahstorm-work/media-downloader/security/advisories/new).

Include what you did, what happened, and the app version from
**Settings → Updates** (or the sidebar). If the problem involves a downloaded
file or a URL, say which format and site. You will get an acknowledgement as
soon as possible; this is a volunteer project, so please allow a few days.

## What is in scope

- The desktop app: Rust backend, React frontend, Tauri configuration and
  capabilities.
- The release pipeline: workflow files, update signing, published artifacts.
- The way the app handles untrusted input: video URLs, yt-dlp output, cookie
  files, downloaded filenames.

Out of scope: vulnerabilities in yt-dlp, ffmpeg, Deno or WebView2/WKWebView
itself (report those upstream), and anything that requires an attacker to
already have control of your machine or your GitHub account.

## How the app protects you

- **Cookies.** The app stores only the browser name or the path to a
  `cookies.txt` file you chose. Cookie values are never read into the app, never
  logged, and never sent anywhere except to yt-dlp on your machine.
- **Downloads.** yt-dlp runs without a console window and with the app's own
  argument list; no shell string is built from a URL or a title.
- **Engine downloads.** yt-dlp and Deno are bundled and covered by the installer
  checksum and provenance. The optional one-click ffmpeg setup downloads from
  `github.com/eugeneware/ffmpeg-static` over HTTPS and verifies a pinned
  SHA-256 before the binaries are used.
- **Webview.** The frontend runs under a strict Content Security Policy: no
  remote scripts, no inline scripts, no frames, and network access limited to
  the app's own IPC bridge. See `src-tauri/tauri.conf.json`.
- **Updates.** Update packages are signed with a minisign key held by the
  maintainer and verified by the Tauri updater before installation. The public
  key is committed in `src-tauri/tauri.conf.json`. Installers are also attested
  with GitHub build provenance; see [INSTALL.md](INSTALL.md#verifying-a-download).
- **Local data.** The library and settings live in a local SQLite database. The
  app has no account system and sends no telemetry. See [PRIVACY.md](PRIVACY.md)
  for the complete list of local files and network requests.
- **Dependencies.** CI runs `pnpm audit` and `cargo audit` on every push.
  Bundled and on-demand engine licenses are listed in
  [THIRD_PARTY.md](THIRD_PARTY.md).
  High/critical npm advisories and Rust vulnerabilities fail the build; Rust
  "unmaintained" and "unsound" notices are reviewed but do not fail it.

## Known limitation: unsigned installers

The Windows and macOS installers are not signed with paid OS certificates, so
the first launch shows SmartScreen or Gatekeeper. This is documented in
[INSTALL.md](INSTALL.md) together with checksum and provenance verification,
which is what protects you from a tampered download.
