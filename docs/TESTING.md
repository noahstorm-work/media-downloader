# Testing

Three layers, from cheapest to most realistic. Run the fast layers on every
change; run the real-engine layers before a release or after touching the
download pipeline, resume handling or the organizer.

## Fast checks

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
pnpm test:scripts
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

CI (`.github/workflows/checks.yml`) runs this list plus the npm and Rust
advisory audits on every push and pull request. A release tag runs the same
workflow against the tagged commit before it builds anything.

`pnpm test:e2e` drives the real UI in a browser against a mocked Tauri bridge,
so it never touches the network or the user's library. The Rust unit tests
cover the database, organizer, update-signature verification helpers and the
engine's argument building. The settings E2E spec also proves the diagnostics
report is generated, previewed and copied, while the Rust tests cover its
redaction and the database queries that feed it. The engine installer tests
cover the per-platform checksum manifest, reject unknown platforms, and check
the bundled yt-dlp copy is only written once.

On Windows, use `pnpm test:rust` instead of the raw `cargo test`
command. The lib unit-test harness is not given the app manifest that
`tauri-build` embeds in the binaries, so the dialog plugin's `comctl32`
imports cannot resolve and the harness exits before running a test. The
runner passes the manifest only to the lib test build; binaries and
integration tests keep the resource library `tauri-build` generates.

On Windows, run the raw `cargo` commands (`fmt`, `clippy`, `test`) from a
shell where the MSVC linker is on `PATH` (for example a Visual Studio
Developer PowerShell).

## Real download smoke tests

`src-tauri/tests/engine_smoke.rs` is `#[ignore]`d so CI stays offline and fast.
It uses the real yt-dlp and ffmpeg binaries and the real network:

```bash
cargo test --manifest-path src-tauri/Cargo.toml --test engine_smoke -- --ignored --nocapture --test-threads=1
```

The three tests prove:

| Test                                                             | What it proves                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `downloads_audio_with_progress_events`                           | yt-dlp runs, progress events are parsed, the audio file is converted and non-trivial |
| `fetch_metadata_sees_a_single_video_without_expanding_playlists` | metadata lookup returns a single video instead of expanding a playlist               |
| `preserves_playlist_order_in_names_tags_and_m3u8`                | zero-padded names, the `track` tag read back with ffprobe, and M3U8 ordering         |

Requirements: `yt-dlp` and `ffmpeg` in the per-user engine folder
(`%APPDATA%\media-downloader\bin` on Windows) or on `PATH`, plus a JavaScript
runtime (`deno` next to the test binary, or `node` on `PATH`) so yt-dlp can
solve YouTube's signature challenge. The suite took about 96 seconds on
Windows with yt-dlp 2026.11.23 and ffmpeg 6.1.1.

## Supported-site checks

[Supported sites](SITES.md) are checked with metadata lookups and a real
download. The nightly canary runs the metadata half against the pinned yt-dlp;
before a release, also queue and finish one item from each site through the
app.

The test URLs and expected shapes live in [SITES.md](SITES.md) and in the
`sites` matrix of `.github/workflows/canary.yml`, which the nightly job and
`pnpm probe:canary` both read. This page used to duplicate the list; it went
stale while the real one was updated, so it now points at them instead.

Use the bundled binary so the check matches what users run:

```bash
# Windows
YTDLP="$APPDATA/media-downloader/bin/yt-dlp.exe"
# macOS/Linux: use the path shown in Settings > Engine.
# YTDLP="/path/to/yt-dlp"

"$YTDLP" --flat-playlist --simulate --no-warnings --dump-single-json "<url>" \
  | jq '{type: ._type, title, entries: (.entries | length?), formats: (.formats | length?)}'
```

A video must return `_type: "video"` with at least one format. A collection
must return `_type: "playlist"` with at least one entry. SoundCloud metadata
can take 30–60 seconds on a cold network; that is the extractor, not a hang.
Entries must carry a page URL, not a signed media URL that expires.

The canary records a site's sign-in wall, rate limit, network timeout or IP
address block as inconclusive instead of opening an issue. The Rumble row
also treats an HTTP 403 as inconclusive because the site blocks the
datacenter IP; other rows still fail on a 403. Only a successful
request with missing metadata is a broken extractor.

`pnpm probe:site <url> --expect video --download` runs the same checks with
the bundled engines: metadata shape, collection entry URLs and titles, a real
download through the app's selectors verified with `ffprobe`, and the Download
Doctor text for an optional `--error-url`. It prints the canary row, the
site-table row and an evidence paragraph, so accepting a candidate is one
command. Exit code 1 means the URL does not meet the bar; exit code 3 means
the site blocked this IP and the probe should be retried elsewhere.

Result recorded for 0.12.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
Rumble `https://rumble.com/v6vkenl-funny-video-funny-videos-new-funny-video-tiktok-funny-video-bangla-funny-vi.html`
returned `_type: "video"` with 10 formats. The app's MP4 selector produced a
156,892,559-byte H.264/AAC file at 608x1080 with a duration of 315.31 s. A
removed video returns `HTTP Error 404`, which the Download Doctor classifies
as unavailable. The uploader's channel page
`https://rumble.com/c/c-6709861` returned a playlist with zero entries, so
collections are not claimed.

The Rumble canary row reports an `HTTP Error 403` from the GitHub runner as
inconclusive. Rumble serves the same URL to a residential connection; the
403 is the site refusing the datacenter IP, not a missing extractor. The
canary treats that refusal the same way it treats YouTube's cloud-IP login
wall.

Kick VOD pages were rejected in the same round. The pinned extractor
returned `NOT_FOUND` for the VODs it listed, and the one replay it did resolve
was an eight-hour stream, so a VOD cannot be checked with a single download.
Clips and clip listings remain the claimed Kick shapes.

Result recorded for 0.11.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
TED `https://www.ted.com/talks/sir_ken_robinson_do_schools_kill_creativity`
returned `_type: "video"` with 10 formats. The app's MP4 selector produced a
160,979,066-byte H.264/AAC file at 640x480 with a duration of 1148.32 s. A
removed talk URL returns `HTTP Error 404`, which the Download Doctor
classifies as unavailable. TED playlist pages return entries with page URLs
but no titles, so playlists are not claimed.

Odysee `https://odysee.com/FutureofOdyseeVideo:05dbe782f1d8588251b80365610eda80920d8278`
returned `_type: "video"` with one format, and the app's MP4 selector produced
a 171,208,053-byte H.264/AAC file at 1920x1080 with a duration of 344.04 s.
`https://odysee.com/@Odysee:8` returned a 30-entry playlist whose entries
carry titles and page URLs. A deleted claim returns `Unsupported URL`, which
the Download Doctor classifies as unsupported.

Result recorded for 0.10.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
Streamable `https://streamable.com/moo` returned `_type: "video"` with one
format, and the app's MP4 selector produced a 3,044,857-byte H.264/AAC file
at 852x480 with a duration of 12.01 s. A missing video (`/zzzzzz`) returns
`HTTP Error 404`, which the Download Doctor classifies as unavailable.

Kick `https://kick.com/xqc/clips/clip_01KTK714N6SJSGC99HM6G0097V` returned
`_type: "video"` with one HLS format, and the app's MP4 selector produced a
184,126,218-byte H.264/AAC file with a duration of 180.00 s. The channel clip
page `https://kick.com/xqc/clips` returned a 276-entry playlist whose entries
carry titles and page URLs. A deleted clip returns `Clip not found`, which the
Download Doctor now classifies as unavailable. Live streams are not queued.

Candidates rejected in the same round: Bilibili video pages answer
`This video may be deleted or geo-restricted` from this connection (now
classified as a region block), Vimeo requires a logged-in web client, and
Giphy, Newgrounds and Imgur returned 404 or 403 before metadata. None is
listed as supported.

Result recorded for 0.9.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
TikTok `https://www.tiktok.com/@tiktok/video/7714103616696667423` returned
`_type: "video"` with ten formats: an audio-only MP3, a progressive MP4 and
H.264/HEVC renditions up to 1080p. The app's MP4 selector produced a
7,911,773-byte HEVC/AAC file at 1080x1920 with a duration of 39.55 s. The
`https://www.tiktok.com/@tiktok` profile returned a 1,487-entry playlist whose
entries carry titles and page URLs.

Result recorded for 0.8.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg
6.1.1): `https://disasterpeace.bandcamp.com/track/adventure` returned
`_type: "video"` with nine audio-only formats (MP3, AAC, Ogg Vorbis, WAV, AIFF,
FLAC and ALAC) and no video stream, so the app queues it as audio. The audio
path fetched a 4.29 MB lossy source instead of the 21 MB ALAC stream
`bestaudio` would have picked, and produced a 2,940,710-byte MP3 with a
duration of 198.58 s. The album page
`https://disasterpeace.bandcamp.com/album/fez-ost` returned a 26-entry playlist
whose entries carry track titles and page URLs, and a queued entry downloaded
as audio. Unknown album and track URLs return
`Unable to download webpage: HTTP Error 404: Not Found`, which the Download
Doctor classifies as unavailable.

