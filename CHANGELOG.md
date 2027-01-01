# Changelog

All notable changes to Media Downloader are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use
[Semantic Versioning](https://semver.org/). The release workflow reads the
section for the pushed tag and uses it for both the release page and the in-app
update notes.

## [0.23.1] - 2027-01-01

Security and maintenance release; no application behavior changed.

### Security

- Updated `zbus` to 5.19.3 and 6.12.0, and `zvariant` to 5.15.2, for
  RUSTSEC-2026-0724, RUSTSEC-2026-0740, RUSTSEC-2026-0741 and
  RUSTSEC-2026-0752 (D-Bus message handling and deadlock denial-of-service
  issues).

### Changed

- The nightly engine canary now retries extraction up to three times, with a
  10-second delay, before reporting a site regression, so transient network
  failures do not raise false alarms.

## [0.23.0] - 2026-12-27

### Added

- Duplicate-link protection now warns before queueing a URL that is already
  queued, downloading, paused or in the Library, for single videos, pasted
  multi-link batches and playlist selections, with a **Queue anyway** path.
  Links use the same canonical URL rules as playlist sync, and Library
  **Download again** warns when another active queue item already has that
  link.
- Queue rows can now be reordered by dragging one queued row onto another or
  with **Move up** and **Move down** in the row and context menus. The new
  `reorder_queue` command validates queued rows, persists the new order for
  restarts, leaves other rows untouched and rolls back if saving fails.

### Changed

- Portaled context menus and the playlist sync dialog are wrapped in labelled
  landmarks, and the sync dialog now marks the app behind it inert while open
  without changing its focus trap, Escape handling or focus return.
- Update download status announcements are throttled to meaningful steps once
  per second while the progress bar keeps moving with every chunk.
- The Playwright accessibility suite now runs axe-core across Home, Queue,
  Library and Settings states, including menus and the sync dialog.

## [0.22.10] - 2026-12-26

### Changed

- Settings checkbox hints are now announced as part of each control's
  description. Unsaved changes are announced to screen readers, saving moves
  focus to the Settings heading when the save bar disappears, and keyboard
  shortcuts respect the leave-with-unsaved-changes guard.
- Library cards and Queue rows open their context menu from Shift+F10 or the
  Context Menu key, return focus when the menu closes or an action runs, and
  move focus to the Queue heading after a row is removed.
- The Format Picker links its codec, bitrate and audio-only source hints to the
  related controls, and Download Doctor sends **Open settings** to the proxy,
  engine or cookies section the diagnosis needs.
- AppShell announces route and theme changes, moves focus into the page after
  navigation links and Ctrl+1..4, returns to the download form with Ctrl+L, and
  keeps the skip link working.
- The Library missing-file banner now announces only the count and hint while
  keeping its Remove unavailable action outside the live status.

## [0.22.9] - 2026-12-25

### Added

- Failed downloads that are permanently unavailable or removed can now be
  cleared from the Queue in one step with **Remove unavailable (N)**. It asks
  for confirmation, keeps recoverable and needs-action failures, and offers a
  six-second **Undo** before the history entries are deleted.

## [0.22.8] - 2026-12-25

### Changed

- Settings fields now expose clean labels and hint descriptions to assistive
  technology, with buttons kept outside field labels and section links moving
  focus to the chosen section heading.
- Clearing or resetting a field action now returns keyboard focus to the input
  it belongs to, including the Home URL field, playlist filter, Library search
  and cookie file path.
- Playlist folder **Sync** buttons now name the playlist they sync, and the
  playlist sync dialog keeps focus inside it while phases change.

### Fixed

- Pasting several links announces the review panel and moves focus to it.
  Failed, loading and finished Home lookups move focus to their error, loading
  or result content, including a diagnostic Download Doctor panel.

## [0.22.7] - 2026-12-25

### Added

- Failed downloads can be copied as a grouped support report with **Copy failed
  report (N)** in the Queue. The report includes total and per-group counts,
  titles, links, diagnoses and one-line errors, plus a reminder to review
  personal data before sharing.

## [0.22.6] - 2026-12-24

### Added

- Failed downloads that need cookies or settings fixed can now be re-queued
  in one click with **Retry needs action (N)**, leaving recoverable and
  unavailable failures untouched.

## [0.22.5] - 2026-12-24

### Added

- Saving Settings while downloads are failing now offers **Review failed (N)**
  in the save toast, which opens the Queue already filtered to failed
  downloads. Queue status filters are kept in the URL, so
  `/queue?status=failed` can be linked or reloaded directly.

### Changed

- Queue row pause, resume, retry and cancel controls now name the download
  they act on in their accessible labels and tooltips.

## [0.22.4] - 2026-12-23

### Fixed

- The Download Doctor Retry button on the Home tab now re-runs the metadata
  lookup instead of doing nothing, and the duplicate Retry button below it is
  gone.
- Failed rows are labelled **Retry** in the row action, menus and bulk action
  when only failed rows are selected. Bulk Retry re-queues selected failed
  rows, while **Resume all** stays limited to paused and cancelled downloads.

## [0.22.3] - 2026-12-23

### Fixed

- Failed downloads whose diagnosis needs a local fix now offer **Retry** in
  the Download Doctor, including cookie, 403, JavaScript runtime and bot-check
  diagnoses, so a row can be retried right after changing settings.
- Download Doctor explanations now use the stored error line as well as the
  raw log, matching the queue failure groups, so a failed row with an empty
  log still shows its diagnosis and actions.

## [0.22.2] - 2026-12-23

### Changed

- Syncing a playlist now shows live progress while it checks the source: an
  indeterminate bar, file count, elapsed time, and a note after 20 seconds that
  large playlists can take a minute.
- Failed downloads are grouped as **Recoverable**, **Needs cookies or settings**,
  and **Unavailable or removed**. **Retry recoverable** re-queues only failures
  that might succeed now, with a disabled explanation when there are none.

### Fixed

- YouTube's explicit session rate limit is treated as a throttle: YouTube
  downloads pause for up to an hour before the one automatic retry, while
  importing cookies or setting a proxy releases the hold immediately.
- Private and age-restricted videos get their own Download Doctor explanations
  and cookie guidance instead of being reported as automation sign-in or
  cookie-format failures. Failure classification now follows the Download
  Doctor.

## [0.22.1] - 2026-12-20

### Fixed

- Syncing a large playlist no longer hangs while planning. Sidecar files reuse
  one directory listing instead of rescanning the folder for every renamed
  track, playlist links and rows are matched through indexes instead of full
  scans, and the file-move journal updates a whole pass at once.
- Legacy playlists now link failed downloads during the one-time source setup,
  so syncing replaces the old failed row instead of leaving a duplicate next to
  the new download.
- Sync review stays responsive on playlists with thousands of shifted indexes:
  each change group shows the first 50 entries with an overflow count, and the
  loading state explains that large playlists can take a minute to check.

## [0.22.0] - 2026-12-20

### Added

- Playlist folders in the Library now offer **Sync** to match a downloaded
  playlist with its live version. A preview lists new videos to download,
  missing files to restore, renames, and removals before anything changes.
- Sync moves renamed files together with their sidecars, sends removed files to
  the system Recycle Bin or Trash, leaves untracked files alone, rebuilds
  managed `.m3u8` lists in playlist order, and queues only new or missing
  items. Playlists downloaded before this version are asked once for their
  source URL so later syncs can find them.
- Queued downloads now offer **Download next** in the row menu and right-click
  menu. The chosen item moves to the front of the waiting list, starts before
  older waiting items as slots open, and the choice survives a restart.

### Changed

- Context and row menus now stay inside the window, support arrow keys,
  Home, End and Escape, and return focus to their trigger when closed.
- Touch targets are at least 44px across the app, muted text has stronger
  contrast, and queue sections use a logical heading outline for screen readers.

## [0.21.1] - 2026-12-17

### Fixed

- The bundled yt-dlp is 2026.12.12, which fixes the PeerTube playlist row in
  the nightly engine canary (`'bool' object has no attribute 'get'`).
- Queueing a large playlist no longer freezes the window: the rows are saved
  in one database transaction on a background thread, and a batch of download
  events is folded into the queue in one pass instead of one full copy per
  event.
- The queue's Overall progress and the taskbar/dock progress both report the
  whole run: finished files count as complete, active and paused files add
  their own progress, and unfinished work restored after a restart still joins
  the run.
- YouTube pacing after a bot check no longer lasts for the rest of the session:
  three successful YouTube downloads in a row restore the configured
  concurrency, and changing cookies or the proxy clears the cool-down, pacing
  and escalation. A later bot check turns pacing back on.

## [0.21.0] - 2026-12-16

### Added

- Per-notification settings: notifications for finished downloads and for
  failed downloads can be turned on or off independently in Settings, and a
  test button checks that the system allows notifications.
- Queue search and status filters, day grouping for finished downloads,
  right-click and row actions, bulk-action toasts that report what changed
  with undo for removals, and overall progress for active downloads in the
  taskbar.
- Library filters (search, type, sort and favorites) now live in the URL, so a
  filtered view survives a reload. Missing files are detected and shown with a
  banner and badge; `Remove missing` confirms before removing them, and
  `Download again` re-queues a card.
- Pasting several links at once offers to queue them all, and an optional
  clipboard watcher fills the URL field when a supported link is copied.
- Large playlists are virtualized, with a title filter and Shift-click range
  selection. Ctrl+F focuses the active search field, and Ctrl+L focuses the
  URL field.
- Right-click context menus on Queue rows and Library cards.

### Changed

- Settings uses a sticky section navigation that mirrors the URL hash, and
  warns before leaving with unsaved changes.
- Copy and style polish: ellipses, curly quotes and en dashes in the
  interface, tabular numbers for changing values, 44px touch targets, and the
  Home tab is labelled Download.

### Fixed

- Shift-click range selection in playlists is no longer undone by the clicked
  checkbox's own toggle.
- Engine rows show `Loading…` until their status resolves instead of a
  transient "Not found" flash.

## [0.20.0] - 2026-12-15

### Added

- The update card retries the step that failed: a download error retries the
  download, an install error retries the install, and only a failed check runs
  a fresh check. The error message names the step that failed.
- Ctrl+V now pastes a link on Home even when the URL field is not focused.

### Changed

- Removed unused frontend and Rust dependencies (`@tanstack/react-query`,
  `cmdk`, `date-fns`, `framer-motion`, `zod`, `tauri-plugin-fs`,
  `thiserror`), dead assets and styles, and the old batch helper scripts. App
  descriptions and the favicon are site-agnostic, and README, INSTALL and
  TESTING match the current scripts and Linux installers.
- Settings is split into focused section components (downloads, cookies,
  playlists, appearance, engine, troubleshooting, updates) with the same
  controls, labels and shortcuts.
- yt-dlp stdout is no longer buffered twice during a download: the queue log
  still receives every line, while the error fallback keeps only the last line.

### Fixed

- Keyboard and screen-reader polish: the theme button announces the current
  theme and action, Home's playlist select-all is a labelled checkbox with a
  mixed state, subtitle-language and audio bitrate fields have proper labels,
  loading and status regions are announced, page language follows the selected
  language, the error boundary uses the active language, and reduced-motion
  preferences disable animations.
- Queue reports failed bulk actions and clear-history dialogs instead of
  leaving them silent, and its ETA label is translated.
- Update banner and error states expose their status and labels consistently.

## [0.19.0] - 2026-12-11

### Added

- ARTE and 9GAG are tested sites for single videos. ARTE playlists are not
  claimed: every entry carries the same page slug and no title, so the queue
  would repeat one name. 9GAG covers animated posts; a static post reports
  that the link has no video.

### Fixed

- YouTube's bot wall is handled as a rate limit instead of a stale extractor
  or a sign-in wall. When yt-dlp reports "Sign in to confirm you're not a bot",
  only YouTube downloads pause: two minutes at first and longer on each repeat
  (up to an hour). The blocked item retries once automatically, later YouTube
  starts run one at a time with a ten-second gap, and other sites in the queue
  keep downloading. Saving cookies or a proxy retries the blocked items at
  once, and the new Download Doctor entry points at both.
- `pnpm probe:site` treated an id-shaped page slug (`x7tgad0`, `sm9`) as a
  readable entry name, so a collection of ids could pass. Only slugs that read
  as words count now, which keeps Dailymotion channel pages out of the support
  table.

## [0.18.0] - 2026-12-10

### Added

- TED playlist pages and media.ccc.de conference pages are tested collections.
  Their entries carry no per-entry titles, so the queue names them from the
  page slug; one entry from each downloaded as a 1080p file.

### Changed

- The bundled yt-dlp is 2026.12.06. Every tested site was re-probed with the
  new build before release, and the nightly canary now matches the latest
  upstream release.
- `pnpm probe:canary` re-runs every canary row through the probe with the
  pinned engines, so the release gate checks entry URLs and readable names
  instead of only "extraction succeeded".
- SoundCloud sets are no longer a claimed collection: the flat listing returns
  API URLs and no titles for most tracks of a set, so the queue would show
  numeric ids. Tracks and profile pages stay supported.

### Fixed

- `pnpm probe:site` judged collection entries by yt-dlp's flat titles alone,
  so collections the app already handles (such as Mixcloud profile pages) were
  reported as failures. The probe now derives a name from the page slug exactly
  like the app does, and a collection fails only when most entries would show a
  bare id.

## [0.17.0] - 2026-12-10

### Added

- Niconico is a tested site for single videos. Series and playlist pages are
  not claimed.

### Changed

- The button module no longer exports its unused `buttonVariants` helper, so
  `pnpm lint` runs with no warnings.

## [0.16.0] - 2026-12-09

### Added

- Loom share pages are a tested site. The probe now uses exactly the app's
  default MP4 selector, so the earlier Loom rejection (which blamed the app
  for a narrower probe selector) is corrected.
- VK is a tested site for single videos. Channel pages fail inside the pinned
  extractor, so collections are not claimed.

### Fixed

- A missing Loom recording reports `No video formats found!`, which the
  Download Doctor now classifies as unavailable instead of an unknown error.

## [0.15.0] - 2026-12-09

### Added

- Rutube is a tested site for single videos and public channel pages.
- Medal.tv is a tested site for single clips. Profile pages are not supported
  by the pinned extractor, so collections are not claimed.

## [0.14.0] - 2026-12-09

### Added

- Jamendo is a tested site for single tracks, saved as audio. Album pages
  enumerate one entry without a title, so albums are not claimed.
- SoundCloud profile pages and YouTube playlist pages are tested as
  collections. The YouTube canary row is subject to the same cloud-IP login
  wall as the single-video row.
- A missing Jamendo track now maps to the unavailable diagnosis instead of a
  raw Python index error.

## [0.13.0] - 2026-12-09

### Added

- Wikimedia Commons is a tested site for file pages with video or audio.
  Category pages are refused by Wikimedia's bot policy, so collections are
  not claimed.
- media.ccc.de is a tested site for single conference talks. Conference
  pages enumerate entries without titles, so playlists are not claimed.
- A page the extractor matched but found no media on now maps to the
  unsupported-link diagnosis instead of an unknown error.

## [0.12.0] - 2026-12-09

### Added

- Rumble is a tested site. Video pages download as a single file; channel
  pages return an empty playlist in the pinned extractor, so collections are
  not claimed.

## [0.11.0] - 2026-12-08

### Added

- TED is a tested site. Talk pages download as a single video; playlist
  pages are not claimed because their entries carry no titles.
- Odysee is a tested site for videos and channel pages. A deleted claim
  returns an unsupported-link diagnosis.
- Release tags now install, mount or inspect every uploaded package on
  Windows, macOS and Linux before anything is published. The installer smoke test runs after
  the builds, and `finalize` only runs when it passes.

## [0.10.1] - 2026-12-08

### Fixed

- The Settings cookie test no longer reports a working browser cookie store as
  failed on Windows. The probe's own local-file error was being read as a
  cookie-store error; it is now ignored, and the probe URL no longer contains
  the word "cookie".

## [0.10.0] - 2026-12-07

### Added

- Streamable is a tested site. Video pages download as a single MP4.
- Kick is a tested site for clips. Clip pages download, and channel clip
  listings queue as playlists; live streams are not queued.
- `pnpm probe:site <url>` checks a candidate with the bundled engines and
  prints the canary row, site-table row and evidence paragraph, so adding a
  site takes one command.

### Fixed

- The Download Doctor explains a deleted Kick clip as unavailable and a
  geo-restricted video as a region block.

## [0.9.0] - 2026-12-07

### Added

- TikTok is a tested site. Video pages return video and audio formats, and
  profile pages queue as playlists.
- PeerTube is a tested site on public instances. Video pages download
  normally, and playlist pages queue with their entries.
- Twitch is a tested site for clips and past broadcasts. Clip pages and
  channel video listings work; live streams are not queued.

### Fixed

- A removed Twitch clip now produces the video-unavailable Download Doctor
  diagnosis, and a post the site refuses by IP address is explained as a
  region block.

## [0.8.0] - 2026-12-07

### Added

- Bandcamp is a tested site. Track pages return audio formats and save as
  audio, and album pages queue as playlists with their track titles.
- Mixcloud is a tested site. Show pages save as audio, and profile pages
  queue as playlists.

### Changed

- A lossy audio choice (MP3, M4A, Opus, Vorbis) now prefers a lossy source
  stream. Sites that publish lossless next to lossy, such as Bandcamp, no
  longer download a much larger FLAC or ALAC file only to re-encode it.

## [0.7.0] - 2026-12-07

### Added

- Dailymotion is a tested site. Video pages return formats and download
  normally, including HLS-only streams, and channel pages enumerate as
  playlists.

### Fixed

- A removed or unknown page ("Not found") now produces the video-unavailable
  Download Doctor diagnosis instead of only the raw engine error.

## [0.6.1] - 2026-12-07

### Added

- Settings has a **Test cookies** button. It checks the chosen browser or
  cookie file immediately, before a download depends on it, and names the
  browser in the result.

### Changed

- A locked browser cookie database now says to quit that browser completely,
  including its tray icon and background processes, or to export a
  `cookies.txt` file instead. The Download Doctor points at the same test.

## [0.6.0] - 2026-12-06

### Added

- Links from SoundCloud and archive.org are now first-class: audio-only sources
  hide the video controls and are queued as audio, and playlist entries use the
  page URL instead of an expiring media URL.
- A supported-sites page (`docs/SITES.md`) defines what "supported" means,
  lists the stable test URLs, and keeps the public claim to the sites we
  actually test.
- The nightly engine canary now checks SoundCloud tracks, SoundCloud sets and
  an archive.org item alongside YouTube.
- Video downloads now offer MP4, MKV, WebM, MOV and AVI containers, a codec
  preference (H.264, H.265, VP9 or AV1), and a 24/30/60 fps cap.
- Audio downloads add original-stream passthrough, Vorbis and ALAC, sample-rate
  and mono/stereo controls, and clearer lossless handling.
- Subtitles can be written as SRT, VTT, ASS or LRC and embedded in MP4/MKV/MOV.
- Metadata, chapter and cover-art embedding are separate toggles, and
  SponsorBlock can remove individual categories.

### Changed

- Metadata lookup no longer guesses whether a link is a playlist from
  YouTube-only URL patterns. Known collections are still fetched flat, and
  unknown sites let yt-dlp decide from the metadata.
- The app no longer invents a YouTube watch URL when another site omits
  `webpage_url`, and paste hints no longer assume every link is YouTube.

## [0.5.0] - 2026-12-04

### Added

- A download that fails because yt-dlp can no longer read the site now updates
  yt-dlp once and retries automatically. The retry only happens when the update
  actually changed the binary, so a private or removed video does not loop.
- A nightly canary workflow checks the pinned yt-dlp against a stable YouTube
  video and opens an issue when extraction breaks. A YouTube login wall on the
  cloud runner is reported as inconclusive instead of failing the canary.
- Privacy and third-party notices now document what stays local, which servers
  the app contacts, and the licenses of the bundled and on-demand engines.

### Changed

- Release notes now point at the bundled yt-dlp and the one-click ffmpeg setup
  instead of asking users to install both by hand.

## [0.4.0] - 2026-12-04

### Added

- yt-dlp now ships with the app, so a new install can download without a
  manual engine setup. The per-user copy still updates itself in place.
- Settings > Engine now has a one-click **Install ffmpeg** action. It downloads
  pinned ffmpeg and ffprobe builds, verifies their SHA-256, and uses them for the
  next download without a restart. Manual `PATH` installs still work.
- Settings now has a **Copy diagnostics** action. It builds a local, redacted
  report with the app version, platform, engine versions, selected settings,
  library counts and the five most recent failures, then copies it for a bug
  report. Home-directory paths are shortened and proxy credentials are never
  included.

### Changed

- Installers are larger because they include yt-dlp. ffmpeg stays an on-demand
  download so the installer does not grow by another 165 MB.
- CI and the release workflow now run the Playwright suite, `cargo test`,
  `cargo fmt --check` and clippy with `-D warnings`. A release tag cannot build
  until those checks pass on the tagged commit.
- Release notes now come from this changelog: the release page and the in-app
  update card share one section per tag, and a tag without a section fails the
  release before metadata is uploaded.

## [0.3.2] - 2026-12-03

Security release; no application behavior changed.

### Security

- Updated `libsqlite3-sys` to 0.40.0 for CVE-2026-119375.
- Updated `url` to 2.5.9 for RUSTSEC-2026-0592 (stack overflow on nested `blob:` URLs).
- Updated `cookie` to 0.18.3 for RUSTSEC-2026-0594 (private cookie nonce reuse after fork).

### Changed

- CI now fails on high or critical npm advisories and on Rust vulnerabilities.
  Unmaintained and unsound notices remain non-fatal and are documented in
  [SECURITY.md](SECURITY.md).

## [0.3.1] - 2026-12-02

### Fixed

- Engine discovery now finds yt-dlp, ffmpeg and ffprobe installed by winget,
  Scoop, Chocolatey, Homebrew, Snap and Flatpak, including GUI launches that do
  not inherit the shell PATH.

## [0.3.0] - 2026-12-02

### Added

- Signed in-app updates with checksum verification and GitHub build provenance.
- `SHA256SUMS.txt` generated from the uploaded assets, plus `pnpm verify:release`.
- Native Intel macOS builds on an Intel runner.

## Earlier releases

See the [releases page](https://github.com/noahstorm-work/media-downloader/releases)
for 0.2.x and earlier.
