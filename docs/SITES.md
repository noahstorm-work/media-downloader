# Supported sites

Media Downloader passes links to the bundled [yt-dlp](https://github.com/yt-dlp/yt-dlp),
so the engine can read far more sites than this page lists. Support here means
something narrower: a site is on this list only when we test metadata lookup,
downloads and the error path on every release.

## What "supported" means

For a supported site we verify:

- a pasted link returns metadata instead of an error;
- a single item downloads to a playable file with the chosen format;
- a collection (playlist, set, channel) can be fetched and queued;
- audio-only sources hide the video controls and queue as audio;
- common failures (private, removed, region-locked, sign-in required) produce
  a readable Download Doctor message;
- the nightly canary still extracts a stable public URL.

It does **not** mean every feature applies. Chapters, subtitles, automatic
captions, SponsorBlock and multi-audio tracks only work where the site exposes
them. A YouTube playlist can use all of those; a SoundCloud set has no video
stream, chapters or SponsorBlock data.

## Tested sites

| Site                  | Tested URL                                                                                                    | Expected result        |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------- |
| YouTube               | `https://www.youtube.com/watch?v=jNQXAC9IVRw`                                                                 | One video with formats |
| YouTube playlist      | `https://www.youtube.com/playlist?list=PL2aBZuCeDwlS_2sGfYSvcoJZLRG069i-H`                                    | Playlist with entries  |
| SoundCloud            | `https://soundcloud.com/forss/flickermood`                                                                    | One audio track        |
| SoundCloud profile    | `https://soundcloud.com/forss`                                                                                | Playlist with entries  |
| archive.org           | `https://archive.org/details/Popeye_forPresident`                                                             | One video item         |
| Dailymotion           | `https://www.dailymotion.com/video/x7tgad0`                                                                   | One video with formats |
| Bandcamp              | `https://disasterpeace.bandcamp.com/track/adventure`                                                          | One audio track        |
| Bandcamp album        | `https://disasterpeace.bandcamp.com/album/fez-ost`                                                            | Playlist with entries  |
| Mixcloud              | `https://www.mixcloud.com/residentadvisor/ra927-sugar-free/`                                                  | One audio show         |
| Mixcloud profile      | `https://www.mixcloud.com/mixcloud/`                                                                          | Playlist with entries  |
| TikTok                | `https://www.tiktok.com/@tiktok/video/7714103616696667423`                                                    | One video with formats |
| TikTok profile        | `https://www.tiktok.com/@tiktok`                                                                              | Playlist with entries  |
| PeerTube              | `https://framatube.org/w/nS7xD7SW337zjTTqq14FPq`                                                              | One video with formats |
| PeerTube playlist     | `https://framatube.org/w/p/2d3e1c78-91ea-445c-a70c-a4cf9ff2b578`                                              | Playlist with entries  |
| Twitch clip           | `https://www.twitch.tv/riotgames/clip/MoralSuspiciousDeerShazBotstix-g0Eo77I1tPOwBW-i`                        | One video with formats |
| Twitch channel videos | `https://www.twitch.tv/riotgames/videos`                                                                      | Playlist with entries  |
| Streamable            | `https://streamable.com/moo`                                                                                  | One video with formats |
| Kick clips            | `https://kick.com/xqc/clips`                                                                                  | Playlist with entries  |
| TED                   | `https://www.ted.com/talks/sir_ken_robinson_do_schools_kill_creativity`                                       | One video with formats |
| TED playlist          | `https://www.ted.com/playlists/171/the_most_popular_talks_of_all`                                             | Playlist with entries  |
| Odysee                | `https://odysee.com/FutureofOdyseeVideo:05dbe782f1d8588251b80365610eda80920d8278`                             | One video with formats |
| Odysee channel        | `https://odysee.com/@Odysee:8`                                                                                | Playlist with entries  |
| Rumble                | `https://rumble.com/v6vkenl-funny-video-funny-videos-new-funny-video-tiktok-funny-video-bangla-funny-vi.html` | One video with formats |
| Wikimedia Commons     | `https://commons.wikimedia.org/wiki/File:Curiosity's_Seven_Minutes_of_Terror.ogv`                             | One video with formats |
| media.ccc.de          | `https://media.ccc.de/v/jh26congress-jugend-hackt-congress-closing-ceremony`                                  | One video with formats |
| media.ccc.de playlist | `https://media.ccc.de/c/jh26congress`                                                                         | Playlist with entries  |
| Jamendo               | `https://www.jamendo.com/track/1297671`                                                                       | One audio track        |
| Rutube                | `https://rutube.ru/video/44aa4994303068b6acb0f8be6cdee8f8`                                                    | One video with formats |
| Rutube channel        | `https://rutube.ru/u/rutube/videos/`                                                                          | Playlist with entries  |
| Medal.tv              | `https://medal.tv/clips/57707064/d1337Q2bcAOC`                                                                | One video with formats |
| Loom                  | `https://loom.com/share/f5c75bc9f08d46edbaf944e45ff27a1c`                                                     | One video with formats |
| VK                    | `https://vk.com/video-229231756_456239094`                                                                    | One video with formats |
| Niconico              | `https://www.nicovideo.jp/watch/sm9`                                                                          | One video with formats |
| ARTE                  | `https://www.arte.tv/en/videos/127616-000-A/arte-reportage/`                                                  | One video with formats |
| 9GAG                  | `https://9gag.com/gag/ae5Ag7B`                                                                                | One video with formats |

Twitch support covers clips and past broadcasts; live streams have no end,
so they are not queued. Kick support covers clips and channel clip listings;
live streams are not queued, VOD pages are not claimed while the pinned
extractor returns `NOT_FOUND` for most of them, and a clip that the channel
deletes returns the unavailable diagnosis. Streamable is a single-video host,
so it has no collection row. PeerTube is tested through single videos and
public playlist pages on a public instance; channel pages are not claimed
while the pinned extractor fails on them. TED is tested through single talks
and playlist pages; the playlist lists entries named from their page slug, and
one entry downloaded as a 1080p file. Odysee is tested through a single claim
and a public channel page. Rumble is tested through single videos; its channel
pages return an empty playlist in the pinned extractor, so collections are
not claimed. Wikimedia Commons is tested through file pages; category pages
are refused with HTTP 429 by Wikimedia's bot policy, so categories are not
claimed. media.ccc.de is tested through single talks and conference pages; the
conference page lists entries named from their page slug, and one entry
downloaded as a 1080p file. YouTube playlists and SoundCloud profile pages are
tested as collections; the YouTube canary reports the same cloud-IP login wall
as the single-video row. YouTube limits guest sessions to roughly 300 videos an
hour, so after a bot check the app pauses only YouTube downloads, retries the
blocked item once, and starts YouTube downloads one at a time with a
ten-second gap until three successes in a row restore the configured
concurrency; other sites keep their normal concurrency throughout. Cookies or a
proxy make the retry immediate and restore the configured concurrency. YouTube's
explicit session rate limit, which can last up to an hour, waits the full hour
before the one automatic retry; cookies or a proxy still clear the hold
immediately.
SoundCloud sets are not claimed: the flat listing returns API URLs and no
titles for most tracks of a set, so the queue would show numeric ids. Jamendo is tested through single tracks; album pages are not
claimed. Rutube is
tested through a single video and a public channel page. Medal.tv is tested
through single clips; profile pages are not supported by the pinned
extractor, so collections are not claimed. Loom is tested through share
pages. VK is tested through single videos; channel pages fail inside the
pinned extractor, so collections are not claimed. Niconico is tested through
single videos; series and playlist pages are not claimed.
ARTE is tested through single videos; programme playlists list entries with
no titles and the same page slug, so the queue would repeat one name and
playlists are not claimed. 9GAG is tested through animated posts; a static
post reports that the link has no video. Dailymotion channels name entries by
extractor id (`x7tgad0`), so only single videos are claimed.
Vimeo is not claimed: the pinned extractor requires a login even for public
videos, so it belongs to the cookie tier.

The nightly `.github/workflows/canary.yml` run checks these URLs with the
pinned yt-dlp build, retrying a failed site extraction twice before opening an
issue so a transient site response is not treated as a regression. YouTube's
cloud-IP login wall is reported as inconclusive, not as a failed extractor. Other sites in the canary treat a sign-in wall,
rate limit or network timeout the same way; Rumble's row also treats an HTTP
403 as inconclusive because the site refuses the datacenter IP. The issue
only opens when the extractor itself stops returning usable metadata.

## What is not supported

- **DRM-protected services** such as Netflix, Spotify or Audible. yt-dlp cannot
  decrypt them, and the app has no license path.
- **Sites that require a browser extension, a proprietary client or a captcha**
  for every request. Cookies may help with a sign-in, but the app does not solve
  captchas.
- **Live streams without a replay**. The queue expects a finite file; a stream
  that never ends has no completion point.
- **Every other yt-dlp site, by default.** Many work, but we do not test them,
  so we do not promise them. If a link fails, the raw yt-dlp error is still
  shown and the Download Doctor can suggest cookies or an engine update.

## Manual check

Use the bundled engine so the test matches what users run. On Windows the
binary lives in `%APPDATA%\media-downloader\bin\yt-dlp.exe`; on macOS and
Linux use the path shown in **Settings > Engine**.

```bash
yt-dlp --flat-playlist --simulate --no-warnings --dump-single-json "<url>" \
  | jq '{type: ._type, title, entries: (.entries | length?), formats: (.formats | length?)}'
```

In the repo, `pnpm probe:site <url> --expect video --download` runs the
same check, downloads with the app's selectors, verifies the file with
`ffprobe`, and prints the canary, table and evidence snippets.

Expected shapes:

- a single video has `_type: "video"` and at least one format;
- a collection has `_type: "playlist"` and at least one entry;
- a track page can have `_type: "video"` with only audio formats.

Then download the same URL through the app and confirm the queue completes.
For playlists, check that each queued entry points at a page URL, not a signed
CDN link that expires.

A collection must give its entries readable names. Some extractors list a
collection flat and send no per-entry title; the app then names each entry
from its page slug (`https://soundcloud.com/forss/city-ports` becomes
"City ports"), and the probe applies the same rule. A slug that is really an
extractor id (`x7tgad0`, `sm9`) counts as unnamed. A collection fails the
probe when more than half its entries would show an id.

## Adding a site

1. Pick a stable, public URL that does not need an account. Prefer an item that
   has existed for years and is unlikely to be deleted.
2. Add it to the `sites` matrix in `.github/workflows/canary.yml` with the
   expected shape (`video` or `playlist`).
3. Add the URL and expected result to the table above.
4. Run the manual check for metadata, a single download and a collection
   download, then `pnpm probe:canary` so the new row is checked with the same
   bar as the rest of the table.
5. If the site needs special handling (audio-only pages, page URLs instead of
   media URLs), add a test instead of a site-specific branch where possible.
6. Update `README.md` only after the canary has passed once.

The probe's video selector must stay byte-identical to `video_selector()` in
`src-tauri/src/engine/ytdlp.rs`; `tests/scripts/probe-site.test.mjs` asserts
this. A mismatch once produced a false Loom rejection, because the probe's
narrower selector could not merge HLS video-only and audio-only streams that
the app merges without trouble.

Site extractors live upstream in yt-dlp. When a site breaks, the first fix is
usually a newer yt-dlp build, not a change in this repository. The app's
automatic recovery already updates yt-dlp once on an extractor failure and
retries only when the binary actually changed.

## Privacy

Cookies are optional and stored as a browser name or a file path, one source at
a time. See [PRIVACY.md](../PRIVACY.md) for every network request the app makes
and [THIRD_PARTY.md](../THIRD_PARTY.md) for the engine licenses.