Mixcloud on the same setup: `https://www.mixcloud.com/residentadvisor/ra927-sugar-free/`
returned `_type: "video"` with five audio-only formats (progressive m4a plus
HLS and DASH renditions at 64-210 kbps) and no video stream.
`https://www.mixcloud.com/dholbach/in-the-morning/` downloaded through the
audio path to a 30,925,308-byte MP3 with a duration of 3146.48 s. The
`https://www.mixcloud.com/mixcloud/` profile returned a 48-entry playlist,
and a 1,031-entry Resident Advisor profile also enumerated, with entries
carrying page URLs and no titles, so the queue falls back to the URL slug.
A removed show returns `Track not found`, which the Download Doctor now
classifies as unavailable.

Result recorded for 0.7.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg
6.1.1): `https://www.dailymotion.com/video/x7tgad0` returned `_type: "video"`
with three HLS formats (288p, 480p, 720p). The app's MP4 selector downloaded a
22,163,426-byte H.264/AAC file at 720p; ffprobe read a duration of 86.97 s.
Audio extraction produced a 1,340,757-byte MP3. The `dailymotion/videos`
channel page returned a playlist whose entries carry page URLs; flat
extraction omits per-video titles, so the app falls back to the video ID as
the title. A removed video (`x2hwqn9`) returns `Not found.`, which the
Download Doctor now classifies as unavailable.

## Crash-and-resume rehearsal

The smoke tests prove a download works. This rehearsal proves the part that
only a process death can exercise: after a hard kill, the app re-queues the
item and yt-dlp continues from the existing `.part` file instead of starting
over.

The driver is `scripts/dev/resume-check.mjs`. It launches the packaged app
with WebView2 remote debugging, queues a URL through the real UI, waits for a
scenario-defined number of bytes, kills the whole process tree, relaunches,
and fails unless the finished row's log contains
`Resuming download at byte N`.

### Prepare an isolated run

1. Close Media Downloader. Back up the database if you are using your real
   profile (the file and its `-wal`/`-shm` companions).
2. In Settings, point **Download folder** at a scratch directory.
3. Set **Bandwidth** to something slow enough to interrupt, for example `200K`.
4. Run the driver with the same scratch directory:

```powershell
$env:MD_APP_EXE = "C:\Users\me\AppData\Local\Media Downloader\media_downloader.exe"
$env:MD_DB = "$env:APPDATA\io.github.noahstorm-work.media-downloader\media-downloader.db"
$env:MD_DOWNLOAD_DIR = "C:\scratch\media-downloader-resume"
$env:MD_KILL_BYTES = "800000"
# Optional: force a two-stream video download instead of the remembered format.
$env:MD_VIDEO = "1"
$env:MD_QUALITY = "144"
node scripts/dev/resume-check.mjs "https://www.youtube.com/watch?v=aqz-KE-bpKQ"
```

Without `MD_VIDEO`, the rehearsal uses whatever video/audio choice the app
last remembered. `MD_VIDEO=1` sets that choice to video and `MD_QUALITY`
picks the height (default `144`, which keeps the run short); it changes the
remembered choice, so restore it afterwards if the machine is a real profile.

The script refuses to run when the configured download folder is not the one
passed in, when the queue already has queued or running work, or when no
bandwidth limit is set. It force-kills the process tree, so do not run it
while a real download is in progress. On success it prints the row id, the
partial size on disk, the resume line and the final size:

```
3/6 waiting for real progress before killing the process tree
    row 5cccef5d-...: 1076782 bytes, 1 partial file(s), 1282171 bytes on disk
4/6 force-killing the whole tree
5/6 relaunching and letting it resume
6/6 checking the evidence
    final status: completed
    final progress: 100
    final size: 30765219/30765219
    resume evidence: [download] Resuming download at byte 1282171

RESUME REHEARSAL PASSED
```

Afterwards, play or probe the output to confirm it is a complete file, then
restore the database backup and the original download folder.

### Result recorded for 0.3.1 (Windows)

Audio-only run:

- Killed with 1,076,782 bytes reported and a 1,282,171-byte `.part` on disk.
- Restarted; yt-dlp reported `Resuming download at byte 1282171`.
- Finished at 30,765,219 bytes with status `completed`.
- ffprobe read the MP3 as 634.6 seconds of audio with embedded cover art.

144p video run (`MD_VIDEO=1`, two streams):

- Killed with 1,503,406 bytes reported and a 2,065,140-byte `.part` on disk.
- Restarted; yt-dlp reported `Resuming download at byte 2065140`, finished the
  video fragment and then downloaded the audio fragment.
- Merger produced a 36,405,913-byte MP4; ffprobe read 634.6 seconds of H.264
  (256x144) and AAC with embedded cover art.

### macOS and Linux

The automated driver is Windows-specific: it uses `tasklist`/`taskkill` and
WebView2's DevTools protocol. Do the same rehearsal by hand:

1. Throttle the download in Settings and point it at a scratch folder.
2. Start the download, wait for a `.part` file to grow, then force-quit the
   app (Activity Monitor on macOS, `kill -9` on Linux). Do not pause or
   cancel from the UI; the point is to simulate a crash.
3. Relaunch. The item should return to the queue and finish.
4. Confirm the resume in the finished row's `raw_log`
   (`Resuming download at byte ...`), using the app's database:
   - macOS: `~/Library/Application Support/io.github.noahstorm-work.media-downloader/media-downloader.db`
   - Linux: `~/.local/share/io.github.noahstorm-work.media-downloader/media-downloader.db`

## Published-update checks

The ignored test in `src-tauri/tests/update_signature.rs` downloads the
published package for the current version, verifies it with the updater key
compiled into the app, then flips one byte and expects the signature check to
fail. Run it after publishing, as described in [RELEASING.md](RELEASING.md).

Result recorded for 0.3.2 (Windows): the 34,464,818-byte NSIS package verified,
and one flipped byte was rejected with `The signature verification failed`.

The release-time update rehearsal is described in [RELEASING.md](RELEASING.md).

Result recorded for 0.3.2 (Windows): installed 0.3.1, then used
**Settings -> Updates** to download and install 0.3.2. The app restarted on its
own, reported 0.3.2 with "You're on the latest version", and kept the library
(2,513 completed files, 3,756 database rows) and settings unchanged.

Result recorded for 0.4.0 (Windows): the draft NSIS package matched its
published SHA-256, installed over 0.3.2, and reported file version 0.4.0. The
library kept its 3,756 rows and settings, and the first launch copied the
bundled yt-dlp 2026.11.23 into `%APPDATA%\media-downloader\bin`. The ignored
published-package test verified the 57,917,571-byte package and rejected a
flipped byte. After publishing, `pnpm verify:release --tag v0.4.0` reported 11
platform entries signed by `1bf616b33a99454a` and 7 matching checksums; release
run [47354316256](https://github.com/noahstorm-work/media-downloader/actions/runs/47354316256)
completed successfully.

Result recorded for 0.5.0 (Windows): release run
[47389173044](https://github.com/noahstorm-work/media-downloader/actions/runs/47389173044)
passed the reusable checks and all three builds. After publishing,
`pnpm verify:release --tag v0.5.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The ignored published-package test
verified the 57,909,848-byte Windows package and rejected a flipped byte. The
installer and updater path is unchanged from 0.4.0, so this release re-ran the
package and manifest checks rather than another install rehearsal.

Result recorded for 0.6.0 (Windows): push CI run
[47637204530](https://github.com/noahstorm-work/media-downloader/actions/runs/47637204530)
passed the checks and all three platform bundles. Release run
[47638558265](https://github.com/noahstorm-work/media-downloader/actions/runs/47638558265)
re-ran the checks on the tag and built Windows, macOS (Apple Silicon and Intel)
and Linux before creating the draft. After publishing,
`pnpm verify:release --tag v0.6.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The ignored published-package
test verified the 57,915,670-byte Windows package and rejected a flipped byte.

Result recorded for 0.6.1 (Windows): push CI run
[47809195980](https://github.com/noahstorm-work/media-downloader/actions/runs/47809195980)
passed the checks and all three platform bundles. Release run
[47840321629](https://github.com/noahstorm-work/media-downloader/actions/runs/47840321629)
re-ran the checks on the v0.6.1 tag and built Windows, macOS (Apple Silicon and
Intel) and Linux before creating the draft. After publishing,
`pnpm verify:release --tag v0.6.1` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The installer and updater path is
unchanged from 0.6.0, so this release re-ran the package and manifest checks
rather than another install rehearsal.

Result recorded for 0.7.0 (Windows): release run
[47857139362](https://github.com/noahstorm-work/media-downloader/actions/runs/47857139362)
re-ran the checks on the v0.7.0 tag and built Windows, macOS (Apple Silicon and
Intel) and Linux before creating the draft. After publishing,
`pnpm verify:release --tag v0.7.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The installer and updater path is
unchanged from 0.6.1, so this release re-ran the package and manifest checks
rather than another install rehearsal.

Result recorded for 0.8.0 (Windows): release run
[47878240609](https://github.com/noahstorm-work/media-downloader/actions/runs/47878240609)
re-ran the checks on the v0.8.0 tag and built Windows, macOS (Apple Silicon and
Intel) and Linux before creating the draft. The draft held all 18 expected
assets: four installers, four updater signatures, both macOS archives, the two
macOS disk images, `latest.json` and `SHA256SUMS.txt`. After publishing,
`pnpm verify:release --tag v0.8.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The installer and updater path is
unchanged from 0.7.0, so this release re-ran the package and manifest checks
rather than another install rehearsal.

Result recorded for 0.9.0 (Windows): release run
[47887650060](https://github.com/noahstorm-work/media-downloader/actions/runs/47887650060)
re-ran the checks on the v0.9.0 tag and built Windows, macOS (Apple Silicon
and Intel) and Linux. The first attempt lost the `macos-latest` job before it
acquired a runner (no steps ran); the failed job was re-run and both it and
`finalize` completed. The draft held all 18 expected assets. After publishing,
`pnpm verify:release --tag v0.9.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The installer and updater path is
unchanged from 0.8.0, so this release re-ran the package and manifest checks
rather than another install rehearsal.

Result recorded for 0.10.0 (Windows): release run
[47903286487](https://github.com/noahstorm-work/media-downloader/actions/runs/47903286487)
re-ran the checks on the v0.10.0 tag and built Windows, macOS (Apple Silicon
and Intel) and Linux. The tag push did not start the workflow, so it was
dispatched against the tag. The Intel macOS job uploaded its assets and then
failed with a transient `Not Found - update-a-release-asset`; the failed job
was re-run and both it and `finalize` completed. The draft held all 18
expected assets. After publishing, `pnpm verify:release --tag v0.10.0`
reported 11 platform entries signed by `1bf616b33a99454a` and 7 matching
checksums. The installer and updater path is unchanged from 0.9.0, so this
release re-ran the package and manifest checks rather than another install
rehearsal.

Result recorded for 0.10.1 (Windows): release run
[48054516551](https://github.com/noahstorm-work/media-downloader/actions/runs/48054516551)
re-ran the checks on the v0.10.1 tag and built Windows, macOS (Apple Silicon
and Intel) and Linux before creating the draft. The draft held all 18 expected
assets. After publishing, `pnpm verify:release --tag v0.10.1` reported 11
platform entries signed by `1bf616b33a99454a` and 7 matching checksums. Only
the cookie probe changed, so this release re-ran the package and manifest
checks rather than another install rehearsal.

Result recorded for 0.15.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
Rutube `https://rutube.ru/video/44aa4994303068b6acb0f8be6cdee8f8` returned
`_type: "video"` with 12 formats, and the app's video path produced a
120,915,289-byte H.264/AAC file at 640x360 with a duration of 1842.48 s. The
public channel page `https://rutube.ru/u/rutube/videos/` returned a 173-entry
playlist with titles and page URLs. A missing video ID returns `HTTP Error
404`, which the Download Doctor classifies as unavailable. Medal.tv
`https://medal.tv/clips/57707064/d1337Q2bcAOC` returned `_type: "video"` with
one format and downloaded as a 65,787,253-byte H.264/AAC file at 1280x720 with
a duration of 32.85 s. A missing clip returns `HTTP Error 404`, classified as
unavailable. Medal.tv profile pages are unsupported by the pinned extractor,
so collections are not claimed.

Candidates rejected in the same round: OK.ru downloads but a missing video
returns `Unable to extract player`, which has no readable diagnosis. Audiomack
fails inside the pinned extractor with a JSON parse error, and Spreaker
episodes return a direct audio URL with no format list.

Result recorded for 0.14.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
YouTube playlist
`https://www.youtube.com/playlist?list=PL2aBZuCeDwlS_2sGfYSvcoJZLRG069i-H`
returned `_type: "playlist"` with 196 entries carrying titles and page URLs.
The row is subject to the same cloud-IP login wall as the single-video row.
SoundCloud profile `https://soundcloud.com/forss` returned a 30-entry
playlist with titles. Jamendo `https://www.jamendo.com/track/1297671`
returned `_type: "video"` with four formats, and the app's audio path produced
a 3,466,828-byte MP3 with a duration of 190.04 s. A missing numeric track
returns `list index out of range`, which the Download Doctor now classifies
as unavailable. Jamendo album pages enumerate one entry without a title, so
albums are not claimed. Dailymotion playlists and channel pages also enumerate
entries without titles, so those collections remain unclaimed.

Result recorded for 0.13.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
Wikimedia Commons `https://commons.wikimedia.org/wiki/File:Curiosity's_Seven_Minutes_of_Terror.ogv`
returned `_type: "video"` with four formats. The app's video path produced a
91,539,035-byte theora/vorbis file at 1280x720 with a duration of 306.47 s. A
file page with no media returns `Unable to extract video info`, which the
Download Doctor classifies as an unsupported link. The category page
`https://commons.wikimedia.org/wiki/Category:Videos_of_NASA` was refused with
`HTTP Error 429` by Wikimedia's bot policy, so categories are not claimed.

media.ccc.de
`https://media.ccc.de/v/jh26congress-jugend-hackt-congress-closing-ceremony`
returned `_type: "video"` with seven formats and downloaded as a
591,606,445-byte H.264/AAC file at 1920x1080 with a duration of 3267.72 s. A
removed talk returns `HTTP Error 404`, which the Download Doctor classifies as
unavailable. The conference page `https://media.ccc.de/c/jh26congress`
enumerated 13 entries with page URLs, but none carried a title, so playlists
are not claimed.

Candidates rejected in the same round: Loom share pages were rejected here
because the probe's then-narrower selector (`bv*[ext=mp4]+ba[ext=m4a]`) could
not merge their HLS video-only and audio-only streams. That was a probe bug,
not an app limitation: the app's own MP4 selector merges them. See the 0.16.0
entry below. Acast episode pages return a direct audio URL with no format list, which the
probe cannot check. Buzzsprout episodes expose a single MP3 with embedded
cover art, which the app treats as video rather than audio. Dailymotion
channel pages and Bandcamp artist pages enumerate entries whose titles fall
back to the slug, so those collections are not claimed. archive.org
collection pages fail inside the pinned extractor with `opening play-av tag
not found`.

Result recorded for 0.16.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
Loom `https://loom.com/share/f5c75bc9f08d46edbaf944e45ff27a1c` returned
`_type: "video"` with four HLS formats, and the app's video path produced a
110,151,933-byte H.264/AAC file at 1152x720 with a duration of 298.87 s. A
missing share ID returns `No video formats found!`, which the Download Doctor
now classifies as unavailable. The probe's video selector is now asserted
identical to the app's default MP4 selector in `ytdlp.rs`, which is what
exposed the earlier false rejection. VK
`https://vk.com/video-229231756_456239094` returned `_type: "video"` with 34
formats and downloaded as a 163,328,761-byte H.264/AAC file at 1920x1080 with a
duration of 174.10 s. A deleted video returns `This video has been deleted and
is no longer available`, classified as unavailable. VK channel pages fail
inside the pinned extractor with `Unable to extract cursor data`, so
collections are not claimed.

Candidates rejected in the same round: Coub metadata returns four formats but
the download does not produce a playable file. BitChute was not pursued
because its public catalogue is not a suitable canary.

Support-table update recorded for 2026-12-10 (Windows, bundled yt-dlp
2026.12.06 and ffmpeg 6.1.1): ARTE and 9GAG joined the tested sites with one
video each, and the probe stopped counting id-shaped page slugs as readable
names. `pnpm probe:canary` passed all 33 rows locally, and canary dispatch
[48636611828](https://github.com/noahstorm-work/media-downloader/actions/runs/48636611828)
passed every row on GitHub's runners, including the two new ones.

ARTE `https://www.arte.tv/en/videos/127616-000-A/arte-reportage/` returned
`_type: "video"` with 17 formats (7 video, 10 audio) and the title "South
Africa: Violins Against Poverty". ARTE's own config reports
`geoblocking.code: "ALL"` with rights through 2028-11-06, and a 20-second
section downloaded as a 2,033,975-byte 640x360 H.264 file. 9GAG
`https://9gag.com/gag/ae5Ag7B` returned `_type: "video"` with one format and
the title "Capybara Agility Training"; it downloaded as a 2,067,118-byte
460x288 H.264 file with a duration of 44.65 s. Missing links on both sites
return `HTTP Error 404`, which the Download Doctor classifies as unavailable.

ARTE programme playlists are not claimed: `.../RC-014123/arte-reportage/`
enumerates 100 entries, but every entry carries the same `arte-reportage` slug
and no title, so the queue would repeat one name. Dailymotion channels are not
claimed for the same reason: their 1,000 entries carried id slugs such as
`x7tgad0`, which the probe now counts as unnamed. Vimeo is not claimed: the
pinned extractor requires a login even for public videos, so it belongs to the
cookie tier. One sweep hit a dropped connection on the Rutube channel row;
`pnpm probe:canary` now retries a transport error once before failing, and the
rerun passed 33/33.

Engine bump recorded for 2026-12-16 (Windows, bundled yt-dlp 2026.12.12):
the nightly canary's PeerTube playlist row
(`https://framatube.org/w/p/2d3e1c78-91ea-445c-a70c-a4cf9ff2b578`) failed with
the 2026.12.06 pin and `'bool' object has no attribute 'get'` (issue #8). The
pin moved to 2026.12.12, and both PeerTube rows passed locally through
`pnpm probe:canary --only peertube-video` and `--only peertube-playlist`
(16 s and 19 s). No other canary row changed.

Result recorded for 0.23.1 (Windows): release run
[53147884060](https://github.com/noahstorm-work/media-downloader/actions/runs/53147884060)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.23.1` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums, and the published manifest lists
version 0.23.1 with the changelog notes. The ignored published-package test
downloaded the 58,000,206-byte Windows package, verified its signature, and
rejected a flipped byte with `The signature verification failed`. Locally,
Prettier, ESLint, TypeScript, 114 Vitest tests, 55 script tests, 113 Playwright
tests, the production build, `cargo fmt --check`, clippy and the full
`pnpm test:rust` suite (105 library tests plus integration and binary targets,
with the network-dependent tests ignored) were clean on the tagged code. The
pinned-engine canary probe passed 31 of 33 rows; the two PeerTube failures were
a transient HTTP 502 and `'bool' object has no attribute 'get'`, and both
passed immediately on `pnpm probe:canary --only peertube-video` and
`--only peertube-playlist` (20 s each). Master CI run
[53147878530](https://github.com/noahstorm-work/media-downloader/actions/runs/53147878530)
passed on the release commit.
Result recorded for 0.23.0 (Windows): release run
[52097872170](https://github.com/noahstorm-work/media-downloader/actions/runs/52097872170)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.23.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums, and the published manifest lists
version 0.23.0 with the changelog notes. The ignored published-package test
downloaded the 58,009,897-byte Windows package, verified its signature, and
rejected a flipped byte with `The signature verification failed`. Locally,
Prettier, ESLint, TypeScript, 114 Vitest tests, 55 script tests, 113 Playwright
tests, the production build, `cargo fmt --check`, clippy and 105 Rust unit
tests (1 ignored) were clean on the tagged code. Master CI run
[52097865885](https://github.com/noahstorm-work/media-downloader/actions/runs/52097865885)
passed on the release commit.

Result recorded for 0.22.10 (Windows): release run
[51949755640](https://github.com/noahstorm-work/media-downloader/actions/runs/51949755640)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.10` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums, and the published manifest lists
version 0.22.10 with the changelog notes. The ignored published-package test
downloaded the 57,990,144-byte Windows package, verified its signature, and
rejected a flipped byte with `The signature verification failed`. Locally,
Prettier, ESLint, TypeScript, 101 Vitest tests, 55 script tests, 101 Playwright
tests, the production build, `cargo fmt --check`, clippy and 101 Rust unit
tests (1 ignored) were clean on the tagged code. Master CI run
[51949750322](https://github.com/noahstorm-work/media-downloader/actions/runs/51949750322)
passed on the release commit.

Result recorded for 0.22.9 (Windows): release run
[51820250198](https://github.com/noahstorm-work/media-downloader/actions/runs/51820250198)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.9` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.9 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 57,995,276-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Locally, Prettier, ESLint, TypeScript,
100 Vitest tests, 55 script tests, 91 Playwright tests and the production build
were clean on the tagged code. Master CI run
[51820236038](https://github.com/noahstorm-work/media-downloader/actions/runs/51820236038)
passed. The first tag push failed its e2e check on a duplicate-toast selector
in the new browser test and built nothing; the test was fixed in `09269ab` and
the tag moved to that commit.

Result recorded for 0.22.8 (Windows): release run
[51811018312](https://github.com/noahstorm-work/media-downloader/actions/runs/51811018312)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.8` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.8 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 57,990,505-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Locally, Prettier, ESLint, TypeScript,
100 Vitest tests, 55 script tests, 89 Playwright tests and the production build
were clean on the tagged code. Master CI run
[51811012155](https://github.com/noahstorm-work/media-downloader/actions/runs/51811012155)
on the release commit passed.

Result recorded for 0.22.7 (Windows): release run
[51783204932](https://github.com/noahstorm-work/media-downloader/actions/runs/51783204932)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.7` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.7 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 57,992,269-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Locally, Prettier, ESLint, TypeScript,
100 Vitest tests, 55 script tests, 78 Playwright tests and the production build
were clean on the tagged code. Master CI runs
[51783139295](https://github.com/noahstorm-work/media-downloader/actions/runs/51783139295)
on the feature commit and
[51783198863](https://github.com/noahstorm-work/media-downloader/actions/runs/51783198863)
on the release commit passed.

Result recorded for 0.22.6 (Windows): release run
[51591845833](https://github.com/noahstorm-work/media-downloader/actions/runs/51591845833)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.6` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.6 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 58,000,298-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Locally, Prettier, ESLint, TypeScript,
97 Vitest tests, 55 script tests, 25 queue Playwright tests and the production
build were clean on the tagged code. Master CI runs
[51591809267](https://github.com/noahstorm-work/media-downloader/actions/runs/51591809267)
on the feature commit and
[51591844686](https://github.com/noahstorm-work/media-downloader/actions/runs/51591844686)
on the release commit passed.

Result recorded for 0.22.5 (Windows): release run
[51578671946](https://github.com/noahstorm-work/media-downloader/actions/runs/51578671946)
passed `checks` on the tag. The first attempt's Apple Silicon job failed in
**Download the bundled engines** with `fetch failed` while downloading Deno
v2.9.8; rerunning the failed jobs built Windows, macOS (Apple Silicon and
Intel) and Linux, passed the Windows MSI and NSIS and Linux installer smoke
jobs, checked the macOS installers inside both macOS build jobs, finalized the
draft, and uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.5` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.5 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 58,016,030-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Locally, Prettier, ESLint, TypeScript,
97 Vitest tests, 55 script tests, 43 settings and queue Playwright tests and
the production build were clean on the tagged code. Master CI runs
[51578671751](https://github.com/noahstorm-work/media-downloader/actions/runs/51578671751)
on the release commit and
[51578514910](https://github.com/noahstorm-work/media-downloader/actions/runs/51578514910)
on the feature commit passed.

Result recorded for 0.22.4 (Windows): release run
[51371159348](https://github.com/noahstorm-work/media-downloader/actions/runs/51371159348)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.4` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.4 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 58,015,317-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Locally, Prettier, ESLint, TypeScript,
97 Vitest tests, 55 script tests, the production build and the 24 queue plus 19
Home Playwright tests were clean on the tagged code. CI run
[51371143296](https://github.com/noahstorm-work/media-downloader/actions/runs/51371143296)
passed its checks, audits and Windows and Linux builds; its macOS build was
cancelled by a concurrent run, the first re-run hit the runner's transient
`hdiutil: couldn't eject "disk4" - Resource busy` DMG bundling error, and the
second re-run passed.

Result recorded for 0.22.3 (Windows): release run
[51352908842](https://github.com/noahstorm-work/media-downloader/actions/runs/51352908842)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.3` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.3 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 58,012,303-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Master CI run
[51352895761](https://github.com/noahstorm-work/media-downloader/actions/runs/51352895761)
passed its checks, dependency audits, e2e suite and all three desktop builds.
Locally, Prettier, ESLint, TypeScript, 97 Vitest tests and the 23 queue
Playwright tests were clean on the tagged code.

Result recorded for 0.22.2 (Windows): release run
[51338779243](https://github.com/noahstorm-work/media-downloader/actions/runs/51338779243)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.2` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.22.2 with 11 platforms and the changelog notes. The ignored
published-package test downloaded the 57,996,326-byte Windows package, verified
its signature, and rejected a flipped byte with
`The signature verification failed`. Master CI run
[51338770581](https://github.com/noahstorm-work/media-downloader/actions/runs/51338770581)
passed its checks, dependency audits, e2e suite and all three desktop builds;
the engine canary run
[51303320604](https://github.com/noahstorm-work/media-downloader/actions/runs/51303320604)
was green. Local gates on the tagged tree were clean: Prettier, ESLint,
TypeScript, 97 Vitest tests, 55 script tests, 72 Playwright tests, the frontend
build, `cargo fmt --check`,
`cargo clippy --all-targets --locked -- -D warnings`, and 101 Rust unit tests
(1 ignored).

Result recorded for 0.22.1 (Windows): the tag-push release run
[51036637619](https://github.com/noahstorm-work/media-downloader/actions/runs/51036637619)
passed `checks` on the tag and built Windows, Linux and Intel macOS, but all
four `build (macos-arm)` attempts were cancelled while queued for a hosted
Apple Silicon runner. After moving both macOS builds to `macos-15-intel`
(cross-compiling the arm64 app with matching Deno and yt-dlp sidecars), the
dispatched release run
[51050693514](https://github.com/noahstorm-work/media-downloader/actions/runs/51050693514)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installers inside both macOS build jobs, finalized the draft, and
uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.1` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. Local gates on the tagged tree
were clean: Prettier, ESLint, TypeScript, 87 Vitest tests, 55 script tests, 69
Playwright tests, `cargo fmt --check`,
`cargo clippy --all-targets --locked -- -D warnings`, and 99 Rust unit tests
(1 ignored). Master CI run
[51061749697](https://github.com/noahstorm-work/media-downloader/actions/runs/51061749697)
passed its checks, dependency audits, e2e suite and all three desktop builds.
Engine canary run
[51061799601](https://github.com/noahstorm-work/media-downloader/actions/runs/51061799601)
completed green with all 32 non-YouTube supported-site rows extracting; the
YouTube row was marked inconclusive after YouTube challenged the shared
runner IP (issue [#10](https://github.com/noahstorm-work/media-downloader/issues/10)
closed with the pinned yt-dlp unchanged).

Result recorded for 0.22.0 (Windows): release run
[50577623531](https://github.com/noahstorm-work/media-downloader/actions/runs/50577623531)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS, Linux and macOS installer smoke jobs,
finalized the draft, and uploaded all 18 assets. After publishing,
`pnpm verify:release --tag v0.22.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. Master CI run
[50576495484](https://github.com/noahstorm-work/media-downloader/actions/runs/50576495484)
passed its checks, dependency audits, e2e suite and all three desktop builds.
Local gates on the tagged tree were clean: Prettier, ESLint, TypeScript, 87
Vitest tests, 55 script tests, 69 Playwright tests, `cargo fmt --check`,
`cargo clippy --all-targets --locked -- -D warnings`, 98 Rust unit tests (1
ignored) plus the integration suites, and the ignored real-engine smoke suite
passed 3/3.

Result recorded for 0.21.1 (Windows): release run
[50030466781](https://github.com/noahstorm-work/media-downloader/actions/runs/50030466781)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installer inside both macOS build jobs, and left a draft with all 18
assets. Attempts 1 to 3 were cancelled before any step ran in the
`build (macos-arm)` job because GitHub could not acquire a hosted arm64 runner
while all other jobs passed; `gh run rerun 50030466781 --failed` completed the
arm64 build and the run (attempt 4) succeeded. After publishing,
`pnpm verify:release --tag v0.21.1` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.21.1 with 11 platforms. The ignored published-package test downloaded
the 57,909,559-byte Windows package, verified its signature, and rejected a
flipped byte with `The signature verification failed`. After the running app
was closed, a live rehearsal installed the published 0.21.0 NSIS package in an
isolated folder with a temporary profile and used **Settings -> Updates** to
download and install 0.21.1. The installer replaced the package, the 0.21.0
process exited, and the restarted app reported version 0.21.1 and "You're on
the latest version."; a seeded completed library row and paused queue row kept
their statuses and progress and stayed visible in Library and Queue, the
auto-check setting stayed off, and exactly one rehearsal process ran after
restart. The local `pnpm probe:canary` sweep passed 33/33 rows
with the pinned yt-dlp 2026.12.12. Master CI run
[50030453798](https://github.com/noahstorm-work/media-downloader/actions/runs/50030453798)
passed its checks and Windows and Linux builds, but its `macos-latest` build
job was cancelled three times while queued for a hosted runner; the following
master CI runs
[50045406763](https://github.com/noahstorm-work/media-downloader/actions/runs/50045406763)
and
[50048163914](https://github.com/noahstorm-work/media-downloader/actions/runs/50048163914)
passed every job including macOS. Local gates on the tagged tree were clean:
Prettier, ESLint, TypeScript, 84 Vitest tests, 55 script tests, 59 Playwright
tests, `cargo fmt --check`,
`cargo clippy --all-targets --locked -- -D warnings`, 77 Rust unit tests (1
ignored) plus the integration suites and the frontend build.

Result recorded for 0.21.0 (Windows): release run
[49822637566](https://github.com/noahstorm-work/media-downloader/actions/runs/49822637566)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS and Linux installer smoke jobs, checked
the macOS installer inside both macOS build jobs, and left a draft with all 18
assets. After publishing, `pnpm verify:release --tag v0.21.0` reported 11
platform entries signed by `1bf616b33a99454a` and 7 matching checksums; the
published `latest.json` lists version 0.21.0 with 11 platforms. Master CI run
[49822620570](https://github.com/noahstorm-work/media-downloader/actions/runs/49822620570)
passed after rerunning its cancelled macOS build job. Local gates on the tagged
tree were clean: Prettier, ESLint, TypeScript, 79 Vitest tests, 55 script
tests, 58 Playwright tests, `cargo fmt --check`,
`cargo clippy --all-targets --locked -- -D warnings`, 73 Rust unit tests (1
ignored) plus the built integration suites, the frontend build and
`pnpm audit --audit-level high`.

Result recorded for 0.20.0 (Windows): release run
[49563460151](https://github.com/noahstorm-work/media-downloader/actions/runs/49563460151)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows MSI and NSIS smoke jobs, checked the macOS installer
inside both macOS build jobs, and left a draft with all 18 assets. The first
attempt was cancelled before any step ran in the `macos-arm` build job because
GitHub could not acquire a hosted arm64 runner; all other jobs passed.
`gh run rerun 49563460151 --failed` completed the arm64 build and the run
(attempt 2) succeeded. After publishing,
`pnpm verify:release --tag v0.20.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums; the published `latest.json` lists
version 0.20.0 with 11 platforms. Local gates on the tagged tree were clean:
Prettier, ESLint, TypeScript, 79 Vitest tests, 55 script tests, 39 Playwright
tests, `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`,
72 Rust unit tests (1 ignored) plus the built integration suites, the frontend
build and `pnpm audit --audit-level high`.

Result recorded for 0.19.0 (Windows): release run
[48790032236](https://github.com/noahstorm-work/media-downloader/actions/runs/48790032236)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed the Windows and Linux installer smoke jobs, and left a draft with
all 18 assets. The first attempt failed only at the arm64
`Attest build provenance` step with
`InternalError: error creating tlog entry - (500) unexpected result from transparency log`;
`gh run rerun --failed` rebuilt and attested that platform, and the macOS
installer check passed in the rerun. After publishing,
`pnpm verify:release --tag v0.19.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The canary dispatch
([48795017889](https://github.com/noahstorm-work/media-downloader/actions/runs/48795017889))
passed every row, including ARTE and 9GAG; YouTube's cloud-IP block and
Rumble's 403 were reported as inconclusive, as before.

The same release changed the download scheduler for YouTube's bot check (see
[YouTube rate limits](#youtube-rate-limits)): the pinned engines were unchanged,
and a local `pnpm probe:canary` sweep passed 33/33 rows on 2026-12-11. The
ignored real-engine suite passed 3/3 against the pinned yt-dlp and ffmpeg: a
metadata lookup, an audio download that emitted progress and wrote 458,479
bytes, and the playlist ordering, tag and M3U8 test. The fast layers were
clean: 72 Rust unit tests, 76 Vitest tests, 55 script tests, 38 Playwright
tests, `cargo clippy -- -D warnings`, ESLint, `tsc` and Prettier. A live bot
wall was not reproduced; the classifier and cooldown are covered as described
in that section.

Result recorded for 0.18.0 (Windows): release run
[48603472278](https://github.com/noahstorm-work/media-downloader/actions/runs/48603472278)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, passed all five installer smoke jobs, and left a draft with all 18
assets. Three jobs needed reruns: `checks / e2e` failed before running a
test because Playwright's browser download exited 100; the `macos-arm` build
was cancelled twice by runner capacity before it started; and the arm64 smoke
job was cancelled twice for the same reason. After publishing,
`pnpm verify:release --tag v0.18.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums, and the published
`latest.json` lists version 0.18.0 with 11 platforms and no stale or
unsigned entries. The canary dispatch
([48603006320](https://github.com/noahstorm-work/media-downloader/actions/runs/48603006320))
passed every row, including the new TED playlist and media.ccc.de playlist
rows; Rumble's 403 and YouTube's cloud-IP block were reported as inconclusive,
as before.

Result recorded for 0.18.0 (Windows, bundled yt-dlp 2026.12.06 and ffmpeg 6.1.1):
the pinned engine moved from 2026.11.23 to 2026.12.06, and all 31 canary rows
were re-run locally through `pnpm probe:canary` before tagging: 31/31 passed.
The probe now names collection entries the way the app does (title, then page
slug, then id) and fails a collection only when more than half its entries
would show a bare id. That cleared Mixcloud profile pages (48 entries named
from the page slug) and the long collections with a few id-named entries (the
TikTok profile: 1,487 entries, 2 id-named; the Twitch channel: 2,678 entries,
7 id-named). It failed SoundCloud sets: 6 of 11 entries come back as
`api-v2.soundcloud.com/tracks/<id>` with no title, so the queue would show
numeric ids. Sets are no longer claimed; tracks and profiles stay supported.

TED playlist `https://www.ted.com/playlists/171/the_most_popular_talks_of_all`
returned 25 entries named from the page slug, and its second entry,
`https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator`,
returned 15 formats and downloaded as a 1,920x1,080 file; a missing talk
returns `HTTP Error 404`, classified as unavailable. media.ccc.de
`https://media.ccc.de/c/jh26congress` returned 13 entries named from the page
slug, and one entry downloaded as a 2,374,400,149-byte file at 1,920x1,080
with a duration of 2,795.04 s; a missing talk returns `HTTP Error 404`,
classified as unavailable.

Result recorded for 0.17.0 (Windows): release run
[48571166989](https://github.com/noahstorm-work/media-downloader/actions/runs/48571166989)
passed `checks` on the tag and built Windows, macOS (Apple Silicon and Intel)
and Linux. The draft held all 18 assets only after three retries: the
`macos-arm` build job was cancelled twice by runner capacity with no runner
assigned, and on the first full pass `smoke / windows-nsis` failed on a GitHub
`HTTP 504` while downloading the installer and the arm64 smoke job was
cancelled, so both smoke jobs were rerun. After publishing,
`pnpm verify:release --tag v0.17.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The canary dispatch
([48570832301](https://github.com/noahstorm-work/media-downloader/actions/runs/48570832301))
passed every row, including the new Niconico video row.

Result recorded for 0.17.0 (Windows, bundled yt-dlp 2026.11.23 and ffmpeg 6.1.1):
Niconico `https://www.nicovideo.jp/watch/sm9` returned `_type: "video"` with
six formats, and the app's video path produced a 28,432,692-byte H.264/AAC file
at 320x240 with a duration of 320.09 s. A missing video returns `Video
unavailable, may not exist or was deleted`, classified as unavailable. Series
and playlist pages are not claimed. The unused `buttonVariants` export was
removed from the button module, so `pnpm lint` now reports no warnings.

Candidates rejected in the same round: Audius track pages return a direct
`url` with zero `formats`, so the app would show no quality choices (the same
reason as Spreaker and Acast). Newgrounds portal pages refuse the pinned
extractor with `HTTP Error 403`.

Result recorded for 0.16.0 (Windows): release run
[48561107266](https://github.com/noahstorm-work/media-downloader/actions/runs/48561107266)
passed `checks` on the tag, built Windows, macOS (Apple Silicon and Intel) and
Linux, and passed the installer smoke gate. The first tag attempt
([48559939193](https://github.com/noahstorm-work/media-downloader/actions/runs/48559939193))
was stopped by `cargo fmt -- --check` because the new selector assertion was
not rustfmt-formatted; no build or draft was created, so the tag was moved onto
the formatted commit (`b09cd9e`) and re-pushed. After publishing,
`pnpm verify:release --tag v0.16.0` reported 11 platform entries signed by
`1bf616b33a99454a` and 7 matching checksums. The canary dispatch
([48559582814](https://github.com/noahstorm-work/media-downloader/actions/runs/48559582814))
passed every row, including the new Loom share and VK video rows. That canary
ran on the parent commit; the only later change was rustfmt whitespace inside a
test, so the extraction evidence still applies.

Result recorded for 0.15.0 (Windows): release run
[48300394935](https://github.com/noahstorm-work/media-downloader/actions/runs/48300394935)
re-ran the checks on the v0.15.0 tag, built Windows, macOS (Apple Silicon and
Intel) and Linux, and passed the installer smoke gate. The draft held all 18
expected assets. After publishing, `pnpm verify:release --tag v0.15.0`
reported 11 platform entries signed by `1bf616b33a99454a` and 7 matching
checksums. The canary dispatch
([48300139141](https://github.com/noahstorm-work/media-downloader/actions/runs/48300139141))
passed every row, including the new Rutube video, Rutube channel and Medal.tv
clip rows.

Result recorded for 0.14.0 (Windows): release run
[48295636575](https://github.com/noahstorm-work/media-downloader/actions/runs/48295636575)
re-ran the checks on the v0.14.0 tag, built Windows, macOS (Apple Silicon and
Intel) and Linux, and passed the installer smoke gate. The draft held all 18
expected assets. After publishing, `pnpm verify:release --tag v0.14.0`
reported 11 platform entries signed by `1bf616b33a99454a` and 7 matching
checksums. A canary dispatch against the same commit
([48295336094](https://github.com/noahstorm-work/media-downloader/actions/runs/48295336094))
passed every row. The new Jamendo and SoundCloud profile rows extracted
normally; the YouTube playlist row was inconclusive for the usual cloud-IP
login wall.

Result recorded for 0.13.0 (Windows): release run
[48290284433](https://github.com/noahstorm-work/media-downloader/actions/runs/48290284433)
re-ran the checks on the v0.13.0 tag, built Windows, macOS (Apple Silicon and
Intel) and Linux, and passed the installer smoke gate. The draft held all 18
expected assets. After publishing, `pnpm verify:release --tag v0.13.0`
reported 11 platform entries signed by `1bf616b33a99454a` and 7 matching
checksums. A canary dispatch against the same commit
([48290015365](https://github.com/noahstorm-work/media-downloader/actions/runs/48290015365))
passed every row, including the new Wikimedia Commons and media.ccc.de rows.

Result recorded for 0.12.0 (Windows): release run
[48279548692](https://github.com/noahstorm-work/media-downloader/actions/runs/48279548692)
re-ran the checks on the v0.12.0 tag, built Windows, macOS (Apple Silicon and
Intel) and Linux, and passed the installer smoke gate. The draft held all 18
expected assets. After publishing, `pnpm verify:release --tag v0.12.0`
reported 11 platform entries signed by `1bf616b33a99454a` and 7 matching
checksums. A canary dispatch against the same commit
([48278942824](https://github.com/noahstorm-work/media-downloader/actions/runs/48278942824))
passed every row. The new Rumble row reported an `HTTP Error 403` from the
runner and is recorded as inconclusive: the site serves the same URL to a
residential connection, so the 403 is a datacenter refusal, not a broken
extractor. Only that row treats a 403 this way.

Result recorded for 0.11.0 (Windows): release run
[48079667640](https://github.com/noahstorm-work/media-downloader/actions/runs/48079667640)
re-ran the checks on the v0.11.0 tag, built Windows, macOS (Apple Silicon and
Intel) and Linux, and passed the installer smoke gate. GitHub cancelled the
Apple Silicon smoke job without a step log on the first attempt; the job was
re-run and all five smoke jobs passed. The draft held all 18 expected assets.
After publishing, `pnpm verify:release --tag v0.11.0` reported 11 platform
entries signed by `1bf616b33a99454a` and 7 matching checksums. A canary
dispatch against the same commit
([48079800871](https://github.com/noahstorm-work/media-downloader/actions/runs/48079800871))
passed all 19 site rows on Linux, including the new TED and Odysee rows; the
YouTube job was inconclusive because the runner's IP was blocked, as usual.

PeerTube `https://framatube.org/w/nS7xD7SW337zjTTqq14FPq` returned
`_type: "video"` with eight formats and downloaded as a 199,540,772-byte
H.264/AAC file at 1920x1080 with a duration of 889.01 s. The public playlist
`https://framatube.org/w/p/2d3e1c78-91ea-445c-a70c-a4cf9ff2b578` returned a
13-entry playlist with titles and page URLs. Channel and account pages
(`/c/...`, `/a/...`) currently fail inside the pinned extractor with
`'bool' object has no attribute 'get'`, so playlists are the tested collection
shape until that upstream bug is fixed.

Twitch `https://www.twitch.tv/riotgames/clip/MoralSuspiciousDeerShazBotstix-g0Eo77I1tPOwBW-i`
returned `_type: "video"` with eight formats and downloaded as a
12,052,567-byte HEVC/AAC file at 1920x1080 with a duration of 36.99 s. A past
broadcast (`https://www.twitch.tv/videos/2928653119`) returned nine formats,
and `https://www.twitch.tv/riotgames/videos` enumerated as a 2,678-entry
playlist. Live streams are not queued. A removed clip returns
`This clip is no longer available`, which the Download Doctor now classifies
as unavailable. A TikTok post the site refuses by IP address is classified as
a region block instead of leaving only the raw error.

## One-click engine setup

The download path is not exercised by CI because it needs the network.

1. Move `ffmpeg` and `ffprobe` out of the app's `bin` folder and off `PATH`.
2. Open **Settings > Engine**. Both should read "Not found" and the button
   should say **Install ffmpeg**.
3. Click it. The progress line should advance through ffmpeg and ffprobe, then
   the toast should say "ffmpeg is ready."
4. Confirm both rows show 6.1.1 and that a 1080p MP4 download finishes.
5. Disconnect the network and click **Update ffmpeg**. The download should fail
   with an error, and the existing pair should still be listed.

Result recorded for 0.4.0 (Windows): the ignored installer test downloaded
both pinned builds, verified their SHA-256 and ran each binary; both reported
6.1.1. The full local gate list passed, and CI run
[47345170531](https://github.com/noahstorm-work/media-downloader/actions/runs/47345170531)
passed the checks plus all three `build-tauri` jobs.

## Cookie sources

The Settings **Test cookies** button calls the `test_cookie_source` command.
It runs yt-dlp with `--ignore-config --simulate --enable-file-urls` against
`file:///nonexistent-media-downloader-probe`. That URL never leaves the
machine, and yt-dlp loads the configured cookies before it fails, so locked
stores, decryption failures, missing profiles and invalid files are reported
without a network request. The local-file failure itself is expected and
ignored, and the probe URL deliberately omits the word "cookie": with the old
name the Windows `[WinError 2] ... nonexistent-cookie-probe` line matched the
"error" and "cookie" check and reported a working store as failed. A unit test
now feeds that exact line through the classifier. A cookie file is also checked
for existence and a non-empty body, because yt-dlp silently ignores a missing
`--cookies` file.

1. Set a browser in Settings and click **Test cookies**. With the browser
   running, Brave and other Chromium stores on Windows should report a locked
   database and name the browser.
2. Quit the browser completely, including its tray icon and background
   processes, and test again. A readable store should report a cookie count.
3. Point at a missing file, then at a text file that is not a Netscape export.
   Both should produce their own message, not a generic failure.
4. Choose a valid exported `cookies.txt` and test it. It should load without
   the browser being open.

Result recorded for 0.6.1 (Windows, bundled yt-dlp 2026.11.23): the probe
reported `locked` for Brave while 11 Brave processes were running, `decrypt`
for Chrome (DPAPI), `unavailable` for an Opera profile that does not exist,
`unsupported_platform` for Safari on Windows, and `ok` with 89 cookies for
Firefox. The exported YouTube `cookies.txt` probed as `ok`, and a plain text
file probed as `invalid`.

## Nightly engine canary

[.github/workflows/canary.yml](../.github/workflows/canary.yml) runs every day
at 03:17 UTC. It downloads the pinned yt-dlp build, prints its version, and
extracts a stable test video (`jNQXAC9IVRw`) with `--simulate`. It first uses
the runner's Node runtime, then retries with browser impersonation.

YouTube often blocks cloud IP ranges with "Sign in to confirm you're not a bot".
Some ranges instead get "This content isn't available" for the same public
video. The canary reports both as an inconclusive warning, not a failure,
because the engine may be fine and the runner is the problem; the same URL
extracts normally from a home connection. A genuine extractor error
(an error that is not a login wall) opens or updates an issue labelled
`canary` with a link to the run. A warning also appears when a newer yt-dlp
release is available.

A second `sites` matrix runs the same pinned binary against the SoundCloud
track, the SoundCloud set, the archive.org item, the Dailymotion video and the
Bandcamp track and album listed in [SITES.md](SITES.md). It expects one video
with formats or a playlist with entries, depending on the row. A sign-in wall, rate limit or network timeout is
inconclusive there too; a successful request with missing metadata is a real
extractor failure and opens an issue keyed by the site's `slug`.

Run it by hand from the Actions tab with **Run workflow** after changing the
pinned version, a test URL or a matrix row. When the canary fails, bump the
version in `scripts/fetch-ytdlp.mjs`, run `pnpm fetch-engines`, then the
real-engine suite above, and release.

Result recorded for 0.5.0: manual run
[47383176767](https://github.com/noahstorm-work/media-downloader/actions/runs/47383176767)
downloaded the pinned yt-dlp 2026.11.23, tried both commands, and correctly
reported YouTube's cloud-IP login wall as inconclusive. No issue was filed, and
the false positive from the first run was closed.

Result recorded for 0.6.0: manual run
[47637220185](https://github.com/noahstorm-work/media-downloader/actions/runs/47637220185)
verified the pinned yt-dlp 2026.11.23 against YouTube, the SoundCloud track,
the SoundCloud set and the archive.org item. All four jobs passed, including
the three non-YouTube rows, and no issue was filed.

Result recorded for 0.10.0: manual run
[47901702501](https://github.com/noahstorm-work/media-downloader/actions/runs/47901702501)
verified the pinned yt-dlp 2026.11.23 against all sixteen site rows,
including the new Streamable and Kick clip-listing rows. Every job passed,
including Kick from the datacenter runner, and no issue was filed.

Result recorded for 0.9.0: manual run
[47887233904](https://github.com/noahstorm-work/media-downloader/actions/runs/47887233904)
verified the pinned yt-dlp 2026.11.23 against all fourteen site rows,
including the six new TikTok, PeerTube and Twitch rows. Every job passed,
including TikTok from the datacenter runner, and no issue was filed.

Result recorded for 0.8.0: manual run
[47877701469](https://github.com/noahstorm-work/media-downloader/actions/runs/47877701469)
verified the pinned yt-dlp 2026.11.23 against all eight site rows, including
the two Bandcamp rows and the two Mixcloud rows. Every site job passed. The
YouTube job passed too: that runner received "This content isn't available"
instead of the usual bot check, the workflow now records that as
inconclusive, and the same URL still extracts 24 formats from a home
connection (issue #2 was closed with that evidence).

Result recorded for 0.7.0: manual run
[47856869112](https://github.com/noahstorm-work/media-downloader/actions/runs/47856869112)
verified the pinned yt-dlp 2026.11.23 against YouTube, the SoundCloud track,
the SoundCloud set, the archive.org item and the new Dailymotion row. All five
jobs passed, including Dailymotion, and no issue was filed.

## Release installers

`.github/workflows/installers.yml` is called by the release workflow after the
builds and before `finalize`, and it can also be dispatched against a published
release without rebuilding it:

```bash
gh workflow run installers.yml --ref master -f tag="$TAG"
```

Each job starts on a clean runner:

- **Windows NSIS**: silent install into a temporary directory, version check,
  silent uninstall, and the directory must be gone afterwards.
- **Windows MSI**: silent per-machine install, version check read from the MSI
  uninstall entry (the MSI reuses the install directory recorded by a previous
  installation, so it gets its own runner rather than following the NSIS test),
  silent uninstall, and the executable must be gone afterwards. `msiexec` can
  return before the Windows Installer service finishes, so both steps poll for
  the real end state.
- **macOS**: mount each disk image, read `CFBundleShortVersionString`, check the
  binary architecture, and extract the updater `.app.tar.gz` and check its
  version.
- **Linux**: install the `.deb`, check `dpkg-query` and `/usr/bin/media_downloader`,
  remove it, extract the AppImage and check `AppRun` and the payload, then
  read the rpm name, version and `/usr/bin/media_downloader` payload entry
  (Ubuntu cannot meaningfully install a Fedora rpm).

Result recorded against v0.10.1: run
[48065849655](https://github.com/noahstorm-work/media-downloader/actions/runs/48065849655)
passed all five jobs (NSIS, MSI, macOS arm64 and Intel, and the Linux deb,
AppImage and rpm checks). The earlier run
[48064315363](https://github.com/noahstorm-work/media-downloader/actions/runs/48064315363)
passed before the rpm check was added.

## YouTube rate limits

A YouTube bot check is a rate limit on the address, not a broken video, so the
queue treats it differently from a failed link. `is_bot_check_error` recognises
the straight and typographic apostrophe forms, and `is_engine_stale_error` no
longer includes the message, so a wall does not trigger a pointless engine
update. The manager pauses only YouTube starts, lets the blocked item retry
once after 2, 5, 10, 20, 40 or 60 minutes depending on how many checks came
before, and then runs one YouTube download at a time with a ten-second gap.
After three consecutive successful YouTube downloads at that pace, pacing turns
off and the configured concurrency applies again; another bot check turns
pacing back on and restarts the count. Setting cookies or a proxy clears the
hold, pacing and cool-down escalation, so the next YouTube downloads start
immediately at the configured concurrency. Other sites keep their configured
concurrency throughout. If the retry is still blocked, the item stays failed
with the Download Doctor entry and the next YouTube item waits out the extended
cooldown.

The gate and cooldown rules are Rust unit tests
(`engine::manager::backoff_tests`), and the message and host classifiers are
tested in `engine::ytdlp::output_tests`. The Download Doctor mapping is covered
by `src/lib/doctor.test.ts` and the browser test "leads from a bot check to
cookie setup", which follows the diagnosis to the cookie fields. On 2026-12-11,
`pnpm test:rust` passed 72 unit tests, `pnpm exec vitest run --maxWorkers=1`
passed 76, `pnpm exec playwright test --workers=1` passed 38, and `pnpm lint`,
`pnpm typecheck`, `pnpm format:check` and `cargo clippy -- -D warnings` were
clean.

Pacing recovery was added on 2026-12-17: `backoff_tests` cover returning to the
configured concurrency after three successes, a new bot check restarting the
count, and cookie or proxy changes clearing the hold, pacing and escalation.
Local gates that day were clean: Prettier, ESLint, TypeScript, 84 Vitest
tests, 55 script tests, 59 Playwright tests, `cargo fmt --check`,
`cargo clippy --all-targets --locked -- -D warnings`, 77 Rust unit tests (1
ignored) and the frontend build.

A live bot wall was not reproduced in this round: it depends on the address's
request history, and provoking one would only add to it. The classifier is
asserted against yt-dlp's exact message, including the curly apostrophe, and the
gate is tested with injected instants. The first real block after release is
the proof that the cooldown matches YouTube's current window.

YouTube's explicit session rate limit (`The current session has been
rate-limited by YouTube for up to an hour`) was added on 2026-12-23.
`is_youtube_session_rate_limit_error` also recognises HTTP 429 and "Too Many
Requests"; `is_youtube_rate_limit_error` combines it with the bot wall.
`YoutubeBackoff::note_throttle` applies an hour floor for a session limit
while keeping the bot-wall escalation unchanged, and the manager logs a
distinct message. Importing cookies or setting a proxy still clears the hold
immediately. `backoff_tests::session_rate_limits_wait_an_hour_before_retrying`
and `output_tests::recognises_youtube_session_rate_limits` cover the rules.
Local gates that day were clean: Prettier, ESLint, TypeScript, the production
build, 97 Vitest tests, 55 script tests, 72 Playwright tests, `cargo fmt
--check`, `cargo clippy --all-targets --locked -- -D warnings` and 101 Rust
unit tests (1 ignored).

## Failure triage

Failed rows are grouped by `src/lib/failures.ts`, which asks the Download
Doctor first: rate limits, bot checks and unknown errors are **recoverable**;
private, age-restricted, cookie, region, format and sign-in problems are
**needs action**; unavailable, removed, copyright-blocked, terminated and
unsupported links are **permanent**. The queue's **Retry recoverable** button
only re-queues the first group, and each group gets its own heading under the
Failed filter. `src/lib/failures.test.ts` and the browser test "groups failures
and retries only recoverable ones" cover the classification and bulk action.
Actionable diagnoses (cookies, missing runtime, 403, auth, region, format,
challenge, bot checks and rate limits) include a Retry button in the Download
Doctor so a failed row can be retried right after fixing settings (and so the
Home page can re-run a failed lookup from its diagnosis); the browser tests
"retries a cookie failure after fixing it from its diagnosis" and "retries a
failed lookup from its diagnosis" cover both. Failed rows are selectable, and
when only failed rows are selected the bulk action is labelled **Retry** and
re-queues them, while **Resume all** stays limited to paused and cancelled
downloads; the browser test "retries selected failed downloads with the bulk
resume button" covers it. **Retry needs action** re-queues only the
needs-cookies-or-settings group after a settings or cookies change, leaving
recoverable and permanent failures alone; the browser test "retries only
needs-action failures after settings change" covers the split.
When failed rows are waiting, saving Settings adds a **Review failed (N)**
action to the save toast that opens `/queue?status=failed`. The queue keeps
its status filter in the URL, so that view can be linked or reloaded directly.
The browser test "offers to review failed downloads after saving settings"
covers the handoff. Queue row pause, resume, retry and cancel controls include
the download title in their accessible names and tooltips, checked by the queue
test "names row actions after their download". **Copy failed report (N)** copies a grouped
summary built by `src/lib/failureReport.ts`: total and per-group counts,
per-group headings with newest failures first, titles, URLs, diagnoses and
one-line errors, ending with a reminder to review personal data before sharing.
`src/lib/failureReport.test.ts` covers grouping, ordering, log fallback and the
empty report, and the browser test "copies a grouped failure report for support"
covers the queue button, keyboard activation, clipboard content and success
toast. **Remove unavailable (N)** clears only the permanent group from the
list: it asks for confirmation naming the count, hides those rows immediately
and offers the same six-second **Undo** window as removing one history row, so
the entries are deleted only after the window closes. Cancelling or a failed
deletion leaves the rows in place. The browser tests "removes only unavailable
failures with confirmation and undo" and "keeps unavailable failures when
cleanup is cancelled or fails" cover the scope, confirmation, undo, delayed
removal, focus returned to the Queue heading and the failure path.

## Large playlists and whole-run progress

Queueing a 3000-video playlist used to run `queue_playlist` synchronously on the
main thread, commit one SQLite row per entry and emit one queued event per
entry, and the queue folded those events with one full-array copy each. The
command now runs on a blocking thread, writes the batch in a single
transaction, and skips the per-entry queued events because the caller reloads
the queue as soon as it returns. `applyEvents` folds a batch in one pass, so a
bulk action no longer costs one queue copy per event.
`db::tests::batch_upsert_commits_every_entry` covers a 500-row batch, and the
Vitest suite covers a 3000-item status batch.

The queue's Overall progress now uses the same whole-run mean as the taskbar:
finished files count as 100, running and paused files contribute their own
progress, queued and failed files count as 0, and cancelled files drop out.
Both bars read the same run set, and unfinished rows join it when a queue is
loaded after a restart, so restored work keeps reporting progress. The browser
test "counts finished files in the overall queue progress" covers the 75% case
(one finished file and one half done), and `taskbar.test.ts` covers the mean
and the restart adoption.

On 2026-12-16 the fast layers passed on Windows: `pnpm test` (84),
`pnpm test:scripts` (55), `pnpm test:e2e` (59), `pnpm test:rust` (74 unit tests,
1 ignored), `pnpm lint`, `pnpm typecheck`, `pnpm format:check`,
`cargo fmt --check` and `cargo clippy --all-targets --locked -- -D warnings`.

## Keyboard and accessibility

`tests/e2e/accessibility.spec.ts` checks the primary keyboard flows in the
rendered app: Settings fields and checkbox hints expose clean labels and
descriptions, Settings section navigation lands focus on the section heading,
unsaved changes are announced and saving lands focus on the page heading, the
cookie file Clear action returns focus to the field, and dirty Settings guards
also stop keyboard shortcuts. Home multi-link paste focuses and announces its
review panel, Home cancel and result clearing restore the URL field, failed and
retried Home lookups move focus through the alert, loading status and result
heading, and the Format Picker links its scoped hints to codec, bitrate and
audio-only source controls while its Toggle and Advanced options work from the
keyboard. Download Doctor keeps its buttons outside the announced diagnosis and
sends Open settings to the proxy, engine or cookies section the diagnosis
needs. Library search clear and missing-file cleanup return focus to search,
the missing-file status excludes its action button, and Library cards and Queue
rows open their context menu from Shift+F10 or the Context Menu key, return
focus on Escape and actions, and hand focus to the Queue heading after a row is
removed. Playlist folders name their playlist in the Sync button, and the
playlist sync dialog portals outside `#root`, marks the app root inert while
open, keeps focus inside itself across loading, results, retries and closing,
and restores focus to the trigger on Escape. AppShell announces route and theme
changes, moves focus into the page for navigation links and Ctrl+1..4, focuses
the URL field or returns Home with Ctrl+L, and keeps the skip link working.
The existing touch-target spec continues to check 44px targets across the app.
`tests/e2e/axe.spec.ts` runs axe-core across the main states of Home (empty,
result, several pasted links and lookup error), Queue (populated, row menu and
context menu), Library (populated and playlist sync source and up-to-date
states) and Settings (default and update available), including portaled menus
and the sync dialog inside labelled landmarks.

## Duplicate-link protection

`src/lib/url.ts` mirrors the backend playlist-sync `canonical_url` rules so
`youtu.be`, Shorts, embed and watch links with tracking parameters compare
equal. `findDuplicate` matches queued, downloading, paused and completed rows
by default and can ignore an id or narrow the statuses checked for Library
**Download again**. `src/lib/url.test.ts` covers canonicalization, the status
set, ignored ids and repeated query parameters. Home warns with **Queue
anyway** for a single video, several pasted links and a selected playlist;
declining skips the duplicate links and reports the count. The browser tests
"warns before queueing a link that is already in the queue", "skips or queues
duplicate links when pasting several at once" and "skips duplicate playlist
selections unless the user queues them anyway" cover both choices. The Library
test "warns when Download again would duplicate an active queue item" checks
that re-queueing a completed card ignores itself but still warns before adding
another active copy.

## Queue reordering

The `reorder_queue(ids)` command persists an explicit front-to-back order for
queued rows in one transaction, validates that every id is a unique queued
download, puts requested rows first and keeps remaining queued rows in their
previous scheduler order, assigns descending `queue_priority` values, and
restores in-memory snapshots if persistence fails. The Rust `reorder_tests`
cover priority persistence and untouched non-queued rows, rejected input,
rollback and the unchanged-order no-op. On the frontend, `order.ts` derives the
scheduler order for queued ids and computes single-step and drop-target moves;
`order.test.ts` covers the helpers. Queue rows expose **Move up** and **Move
down** in both the row menu and context menu with boundary items disabled, plus
a drag handle whose drops reorder queued rows only. The browser tests "reorders
queued rows with Move up and Move down from both menus", "reorders queued rows
by dragging one row handle onto another row" and "keeps queue order and reports
when reordering fails" cover keyboard menus, drag and drop, success messages,
failure messages and persistence calls.

## Update progress announcements

`src/features/settings/updateProgress.ts` throttles the live update download
status so screen readers hear a new percentage at most once per second and
only after a five-point step, while the progressbar's `aria-valuenow` keeps
moving with every chunk. `updateProgress.test.ts` covers first values, unknown
totals, duplicates, step and interval boundaries and completion.

## What stays manual

CI does not download media (the canary only reads metadata), cannot verify OS
trust prompts, and cannot complete an in-app update on macOS or Linux. The
`Installers` workflow does install the Windows NSIS and MSI packages, mount
both macOS disk images, extract the updater archives, install the `.deb` and
extract the AppImage, and check the packaged version in each case. Launching
the installed app, first-run engine setup and the in-app update remain the
release-time rehearsals in [RELEASING.md](RELEASING.md).
