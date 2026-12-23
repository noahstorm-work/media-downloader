use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use regex::Regex;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc::UnboundedSender;
use tokio_util::sync::CancellationToken;

use crate::engine::process::hide_console;
use crate::models::{
    DownloadEvent, FormatInfo, FormatKind, FormatSelection, MediaInfo, MediaKind, MetadataResult,
    PlaylistInfo, PlaylistItem, SubtitleTrack,
};

pub struct YtDlp {
    pub binary: PathBuf,
    ffmpeg: parking_lot::RwLock<Option<PathBuf>>,
    pub js_runtime: Option<(String, PathBuf)>,
    pub proxy: parking_lot::RwLock<Option<String>>,
    cookies: parking_lot::RwLock<Option<String>>,
    cookies_browser: parking_lot::RwLock<Option<String>>,
    /// Serializes `-U` so a burst of failed downloads checks once.
    update_lock: tokio::sync::Mutex<()>,
    /// When the updater last ran, whether it moved the version, and the
    /// version it left behind.
    last_update: parking_lot::Mutex<Option<(Instant, bool, Option<String>)>>,
}

/// Empty settings values mean "not configured", never a path.
fn normalize_path(value: Option<String>) -> Option<String> {
    value.filter(|path| !path.trim().is_empty())
}

/// yt-dlp expects a lowercase browser name and an optional ":profile" suffix,
/// which is passed through untouched so profile names keep their case.
fn normalize_browser(value: Option<String>) -> Option<String> {
    value
        .map(|name| {
            let name = name.trim();
            match name.split_once(':') {
                Some((browser, profile)) => format!("{}:{}", browser.to_lowercase(), profile),
                None => name.to_lowercase(),
            }
        })
        .filter(|name| !name.is_empty())
}

struct Progress {
    fraction: f64,
    speed: Option<f64>,
    eta: Option<i64>,
    total: Option<i64>,
}

fn regexes() -> &'static (Regex, Regex, Regex, Regex) {
    static CELL: OnceLock<(Regex, Regex, Regex, Regex)> = OnceLock::new();
    CELL.get_or_init(|| {
        (
            Regex::new(r"\[download\]\s+([0-9.]+)%").unwrap(),
            Regex::new(r"of\s+~?\s*([0-9.]+)\s*([KMGTP]?i?B)").unwrap(),
            Regex::new(r"at\s+~?\s*([0-9.]+)\s*([KMGTP]?i?B)/s").unwrap(),
            Regex::new(r"ETA\s+(?:(\d+):)?(\d+):(\d+)").unwrap(),
        )
    })
}

fn size_value(num: &str, unit: &str) -> Option<i64> {
    let n: f64 = num.parse().ok()?;
    let mult = match unit.to_uppercase().as_str() {
        "B" => 1.0,
        "K" | "KIB" => 1024.0,
        "M" | "MIB" => 1024.0 * 1024.0,
        "G" | "GIB" => 1024.0 * 1024.0 * 1024.0,
        "T" | "TIB" => 1024.0f64.powi(4),
        "P" | "PIB" => 1024.0f64.powi(5),
        _ => 1.0,
    };
    Some((n * mult) as i64)
}

fn parse_progress(line: &str) -> Option<Progress> {
    let (pct_re, size_re, speed_re, eta_re) = regexes();
    let caps = pct_re.captures(line)?;
    let fraction: f64 = caps.get(1)?.as_str().parse().ok()?;
    let total = size_re
        .captures(line)
        .and_then(|c| size_value(c.get(1)?.as_str(), c.get(2)?.as_str()));
    let speed = speed_re
        .captures(line)
        .and_then(|c| size_value(c.get(1)?.as_str(), c.get(2)?.as_str()));
    let eta = eta_re.captures(line).map(|c| {
        let hours = c
            .get(1)
            .and_then(|m| m.as_str().parse::<i64>().ok())
            .unwrap_or(0);
        let mins = c
            .get(2)
            .and_then(|m| m.as_str().parse::<i64>().ok())
            .unwrap_or(0);
        let secs = c
            .get(3)
            .and_then(|m| m.as_str().parse::<i64>().ok())
            .unwrap_or(0);
        hours * 3600 + mins * 60 + secs
    });
    Some(Progress {
        fraction,
        speed: speed.map(|s| s as f64),
        eta,
        total,
    })
}

/// What a self-update did. The caller retries the download only when the
/// binary actually moved, so an already-current engine does not cause a
/// second identical failure.
#[derive(Debug, Clone)]
pub struct UpdateOutcome {
    pub version: Option<String>,
    pub message: String,
    pub changed: bool,
}

/// What a cookie-source test found. `status` values are a stable contract
/// with the Settings UI, which owns the user-facing wording.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CookieCheck {
    pub status: String,
    pub source: String,
    pub cookie_count: Option<u64>,
    pub detail: Option<String>,
}

impl CookieCheck {
    fn new(status: &str, source: &str, cookie_count: Option<u64>, detail: Option<String>) -> Self {
        Self {
            status: status.to_string(),
            source: source.to_string(),
            cookie_count,
            detail,
        }
    }
}

/// A local URL that always fails after cookies load. The probe name must not
/// contain "cookie": Windows reports the missing file as a WinError, and any
/// line with both "cookie" and "error" would otherwise look like a real
/// cookie-store failure.
pub(crate) const COOKIE_PROBE_URL: &str = "file:///nonexistent-media-downloader-probe";

impl YtDlp {
    pub fn new(
        binary: PathBuf,
        ffmpeg: Option<PathBuf>,
        js_runtime: Option<(String, PathBuf)>,
        proxy: Option<String>,
        cookies_file: Option<String>,
        cookies_browser: Option<String>,
    ) -> Self {
        Self {
            binary,
            ffmpeg: parking_lot::RwLock::new(ffmpeg),
            js_runtime,
            proxy: parking_lot::RwLock::new(proxy),
            cookies: parking_lot::RwLock::new(normalize_path(cookies_file)),
            cookies_browser: parking_lot::RwLock::new(normalize_browser(cookies_browser)),
            update_lock: tokio::sync::Mutex::new(()),
            last_update: parking_lot::Mutex::new(None),
        }
    }

    /// Point yt-dlp at ffmpeg after a one-click install, without a restart.
    pub fn set_ffmpeg(&self, ffmpeg: Option<PathBuf>) {
        *self.ffmpeg.write() = ffmpeg;
    }

    pub fn set_proxy(&self, proxy: Option<String>) {
        *self.proxy.write() = proxy;
    }

    pub fn set_cookies(&self, cookies_file: Option<String>, cookies_browser: Option<String>) {
        *self.cookies.write() = normalize_path(cookies_file);
        *self.cookies_browser.write() = normalize_browser(cookies_browser);
    }

    /// Check the configured cookie source without downloading anything.
    ///
    /// Browser stores fail in ways only yt-dlp reports accurately (a locked
    /// SQLite file, DPAPI or app-bound encryption, a missing profile), so the
    /// browser path runs the real extractor against a file URL that never
    /// reaches the network. A cookie file is checked for existence first,
    /// because yt-dlp silently ignores a missing `--cookies` file.
    pub async fn check_cookie_source(
        &self,
        cookies_file: Option<String>,
        cookies_browser: Option<String>,
    ) -> CookieCheck {
        // Same precedence as base_command: an explicit file wins.
        let file = normalize_path(cookies_file);
        let browser = normalize_browser(cookies_browser);
        let (source, value) = match (file, browser) {
            (Some(file), _) => ("file", file),
            (None, Some(browser)) => ("browser", browser),
            (None, None) => return CookieCheck::new("none", "none", None, None),
        };

        if source == "file" {
            match std::fs::metadata(Path::new(&value)) {
                Ok(meta) if meta.is_file() && meta.len() > 0 => {}
                Ok(_) => return CookieCheck::new("invalid", source, None, None),
                Err(_) => return CookieCheck::new("missing", source, None, None),
            }
        }

        let mut cmd = Command::new(&self.binary);
        cmd.kill_on_drop(true);
        cmd.stdin(Stdio::null());
        hide_console(&mut cmd);
        cmd.env("NO_COLOR", "1")
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8");
        // Ignore user config: the test must use exactly the source shown in
        // Settings, not extra cookies or flags from another config file.
        cmd.arg("--ignore-config")
            .arg("--encoding")
            .arg("utf-8")
            .arg("--simulate")
            .arg("--no-playlist")
            .arg("--enable-file-urls");
        if source == "file" {
            cmd.arg("--cookies").arg(&value);
        } else {
            cmd.arg("--cookies-from-browser").arg(&value);
        }
        // A file URL is resolved locally, so this probe needs no network. Its
        // failure is expected; the name deliberately omits "cookie" so the
        // transport error cannot be mistaken for a cookie-source problem.
        cmd.arg(COOKIE_PROBE_URL);

        let output = match tokio::time::timeout(Duration::from_secs(30), cmd.output()).await {
            Ok(Ok(output)) => output,
            Ok(Err(err)) => {
                return CookieCheck::new(
                    "failed",
                    source,
                    None,
                    Some(format!("could not run yt-dlp: {err}")),
                )
            }
            Err(_) => {
                return CookieCheck::new(
                    "failed",
                    source,
                    None,
                    Some("yt-dlp did not finish within 30 seconds".to_string()),
                )
            }
        };

        let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
        combined.push('\n');
        combined.push_str(&String::from_utf8_lossy(&output.stderr));

        let cookie_count = cookie_count(&combined);
        let status = cookie_probe_status(&combined);
        let status = if status == "ok" && cookie_count == Some(0) {
            "empty"
        } else {
            status
        };
        let detail = if status == "ok" || status == "empty" {
            None
        } else {
            cookie_error_line(&combined)
        };
        CookieCheck::new(status, source, cookie_count, detail)
    }

    /// Version reported by the binary, or `None` when it cannot be run.
    pub async fn version(&self) -> Option<String> {
        let mut cmd = Command::new(&self.binary);
        cmd.arg("--version").env("NO_COLOR", "1");
        hide_console(&mut cmd);
        let output = cmd.output().await.ok()?;
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        text.lines()
            .next()
            .map(|line| line.trim().to_string())
            .filter(|line| !line.is_empty())
    }

    /// Ask the binary to update itself with `-U`.
    ///
    /// A burst of failures must not spawn a burst of updater processes, so
    /// the first caller checks and the rest reuse that result for a short
    /// window. Pass `force` for the manual Settings button, which should
    /// always ask the network. On Windows the updater cannot replace an
    /// executable another download is still using; that error is returned
    /// to the caller, which keeps the original download failure.
    pub async fn self_update(&self, force: bool) -> Result<UpdateOutcome> {
        const REUSE_WINDOW: Duration = Duration::from_secs(600);

        let _guard = self.update_lock.lock().await;
        if !force {
            if let Some((checked_at, changed, version)) = self.last_update.lock().clone() {
                if checked_at.elapsed() < REUSE_WINDOW {
                    return Ok(UpdateOutcome {
                        version,
                        message: "yt-dlp was checked recently.".to_string(),
                        changed,
                    });
                }
            }
        }

        let previous = self.version().await;
        let mut cmd = Command::new(&self.binary);
        cmd.arg("-U").env("NO_COLOR", "1");
        hide_console(&mut cmd);
        let output = cmd.output().await.context("could not run yt-dlp -U")?;

        let mut message = String::new();
        for stream in [&output.stdout, &output.stderr] {
            let text = String::from_utf8_lossy(stream);
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                if !message.is_empty() {
                    message.push('\n');
                }
                message.push_str(trimmed);
            }
        }

        if !output.status.success() {
            if message.is_empty() {
                bail!("yt-dlp could not update itself. If you installed it with a package manager, update it there.");
            }
            bail!(message);
        }

        let version = self.version().await;
        let changed = match (&previous, &version) {
            (Some(before), Some(after)) => before != after,
            // The updater succeeded but the version could not be read, so a
            // retry is the only way to know whether the binary moved.
            _ => true,
        };
        *self.last_update.lock() = Some((Instant::now(), changed, version.clone()));
        Ok(UpdateOutcome {
            version,
            message,
            changed,
        })
    }

    fn base_command(&self) -> Command {
        let mut cmd = Command::new(&self.binary);
        cmd.kill_on_drop(true);
        cmd.stdin(Stdio::null());
        hide_console(&mut cmd);
        cmd.env("NO_COLOR", "1");
        // yt-dlp is Python and, with its output piped, writes in the Windows
        // console codepage (cp1252). "MÖRDA" then arrives as a lone 0xD6 byte
        // that is not valid UTF-8, which used to abort the download. The env
        // vars help on some builds; the explicit flag is what actually works
        // for the frozen yt-dlp.exe.
        cmd.env("PYTHONUTF8", "1");
        cmd.env("PYTHONIOENCODING", "utf-8");
        cmd.arg("--encoding").arg("utf-8");
        if let Some(ffmpeg) = self.ffmpeg.read().as_ref() {
            cmd.arg("--ffmpeg-location").arg(ffmpeg);
        }
        // A file the user picked is more explicit than "whatever the browser
        // has", so it wins when both are configured.
        let cookies = self.cookies.read().clone();
        if let Some(cookies_file) = cookies {
            cmd.arg("--cookies").arg(cookies_file);
        } else if let Some(browser) = self.cookies_browser.read().clone() {
            cmd.arg("--cookies-from-browser").arg(browser);
        }
        if let Some(proxy) = self.proxy.read().as_ref() {
            cmd.arg("--proxy").arg(proxy);
        }
        if let Some((name, path)) = &self.js_runtime {
            cmd.arg("--js-runtimes")
                .arg(format!("{}:{}", name, path.display()));
        }
        cmd
    }

    pub async fn fetch_metadata(&self, url: &str) -> Result<MetadataResult> {
        self.fetch_metadata_cancellable(url, CancellationToken::new())
            .await
    }

    /// Like fetch_metadata, but the lookup can be aborted from the UI.
    /// Dropping the waiting future also drops the child process, because
    /// base_command sets kill_on_drop.
    pub async fn fetch_metadata_cancellable(
        &self,
        url: &str,
        cancel: CancellationToken,
    ) -> Result<MetadataResult> {
        let mut cmd = self.base_command();
        match url_intent(url) {
            // A URL that names one video must not pull in a surrounding
            // playlist (YouTube's watch?v=...&list=... case).
            UrlIntent::Single => {
                cmd.arg("--no-playlist");
            }
            // Known collections, and pages we do not recognise, stay shallow:
            // yt-dlp decides whether the URL is one item or many.
            UrlIntent::Playlist | UrlIntent::Auto => {
                cmd.arg("--flat-playlist");
            }
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd.arg("--dump-single-json").arg("--no-warnings").arg(url);
        let child = cmd.spawn().context("failed to run yt-dlp")?;
        let mut waiting = Box::pin(child.wait_with_output());
        let out = tokio::select! {
            result = &mut waiting => result.context("failed to run yt-dlp")?,
            _ = cancel.cancelled() => bail!("cancelled"),
        };

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            bail!("yt-dlp failed: {}", stderr.trim());
        }

        let stdout = String::from_utf8_lossy(&out.stdout);
        let value: Value =
            serde_json::from_str(stdout.trim()).context("could not parse yt-dlp metadata")?;

        let is_playlist = value
            .get("_type")
            .and_then(|t| t.as_str())
            .map(|t| t == "playlist" || t == "multi_video")
            .unwrap_or(false);

        if is_playlist || value.get("entries").is_some() {
            return Ok(MetadataResult::Playlist(parse_playlist(&value, url)));
        }

        Ok(MetadataResult::Video(Box::new(parse_video(&value, url))))
    }

    pub fn build_args(
        &self,
        url: &str,
        format: &FormatSelection,
        output_path: &Path,
        track: Option<(i64, i64)>,
        limit_rate: Option<&str>,
    ) -> Vec<String> {
        let mut args: Vec<String> = Vec::new();

        if let Some(custom) = &format.custom_format {
            if !custom.trim().is_empty() {
                args.push("-f".into());
                args.push(custom.trim().to_string());
            }
        } else {
            match format.kind {
                MediaKind::Video => {
                    args.push("-f".into());
                    args.push(video_selector(
                        &format.quality,
                        format.container.as_deref(),
                        format.video_codec.as_deref(),
                        format.video_fps.as_deref(),
                    ));
                    if let Some(container) = &format.container {
                        args.push("--merge-output-format".into());
                        args.push(container.clone());
                    }
                }
                MediaKind::Audio => {
                    args.push("-x".into());
                    args.push("--audio-format".into());
                    let audio_format = format
                        .audio_format
                        .clone()
                        .unwrap_or_else(|| "mp3".to_string());
                    args.push(audio_format.clone());

                    // Build one ExtractAudio argument so bitrate, sample rate
                    // and channel layout reach the same postprocessor.
                    let lossless = matches!(audio_format.as_str(), "flac" | "wav" | "alac");
                    let original = audio_format == "best";

                    // A lossy output gains nothing from a lossless source.
                    // Bandcamp, for example, lists FLAC and ALAC next to MP3:
                    // bestaudio would fetch the ~900 kbps lossless stream and
                    // then re-encode it, which is several times the bandwidth
                    // for the same result. The trailing /ba fallback keeps
                    // download working when a site only has lossless audio.
                    if !lossless && !original {
                        args.push("-f".into());
                        args.push("ba[acodec!*=pcm][acodec!*=alac][acodec!*=flac][acodec!*=wav][acodec!*=aiff]/ba/b".into());
                    }

                    let mut postprocessor: Vec<String> = Vec::new();

                    // Only accept a plain kbps number from the UI. Anything else
                    // ("best", empty, junk) means "let yt-dlp/ffmpeg decide".
                    let kbps = format
                        .audio_quality
                        .as_deref()
                        .and_then(|quality| quality.trim().parse::<u32>().ok())
                        .filter(|kbps| (32..=512).contains(kbps));
                    if let Some(kbps) = kbps.filter(|_| !lossless && !original) {
                        postprocessor.push(format!("-b:a {kbps}k"));
                    }
                    // "Original" copies the source stream, so changing the
                    // sample rate or channel layout would force a re-encode.
                    if !original {
                        if let Some(rate) = format
                            .audio_sample_rate
                            .as_deref()
                            .and_then(|rate| rate.trim().parse::<u32>().ok())
                            .filter(|rate| (8000..=192000).contains(rate))
                        {
                            postprocessor.push(format!("-ar {rate}"));
                        }
                        match format.audio_channels.as_deref() {
                            Some("mono") => postprocessor.push("-ac 1".into()),
                            Some("stereo") => postprocessor.push("-ac 2".into()),
                            _ => {}
                        }
                    }
                    if !postprocessor.is_empty() {
                        args.push("--postprocessor-args".into());
                        args.push(format!("ExtractAudio:{}", postprocessor.join(" ")));
                    }
                }
            }
        }

        // Every queued entry is an individual video, even when it came from a
        // playlist, so never let yt-dlp expand it into the full playlist again.
        args.push("--no-playlist".into());

        // yt-dlp maps track_number -> the audio/video "track" tag, which keeps
        // playlist order when files are imported into a music player.
        if let Some((index, total)) = track {
            args.push("--parse-metadata".into());
            args.push(format!("{}/{}:track_number", index, total));
        }

        if format.write_subtitles {
            args.push("--write-subs".into());
            args.push("--write-auto-subs".into());
            if !format.subtitle_langs.is_empty() {
                args.push("--sub-langs".into());
                args.push(format.subtitle_langs.join(","));
            }
            args.push("--convert-subs".into());
            args.push(
                format
                    .subtitle_format
                    .clone()
                    .unwrap_or_else(|| "srt".to_string()),
            );
            if format.embed_subtitles.unwrap_or(false) && supports_embedded_subtitles(format) {
                args.push("--embed-subs".into());
            }
        }
        if format.write_thumbnail {
            args.push("--write-thumbnail".into());
        }
        if format.embed_metadata {
            args.push("--embed-metadata".into());
        }
        if format.embed_chapters.unwrap_or(true) {
            args.push("--embed-chapters".into());
        }
        // Cover art is only supported by some containers. Asking for it on
        // WAV/WebM/Opus can make an otherwise fine download fail.
        if format.embed_thumbnail.unwrap_or(true) && supports_embedded_thumbnail(format) {
            args.push("--embed-thumbnail".into());
        }
        if format.sponsorblock {
            let categories: Vec<&str> = format
                .sponsorblock_categories
                .as_deref()
                .unwrap_or(&[])
                .iter()
                .map(String::as_str)
                .filter(|category| SPONSORBLOCK_CATEGORIES.contains(category))
                .collect();
            args.push("--sponsorblock-remove".into());
            if categories.is_empty() {
                args.push("sponsor".into());
            } else {
                args.push(categories.join(","));
            }
        }
        if let (Some(start), Some(end)) = (&format.clip_start, &format.clip_end) {
            args.push("--download-sections".into());
            args.push(format!("*{}-{}", start, end));
        }
        if let Some(rate) = limit_rate {
            if !rate.trim().is_empty() {
                args.push("--limit-rate".into());
                args.push(rate.trim().to_string());
            }
        }

        args.push("--continue".into());
        args.push("--no-overwrites".into());
        args.push("--newline".into());
        args.push("--progress".into());
        args.push("--no-colors".into());
        args.push("--output".into());
        args.push(output_path.to_string_lossy().to_string());
        args.push("--".into());
        args.push(url.to_string());
        args
    }

    // The event sink and cancellation token are part of the process contract;
    // grouping them into a struct would only move the argument list.
    #[allow(clippy::too_many_arguments)]
    pub async fn run(
        &self,
        id: &str,
        url: &str,
        format: &FormatSelection,
        output_path: &Path,
        track: Option<(i64, i64)>,
        limit_rate: Option<&str>,
        tx: &UnboundedSender<DownloadEvent>,
        cancel: CancellationToken,
    ) -> Result<PathBuf> {
        let args = self.build_args(url, format, output_path, track, limit_rate);
        let mut cmd = self.base_command();
        cmd.args(&args);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());

        let mut child = cmd.spawn().context("failed to spawn yt-dlp")?;
        let _ = tx.send(DownloadEvent::Started {
            id: id.to_string(),
            total_size: None,
        });
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("missing yt-dlp stdout"))?;
        let mut reader = BufReader::new(stdout);
        let mut buffer: Vec<u8> = Vec::new();

        // yt-dlp prints warnings and the actual ERROR line on stderr, so drain
        // it into the same log the queue row shows. Leaving the pipe unread
        // would also stall the process once the OS buffer fills up.
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| anyhow!("missing yt-dlp stderr"))?;
        let stderr_log = Arc::new(parking_lot::Mutex::new(String::new()));
        let stderr_events = tx.clone();
        let stderr_sink = stderr_log.clone();
        let stderr_id = id.to_string();
        let stderr_task = tokio::spawn(async move {
            let mut reader = BufReader::new(stderr);
            let mut buffer: Vec<u8> = Vec::new();
            while let Ok(Some(line)) = read_line_lossy(&mut reader, &mut buffer).await {
                stderr_sink.lock().push_str(&format!("{line}\n"));
                let _ = stderr_events.send(DownloadEvent::Log {
                    id: stderr_id.clone(),
                    line,
                });
            }
        });

        let mut last_stdout_line: Option<String> = None;
        let mut total_size: Option<i64> = None;

        loop {
            tokio::select! {
                line = read_line_lossy(&mut reader, &mut buffer) => {
                    match line {
                        Ok(Some(line)) => {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() {
                                last_stdout_line = Some(trimmed.to_string());
                            }
                            let _ = tx.send(DownloadEvent::Log { id: id.to_string(), line: line.clone() });
                            if let Some(p) = parse_progress(&line) {
                                let total = p.total.or(total_size);
                                if total_size.is_none() {
                                    total_size = p.total;
                                }
                                let downloaded = total
                                    .map(|size| ((size as f64) * (p.fraction / 100.0)) as i64);
                                let _ = tx.send(DownloadEvent::Progress {
                                    id: id.to_string(),
                                    fraction: p.fraction,
                                    speed: p.speed,
                                    eta: p.eta,
                                    downloaded,
                                    total,
                                });
                            }
                        }
                        Ok(None) => break,
                        Err(err) => bail!("failed reading yt-dlp output: {}", err),
                    }
                }
                _ = cancel.cancelled() => {
                    let _ = child.kill().await;
                    bail!("cancelled");
                }
            }
        }

        let _ = stderr_task.await;

        let status = child.wait().await?;
        if !status.success() {
            // Prefer the concise stderr ERROR line; the full output is already
            // in the raw log shown next to the failure.
            let stderr_text = stderr_log.lock().clone();
            let detail = last_error_line(&stderr_text)
                .or_else(|| last_non_empty_line(&stderr_text))
                .or_else(|| last_stdout_line.clone())
                .unwrap_or_else(|| format!("yt-dlp exited with {status}"));
            bail!(detail);
        }

        find_output(output_path)
    }
}

/// Read one line of child output, decoding it lossily.
///
/// yt-dlp normally writes UTF-8, but a title encoded in another codepage (or
/// any stray byte from a helper process) must not abort an otherwise healthy
/// download, so invalid sequences become U+FFFD instead of an error.
async fn read_line_lossy<R>(reader: &mut R, buffer: &mut Vec<u8>) -> std::io::Result<Option<String>>
where
    R: tokio::io::AsyncBufRead + Unpin,
{
    buffer.clear();
    if reader.read_until(b'\n', buffer).await? == 0 {
        return Ok(None);
    }
    while buffer.last() == Some(&b'\n') || buffer.last() == Some(&b'\r') {
        buffer.pop();
    }
    Ok(Some(String::from_utf8_lossy(buffer).into_owned()))
}

fn last_error_line(text: &str) -> Option<String> {
    text.lines()
        .rev()
        .map(str::trim)
        .find(|line| line.starts_with("ERROR:") || line.starts_with("yt-dlp: error:"))
        .map(str::to_string)
}

/// Turn yt-dlp's cookie-probe output into a code the Settings page can
/// translate and act on. Keep these strings stable: the UI switches on them.
pub(crate) fn cookie_probe_status(text: &str) -> &'static str {
    let lower = text.to_ascii_lowercase();
    if lower.contains("could not copy") && lower.contains("cookie database") {
        "locked"
    } else if lower.contains("failed to decrypt")
        || lower.contains("dpapi")
        || lower.contains("keychain")
    {
        "decrypt"
    } else if lower.contains("unsupported browser") {
        "unsupported_browser"
    } else if lower.contains("unsupported platform") {
        "unsupported_platform"
    } else if lower.contains("does not look like a netscape") {
        "invalid"
    } else if lower.contains("could not find") && lower.contains("cookies database") {
        "unavailable"
    } else if lower.contains("error")
        && lower.contains("cookie")
        && !lower.contains("unable to download webpage")
    {
        "failed"
    } else {
        "ok"
    }
}

fn cookie_count(text: &str) -> Option<u64> {
    static CELL: OnceLock<Regex> = OnceLock::new();
    let re = CELL.get_or_init(|| Regex::new(r"(?i)extracted\s+(\d+)\s+cookies?").unwrap());
    re.captures(text)
        .and_then(|captures| captures.get(1))
        .and_then(|value| value.as_str().parse().ok())
}

/// The first line worth showing verbatim: yt-dlp's message names the missing
/// profile path or the exact decryption problem.
fn cookie_error_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| {
            let lower = line.to_ascii_lowercase();
            lower.contains("error")
                && (lower.contains("cookie")
                    || lower.contains("netscape")
                    || lower.contains("unsupported platform"))
        })
        .map(|line| line.trim_start_matches("ERROR: ").to_string())
}

/// YouTube's bot wall, raised after too many requests from one address.
///
/// This is a rate limit, not a property of the video. The app cools the queue
/// down and retries instead of treating it as a broken link; cookies or a
/// different network lift it immediately.
pub(crate) fn is_bot_check_error(message: &str) -> bool {
    let message = message.to_ascii_lowercase().replace('’', "'");
    message.contains("sign in to confirm you're not a bot")
        || message.contains("sign in to confirm you are not a bot")
}

/// YouTube's explicit session rate limit, raised after a burst of requests.
/// Unlike the bot wall it usually clears within an hour, so the queue waits a
/// full hour before its one automatic retry. Importing cookies or setting a
/// proxy still releases the hold immediately.
pub(crate) fn is_youtube_session_rate_limit_error(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    message.contains("rate-limited by youtube")
        || message.contains("current session has been rate-limited")
        || message.contains("http error 429")
        || message.contains("too many requests")
}

/// Any YouTube throttle that should pause YouTube starts and retry once: the
/// bot wall or the explicit session rate limit.
pub(crate) fn is_youtube_rate_limit_error(message: &str) -> bool {
    is_bot_check_error(message) || is_youtube_session_rate_limit_error(message)
}

/// Whether a URL belongs to YouTube, and should therefore be paced after a
/// bot check. Uses the parsed host so a search query that merely contains
/// "youtube.com" is not mistaken for a YouTube download.
pub(crate) fn is_youtube_url(url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(url.trim()) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    host == "youtu.be"
        || host == "youtube.com"
        || host.ends_with(".youtube.com")
        || host == "youtube-nocookie.com"
        || host.ends_with(".youtube-nocookie.com")
}

/// Failures worth one automatic retry: the source throttled us, the network
/// blipped, or a fragment failed mid-transfer. Permanent problems (private,
/// removed, unavailable video) are not retried.
pub(crate) fn is_transient_error(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    [
        "429",
        "too many requests",
        "timed out",
        "timeout",
        "connection reset",
        "connection aborted",
        "connection refused",
        "temporary failure",
        "service unavailable",
        "bad gateway",
        "gateway timeout",
        "http error 50",
        "incompleteread",
        "giving up after",
    ]
    .iter()
    .any(|needle| message.contains(needle))
}

/// Failures that usually mean the extractor is older than the site.
///
/// These are not retried blindly: the caller asks yt-dlp to update itself and
/// retries only when the binary actually changed. Keep the list specific to
/// extraction and player failures so a private or removed video does not
/// trigger an update.
pub(crate) fn is_engine_stale_error(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    [
        "unable to extract",
        "nsig extraction failed",
        "failed to extract any player response",
        "no video formats found",
        "requested format is not available",
    ]
    .iter()
    .any(|needle| message.contains(needle))
}

fn last_non_empty_line(text: &str) -> Option<String> {
    text.lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

const SPONSORBLOCK_CATEGORIES: [&str; 8] = [
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "preview",
    "music_offtopic",
    "filler",
];

fn supports_embedded_subtitles(format: &FormatSelection) -> bool {
    if format
        .custom_format
        .as_ref()
        .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }
    format.kind == MediaKind::Video
        && matches!(
            format.container.as_deref(),
            Some("mp4") | Some("mkv") | Some("mov")
        )
}

fn supports_embedded_thumbnail(format: &FormatSelection) -> bool {
    if format
        .custom_format
        .as_ref()
        .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }
    match format.kind {
        MediaKind::Audio => matches!(
            format.audio_format.as_deref(),
            Some("mp3") | Some("m4a") | Some("flac") | Some("opus") | Some("vorbis")
        ),
        MediaKind::Video => matches!(
            format.container.as_deref(),
            Some("mp4") | Some("mkv") | Some("mov")
        ),
    }
}

fn video_selector(
    quality: &str,
    container: Option<&str>,
    codec: Option<&str>,
    fps: Option<&str>,
) -> String {
    // MP4/MOV are the compatibility containers: prefer H.264 video and AAC
    // audio, which play on virtually every device. Other containers keep
    // whatever YouTube offers (AV1/VP9 + Opus). The trailing /b fallbacks
    // still download when the requested stream does not exist.
    let compatible = matches!(container, Some("mp4") | Some("mov") | Some("avi"));
    // Not every codec fits every container. Fall back to Auto rather than let
    // the merge fail: WebM is VP8/VP9/AV1, MOV is H.264/H.265, AVI is H.264.
    let codec = match (container, codec.unwrap_or("auto")) {
        (Some("webm"), "h264" | "h265") => "auto",
        (Some("mov"), "vp9" | "av1") => "auto",
        (Some("avi"), "h265" | "vp9" | "av1") => "auto",
        (_, codec) => codec,
    };
    let codec_filter = match codec {
        "h264" => "[vcodec^=avc1]",
        "h265" => "[vcodec~='^(hev1|hvc1)']",
        "vp9" => "[vcodec~='^vp0?9']",
        "av1" => "[vcodec^=av01]",
        _ if compatible => "[vcodec^=avc1]",
        _ => "",
    };
    let audio_filter = if compatible { "[acodec^=mp4a]" } else { "" };
    let height = if quality == "best" {
        String::new()
    } else {
        format!("[height<={quality}]")
    };
    let frame_rate = match fps {
        Some(fps) if fps != "auto" && !fps.is_empty() => format!("[fps<={fps}]"),
        _ => String::new(),
    };

    let video = format!("bv*{codec_filter}{height}{frame_rate}");
    let audio = format!("ba{audio_filter}");
    let fallback = format!("b{height}");
    if codec == "auto" && compatible {
        format!("{video}+{audio}/bv*{height}{frame_rate}+ba/{fallback}")
    } else {
        format!("{video}+{audio}/{fallback}")
    }
}

fn find_output(base: &Path) -> Result<PathBuf> {
    if base.exists() {
        return Ok(base.to_path_buf());
    }
    let parent = base
        .parent()
        .ok_or_else(|| anyhow!("output path has no parent"))?;
    let stem = base
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let expected_ext = base.extension().map(|s| s.to_string_lossy().to_lowercase());
    // yt-dlp writes thumbnails, subtitles and info files next to the media.
    // Never mistake one of those for the downloaded track.
    let sidecars = [
        "vtt",
        "srt",
        "ass",
        "lrc",
        "webp",
        "jpg",
        "jpeg",
        "png",
        "json",
        "description",
        "part",
        "ytdl",
        "temp",
    ];

    let mut candidates: Vec<PathBuf> = std::fs::read_dir(parent)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            if !path.is_file() {
                return false;
            }
            let path_stem = path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            if path_stem != stem {
                return false;
            }
            let ext = path
                .extension()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            !sidecars.contains(&ext.as_str())
        })
        .collect();

    if let Some(expected) = &expected_ext {
        let matching: Vec<PathBuf> = candidates
            .iter()
            .filter(|path| {
                path.extension()
                    .map(|s| s.to_string_lossy().to_lowercase())
                    .as_deref()
                    == Some(expected.as_str())
            })
            .cloned()
            .collect();
        if !matching.is_empty() {
            candidates = matching;
        }
    }

    candidates.sort_by_key(|p| p.metadata().and_then(|m| m.modified()).ok());
    candidates
        .into_iter()
        .last()
        .ok_or_else(|| anyhow!("output file not found"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UrlIntent {
    /// The URL names one video, even if it also carries playlist parameters.
    Single,
    /// The URL names a known collection, channel or set.
    Playlist,
    /// Unknown site or page shape: let yt-dlp decide from its metadata.
    Auto,
}

/// Decide how much of a URL to resolve before showing it. Known single-video
/// shapes keep "watch?v=...&list=..." a single download. Known collection
/// shapes are fetched flat. Everything else is left to yt-dlp rather than
/// being guessed from a YouTube-only URL pattern.
fn url_intent(url: &str) -> UrlIntent {
    let lower = url.trim().to_lowercase();
    if lower.is_empty() {
        return UrlIntent::Auto;
    }

    if ["watch?v=", "youtu.be/", "/shorts/", "/embed/"]
        .iter()
        .any(|part| lower.contains(part))
    {
        return UrlIntent::Single;
    }

    if [
        "list=",
        "/playlist",
        "/sets/",
        "/albums/",
        "/album/",
        "/showcase/",
        "/collections/",
        "/series/",
        "/channel/",
        "/user/",
        "/@",
    ]
    .iter()
    .any(|part| lower.contains(part))
    {
        return UrlIntent::Playlist;
    }

    UrlIntent::Auto
}

fn is_http_url(value: &str) -> bool {
    value.starts_with("http://") || value.starts_with("https://")
}

/// Derive a readable title from the page URL when an entry carries none.
/// Some extractors return transparent entries with only an id and URL when a
/// collection is listed flat, which would otherwise surface as a bare number.
fn title_from_url(url: &str) -> Option<String> {
    let path = url.split(['?', '#']).next()?.trim_end_matches('/');
    let slug = path.rsplit('/').next()?;
    if slug.is_empty() || slug == "watch" || slug.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let words = slug.replace(['-', '_'], " ");
    let words = words.trim();
    if words.is_empty() {
        return None;
    }
    let mut chars = words.chars();
    let first = chars.next()?.to_uppercase().collect::<String>();
    Some(format!("{first}{}", chars.as_str()))
}

/// Prefer the page URL over the media URL. Some extractors put a signed,
/// expiring CDN link in "url" when listing a playlist flat; "webpage_url"
/// stays a link the downloader can resolve again later.
fn entry_url(entry: &Value) -> Option<String> {
    for key in ["webpage_url", "original_url", "url"] {
        if let Some(url) = opt_str(entry, key).filter(|url| is_http_url(url)) {
            return Some(url);
        }
    }

    // YouTube flat entries normally carry the full watch URL in "url", but
    // some extractor versions only return the bare video id.
    let id = opt_str(entry, "id").filter(|id| !id.is_empty())?;
    let ie_key = opt_str(entry, "ie_key").unwrap_or_default().to_lowercase();
    ie_key
        .contains("youtube")
        .then(|| format!("https://www.youtube.com/watch?v={id}"))
}

fn playlist_thumbnail(entry: &Value) -> Option<String> {
    opt_str(entry, "thumbnail").or_else(|| {
        entry
            .get("thumbnails")
            .and_then(|t| t.as_array())
            .and_then(|list| list.last())
            .and_then(|thumb| opt_str(thumb, "url"))
    })
}
fn parse_video(value: &Value, source_url: &str) -> MediaInfo {
    let formats = value
        .get("formats")
        .and_then(|f| f.as_array())
        .map(|arr| arr.iter().map(parse_format).collect())
        .unwrap_or_default();

    let mut subtitles: Vec<SubtitleTrack> = Vec::new();
    if let Some(map) = value.get("subtitles").and_then(|s| s.as_object()) {
        for (lang, list) in map {
            if let Some(arr) = list.as_array() {
                for item in arr {
                    subtitles.push(SubtitleTrack {
                        lang: lang.clone(),
                        name: item.get("name").and_then(|n| n.as_str()).map(String::from),
                        ext: item
                            .get("ext")
                            .and_then(|e| e.as_str())
                            .unwrap_or("vtt")
                            .to_string(),
                        auto_generated: false,
                    });
                }
            }
        }
    }

    MediaInfo {
        id: str_field(value, "id"),
        title: str_field(value, "title"),
        // Never invent a YouTube link for another site: the URL the user
        // pasted is the honest fallback.
        webpage_url: opt_str(value, "webpage_url")
            .or_else(|| opt_str(value, "original_url"))
            .unwrap_or_else(|| source_url.to_string()),
        uploader: opt_str(value, "uploader"),
        channel: opt_str(value, "channel"),
        duration: value.get("duration").and_then(|d| d.as_f64()),
        thumbnail: opt_str(value, "thumbnail"),
        upload_date: opt_str(value, "upload_date"),
        view_count: value.get("view_count").and_then(|v| v.as_i64()),
        description: opt_str(value, "description"),
        is_live: value
            .get("is_live")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        availability: opt_str(value, "availability"),
        formats,
        subtitles,
        playlist_title: opt_str(value, "playlist_title"),
        playlist_index: value.get("playlist_index").and_then(|v| v.as_i64()),
        playlist_count: value.get("playlist_count").and_then(|v| v.as_i64()),
    }
}

fn parse_playlist(value: &Value, requested_url: &str) -> PlaylistInfo {
    let items: Vec<PlaylistItem> = value
        .get("entries")
        .and_then(|e| e.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|entry| {
                    let webpage_url = entry_url(entry)?;
                    let id = opt_str(entry, "id").unwrap_or_else(|| webpage_url.clone());
                    Some((id, webpage_url, entry))
                })
                .enumerate()
                .map(|(i, (id, webpage_url, entry))| PlaylistItem {
                    id: id.clone(),
                    title: opt_str(entry, "title")
                        .filter(|title| !title.trim().is_empty())
                        .or_else(|| title_from_url(&webpage_url))
                        .unwrap_or_else(|| id.clone()),
                    webpage_url,
                    duration: entry.get("duration").and_then(|d| d.as_f64()),
                    thumbnail: playlist_thumbnail(entry),
                    uploader: opt_str(entry, "uploader"),
                    index: entry
                        .get("playlist_index")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(i as i64 + 1),
                })
                .collect()
        })
        .unwrap_or_default();

    PlaylistInfo {
        id: str_field(value, "id"),
        title: opt_str(value, "title").unwrap_or_else(|| "Playlist".to_string()),
        uploader: opt_str(value, "uploader"),
        item_count: value
            .get("playlist_count")
            .and_then(|v| v.as_i64())
            .unwrap_or(items.len() as i64),
        items,
        source_url: opt_str(value, "webpage_url")
            .or_else(|| opt_str(value, "original_url"))
            .filter(|url| is_http_url(url))
            .unwrap_or_else(|| requested_url.to_string()),
    }
}

fn parse_format(value: &Value) -> FormatInfo {
    let vcodec = opt_str(value, "vcodec").unwrap_or_else(|| "none".to_string());
    let acodec = opt_str(value, "acodec").unwrap_or_else(|| "none".to_string());
    let has_video = vcodec != "none" && !vcodec.is_empty();
    let has_audio = acodec != "none" && !acodec.is_empty();
    let kind = match (has_video, has_audio) {
        (true, true) => FormatKind::VideoAudio,
        (true, false) => FormatKind::Video,
        (false, true) => FormatKind::Audio,
        (false, false) => FormatKind::Video,
    };
    let height = value.get("height").and_then(|h| h.as_i64());
    let quality = opt_str(value, "format_note")
        .or_else(|| height.map(|h| format!("{}p", h)))
        .unwrap_or_default();

    FormatInfo {
        format_id: str_field(value, "format_id"),
        ext: str_field(value, "ext"),
        resolution: opt_str(value, "resolution"),
        width: value.get("width").and_then(|w| w.as_i64()),
        height,
        fps: value.get("fps").and_then(|f| f.as_f64()),
        vcodec: Some(vcodec),
        acodec: Some(acodec),
        abr: value.get("abr").and_then(|a| a.as_f64()),
        filesize: value.get("filesize").and_then(|f| f.as_i64()),
        filesize_approx: value.get("filesize_approx").and_then(|f| f.as_i64()),
        quality,
        kind,
    }
}

fn str_field(value: &Value, key: &str) -> String {
    opt_str(value, key).unwrap_or_default()
}

fn opt_str(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{FormatSelection, MediaKind};
    use serde_json::json;

    fn ytdlp() -> YtDlp {
        YtDlp::new(PathBuf::from("yt-dlp"), None, None, None, None, None)
    }

    fn video_format() -> FormatSelection {
        FormatSelection::default()
    }

    #[test]
    fn output_is_forced_to_utf8() {
        let command = ytdlp().base_command();
        let args: Vec<String> = command
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().to_string())
            .collect();
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--encoding" && w[1] == "utf-8"));
    }

    #[test]
    fn cookies_file_is_passed_to_every_command() {
        let ytdlp = ytdlp();
        ytdlp.set_cookies(Some("C:\\Users\\me\\cookies.txt".into()), None);
        let command = ytdlp.base_command();
        let args: Vec<String> = command
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().to_string())
            .collect();
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--cookies" && w[1].ends_with("cookies.txt")));

        // An empty value means "not configured" and must not reach yt-dlp.
        ytdlp.set_cookies(Some("  ".into()), None);
        let command = ytdlp.base_command();
        assert!(!command.as_std().get_args().any(|arg| arg == "--cookies"));
    }

    #[test]
    fn cookies_can_come_straight_from_a_browser() {
        let ytdlp = ytdlp();
        ytdlp.set_cookies(None, Some("firefox".into()));
        let command = ytdlp.base_command();
        let args: Vec<String> = command
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().to_string())
            .collect();
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--cookies-from-browser" && w[1] == "firefox"));
        assert!(!args.iter().any(|arg| arg == "--cookies"));

        // A file the user picked wins over "whatever the browser has".
        ytdlp.set_cookies(Some("C:\\keys\\cookies.txt".into()), Some("chrome".into()));
        let args: Vec<String> = ytdlp
            .base_command()
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().to_string())
            .collect();
        assert!(args.iter().any(|arg| arg == "--cookies"));
        assert!(!args.iter().any(|arg| arg == "--cookies-from-browser"));
    }

    #[test]
    fn browser_names_are_normalised_but_profiles_are_not() {
        assert_eq!(
            normalize_browser(Some(" Chrome ".into())),
            Some("chrome".into())
        );
        assert_eq!(
            normalize_browser(Some("chrome:Profile 1".into())),
            Some("chrome:Profile 1".into())
        );
        assert_eq!(normalize_browser(Some("   ".into())), None);
        assert_eq!(normalize_browser(None), None);
    }

    #[test]
    fn cookie_probe_recognises_actionable_failures() {
        assert_eq!(
            cookie_probe_status(
                "ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271"
            ),
            "locked"
        );
        assert_eq!(
            cookie_probe_status("ERROR: Failed to decrypt with DPAPI. See https://github.com/yt-dlp/yt-dlp/issues/10927"),
            "decrypt"
        );
        assert_eq!(
            cookie_probe_status(
                "yt-dlp.exe: error: unsupported browser specified for cookies: \"nope\"."
            ),
            "unsupported_browser"
        );
        assert_eq!(
            cookie_probe_status(
                "ERROR: could not find brave cookies database in \"C:\\\\Users\\\\me\\\\Brave\""
            ),
            "unavailable"
        );
        assert_eq!(
            cookie_probe_status(
                "ERROR: 'C:\\\\cookies.txt' does not look like a Netscape format cookies file"
            ),
            "invalid"
        );
        assert_eq!(
            cookie_probe_status("ERROR: unsupported platform: win32"),
            "unsupported_platform"
        );
        // The probe's own URL always fails after cookies load; that failure is
        // not a cookie problem, even when the URL or the delivered line happens
        // to contain the word "cookie".
        assert_eq!(
            cookie_probe_status("ERROR: [generic] nonexistent: Unable to download webpage"),
            "ok"
        );
        assert_eq!(
            cookie_probe_status(
                "ERROR: [generic] nonexistent-cookie-probe: Unable to download webpage: [WinError 2] The system cannot find the file specified: '\\\\nonexistent-cookie-probe' (caused by TransportError(\"[WinError 2] The system cannot find the file specified\"))"
            ),
            "ok"
        );
        assert!(!COOKIE_PROBE_URL.to_ascii_lowercase().contains("cookie"));
    }

    #[test]
    fn cookie_probe_reads_counts_and_keeps_the_useful_line() {
        let loaded = "Extracting cookies from firefox\nExtracted 89 cookies from firefox";
        assert_eq!(cookie_count(loaded), Some(89));
        assert_eq!(cookie_count("no cookies here"), None);

        let detail = cookie_error_line(
            "ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271",
        )
        .unwrap();
        assert!(detail.starts_with("Could not copy"));
        assert!(!detail.starts_with("ERROR:"));
    }

    #[tokio::test]
    async fn cookie_test_reports_missing_file_and_missing_source() {
        let check = ytdlp()
            .check_cookie_source(
                Some("definitely-not-a-real-cookies-file-oc.txt".into()),
                None,
            )
            .await;
        assert_eq!(check.status, "missing");
        assert_eq!(check.source, "file");

        let check = ytdlp().check_cookie_source(None, None).await;
        assert_eq!(check.status, "none");
        assert_eq!(check.source, "none");
    }

    #[test]
    fn video_args_keep_playlist_order_and_single_video() {
        let args = ytdlp().build_args(
            "https://example.com/watch?v=x",
            &video_format(),
            Path::new("out.mp4"),
            Some((3, 10)),
            Some("4M"),
        );
        assert!(args.contains(&"--no-playlist".to_string()));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--parse-metadata" && w[1] == "3/10:track_number"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--limit-rate" && w[1] == "4M"));
        assert!(args.contains(&"out.mp4".to_string()));
    }

    #[test]
    fn mp4_prefers_compatible_codecs() {
        let args = ytdlp().build_args("u", &video_format(), Path::new("out.mp4"), None, None);
        let selector = args
            .windows(2)
            .find(|w| w[0] == "-f")
            .map(|w| w[1].clone())
            .expect("format selector");
        assert_eq!(selector, "bv*[vcodec^=avc1]+ba[acodec^=mp4a]/bv*+ba/b");

        let mut mkv = video_format();
        mkv.container = Some("mkv".into());
        let args = ytdlp().build_args("u", &mkv, Path::new("out.mkv"), None, None);
        let selector = args
            .windows(2)
            .find(|w| w[0] == "-f")
            .map(|w| w[1].clone())
            .expect("format selector");
        assert_eq!(selector, "bv*+ba/b");
    }

    #[test]
    fn lossy_audio_avoids_a_lossless_source() {
        let mut format = video_format();
        format.kind = MediaKind::Audio;
        format.audio_format = Some("mp3".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.mp3"), None, None);
        let selector = args
            .windows(2)
            .find(|w| w[0] == "-f")
            .map(|w| w[1].clone())
            .expect("format selector");
        assert_eq!(
            selector,
            "ba[acodec!*=pcm][acodec!*=alac][acodec!*=flac][acodec!*=wav][acodec!*=aiff]/ba/b"
        );
    }

    #[test]
    fn lossless_and_original_audio_keep_whatever_the_site_offers() {
        for audio_format in ["flac", "best"] {
            let mut format = video_format();
            format.kind = MediaKind::Audio;
            format.audio_format = Some(audio_format.into());
            let args = ytdlp().build_args("u", &format, Path::new("out.flac"), None, None);
            assert!(
                !args.iter().any(|arg| arg == "-f"),
                "{audio_format} should not force a source selector"
            );
        }
    }

    #[test]
    fn audio_args_set_bitrate_and_track() {
        let mut format = video_format();
        format.kind = MediaKind::Audio;
        format.audio_format = Some("mp3".into());
        format.audio_quality = Some("192".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.mp3"), Some((2, 5)), None);
        assert!(args.contains(&"-x".to_string()));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--audio-format" && w[1] == "mp3"));
        assert!(args
            .windows(2)
            .any(|w| { w[0] == "--postprocessor-args" && w[1] == "ExtractAudio:-b:a 192k" }));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--parse-metadata" && w[1] == "2/5:track_number"));
    }

    #[test]
    fn lossless_audio_ignores_bitrate() {
        let mut format = video_format();
        format.kind = MediaKind::Audio;
        format.audio_format = Some("flac".into());
        format.audio_quality = Some("320".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.flac"), None, None);
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--audio-format" && w[1] == "flac"));
        assert!(!args.iter().any(|a| a == "--postprocessor-args"));
    }

    #[test]
    fn video_codec_and_frame_rate_filters() {
        let mut format = video_format();
        format.container = Some("mkv".into());
        format.quality = "1080".into();
        format.video_codec = Some("av1".into());
        format.video_fps = Some("60".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.mkv"), None, None);
        let selector = args
            .windows(2)
            .find(|w| w[0] == "-f")
            .map(|w| w[1].clone())
            .expect("format selector");
        assert_eq!(
            selector,
            "bv*[vcodec^=av01][height<=1080][fps<=60]+ba/b[height<=1080]"
        );
    }

    #[test]
    fn a_specific_codec_still_prefers_mp4_audio() {
        let mut format = video_format();
        format.video_codec = Some("h265".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.mp4"), None, None);
        let selector = args
            .windows(2)
            .find(|w| w[0] == "-f")
            .map(|w| w[1].clone())
            .expect("format selector");
        assert_eq!(selector, "bv*[vcodec~='^(hev1|hvc1)']+ba[acodec^=mp4a]/b");
    }

    #[test]
    fn webm_falls_back_from_an_incompatible_codec() {
        let mut format = video_format();
        format.container = Some("webm".into());
        format.video_codec = Some("h264".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.webm"), None, None);
        let selector = args
            .windows(2)
            .find(|w| w[0] == "-f")
            .map(|w| w[1].clone())
            .expect("format selector");
        assert_eq!(selector, "bv*+ba/b");
    }

    #[test]
    fn audio_postprocessor_combines_all_quality_options() {
        let mut format = video_format();
        format.kind = MediaKind::Audio;
        format.audio_format = Some("opus".into());
        format.audio_quality = Some("160".into());
        format.audio_sample_rate = Some("48000".into());
        format.audio_channels = Some("stereo".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.opus"), None, None);
        assert!(args.windows(2).any(|w| {
            w[0] == "--postprocessor-args" && w[1] == "ExtractAudio:-b:a 160k -ar 48000 -ac 2"
        }));
    }

    #[test]
    fn original_audio_is_extracted_without_a_bitrate() {
        let mut format = video_format();
        format.kind = MediaKind::Audio;
        format.audio_format = Some("best".into());
        format.audio_quality = Some("320".into());
        format.audio_sample_rate = Some("48000".into());
        format.audio_channels = Some("mono".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.m4a"), None, None);
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--audio-format" && w[1] == "best"));
        assert!(!args.iter().any(|arg| arg == "--postprocessor-args"));
    }

    #[test]
    fn subtitles_use_the_selected_format_and_can_be_embedded() {
        let mut format = video_format();
        format.write_subtitles = true;
        format.subtitle_langs = vec!["en".into()];
        format.subtitle_format = Some("vtt".into());
        format.embed_subtitles = Some(true);
        let args = ytdlp().build_args("u", &format, Path::new("out.mp4"), None, None);
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--convert-subs" && w[1] == "vtt"));
        assert!(args.iter().any(|arg| arg == "--embed-subs"));

        format.container = Some("webm".into());
        let args = ytdlp().build_args("u", &format, Path::new("out.webm"), None, None);
        assert!(!args.iter().any(|arg| arg == "--embed-subs"));
    }

    #[test]
    fn sponsorblock_removes_only_known_categories() {
        let mut format = video_format();
        format.sponsorblock = true;
        format.sponsorblock_categories = Some(vec![
            "sponsor".into(),
            "selfpromo".into(),
            "not-a-category".into(),
        ]);
        let args = ytdlp().build_args("u", &format, Path::new("out.mp4"), None, None);
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--sponsorblock-remove" && w[1] == "sponsor,selfpromo"));
    }

    #[test]
    fn metadata_chapters_and_thumbnail_toggles_are_independent() {
        let mut format = video_format();
        format.embed_metadata = false;
        format.embed_chapters = Some(true);
        format.embed_thumbnail = Some(false);
        let args = ytdlp().build_args("u", &format, Path::new("out.mp4"), None, None);
        assert!(!args.iter().any(|arg| arg == "--embed-metadata"));
        assert!(args.iter().any(|arg| arg == "--embed-chapters"));
        assert!(!args.iter().any(|arg| arg == "--embed-thumbnail"));
    }

    #[test]
    fn no_track_metadata_for_single_videos() {
        let args = ytdlp().build_args("u", &video_format(), Path::new("out.mp4"), None, None);
        assert!(!args.iter().any(|a| a == "--parse-metadata"));
    }

    #[test]
    fn find_output_ignores_sidecars() {
        let dir = std::env::temp_dir().join(format!("md-find-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let media = dir.join("Title.mp4");
        std::fs::write(&media, b"media").unwrap();
        std::fs::write(dir.join("Title.webp"), b"thumb").unwrap();
        std::fs::write(dir.join("Title.en.vtt"), b"subs").unwrap();

        // Ask for a container yt-dlp did not produce; it must still pick the
        // media file rather than the thumbnail.
        let found = find_output(&dir.join("Title.mkv")).unwrap();
        assert_eq!(found, media);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_watch_link_stays_a_single_video() {
        assert_eq!(
            url_intent("https://www.youtube.com/watch?v=abc&list=PL123"),
            UrlIntent::Single
        );
        assert_eq!(
            url_intent("https://youtu.be/abc?list=PL123"),
            UrlIntent::Single
        );
    }

    #[test]
    fn known_collections_are_fetched_flat() {
        assert_eq!(
            url_intent("https://www.youtube.com/playlist?list=PL123"),
            UrlIntent::Playlist
        );
        assert_eq!(
            url_intent("https://soundcloud.com/forss/sets/soulhack"),
            UrlIntent::Playlist
        );
        assert_eq!(
            url_intent("https://vimeo.com/album/12345"),
            UrlIntent::Playlist
        );
    }

    #[test]
    fn unknown_pages_are_left_to_ytdlp() {
        assert_eq!(url_intent("https://vimeo.com/76979871"), UrlIntent::Auto);
        assert_eq!(
            url_intent("https://archive.org/details/Popeye_forPresident"),
            UrlIntent::Auto
        );
        assert_eq!(url_intent("   "), UrlIntent::Auto);
    }

    #[test]
    fn playlist_entries_prefer_the_page_over_an_expiring_media_url() {
        let entry = json!({
            "id": "1",
            "url": "https://cdn.example/track.m3u8?expires=1",
            "webpage_url": "https://soundcloud.com/forss/flickermood"
        });
        assert_eq!(
            entry_url(&entry).as_deref(),
            Some("https://soundcloud.com/forss/flickermood")
        );
    }

    #[test]
    fn a_bare_id_only_becomes_a_youtube_url_for_youtube_entries() {
        let youtube = json!({"id": "dQw4w9WgXcQ", "ie_key": "Youtube"});
        assert_eq!(
            entry_url(&youtube).as_deref(),
            Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        );

        let other = json!({"id": "abc", "ie_key": "Soundcloud"});
        assert_eq!(entry_url(&other), None);
    }

    #[test]
    fn flat_entries_without_titles_fall_back_to_the_page_slug() {
        let value = json!({
            "id": "set",
            "title": "Set",
            "entries": [
                {"id": "290", "url": "https://soundcloud.com/forss/city-ports"},
                {"id": "dQw4w9WgXcQ", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}
            ]
        });
        let playlist = parse_playlist(&value, "https://soundcloud.com/forss/sets/port");
        assert_eq!(playlist.items[0].title, "City ports");
        // A watch URL has no usable slug; keep the id rather than "Watch".
        assert_eq!(playlist.items[1].title, "dQw4w9WgXcQ");
    }

    #[test]
    fn slug_titles_match_the_probe_rules() {
        // scripts/probe-site.mjs mirrors these cases so a probe cannot demand
        // a title the app never receives.
        assert_eq!(
            title_from_url("https://site.test/a-b_c/?utm=1").as_deref(),
            Some("A b c")
        );
        assert_eq!(
            title_from_url("https://cdn.test/two.m3u8?expire=123").as_deref(),
            Some("Two.m3u8")
        );
        assert_eq!(title_from_url("https://site.test/track/2024"), None);
        assert_eq!(title_from_url("/"), None);
        assert_eq!(title_from_url(""), None);
    }

    #[test]
    fn playlist_entries_without_a_resolvable_url_are_skipped() {
        let value = json!({
            "id": "set",
            "title": "Set",
            "entries": [
                {"id": "1", "title": "A", "webpage_url": "https://example.com/a"},
                {"id": "2", "title": "B", "url": "https://example.com/b"},
                {"id": "3", "title": "C"}
            ]
        });
        let playlist = parse_playlist(&value, "https://example.com/list");
        assert_eq!(playlist.items.len(), 2);
        assert_eq!(playlist.items[0].webpage_url, "https://example.com/a");
        assert_eq!(playlist.items[1].webpage_url, "https://example.com/b");
        assert_eq!(playlist.source_url, "https://example.com/list");
    }

    #[test]
    fn video_metadata_falls_back_to_the_pasted_url() {
        let value = json!({
            "id": "abc",
            "title": "Track",
            "formats": [{
                "format_id": "a",
                "ext": "mp3",
                "vcodec": "none",
                "acodec": "mp3",
                "abr": 160
            }]
        });
        let media = parse_video(&value, "https://soundcloud.com/forss/flickermood");
        assert_eq!(
            media.webpage_url,
            "https://soundcloud.com/forss/flickermood"
        );
    }
}

#[cfg(test)]
mod output_tests {
    use tokio::io::BufReader;

    use super::{last_non_empty_line, read_line_lossy};

    #[test]
    fn classifies_transient_failures() {
        use super::is_transient_error;

        assert!(is_transient_error(
            "ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests"
        ));
        assert!(is_transient_error("ERROR: Read timed out"));
        assert!(is_transient_error(
            "ERROR: HTTP Error 503: Service Unavailable"
        ));
        assert!(!is_transient_error(
            "ERROR: [youtube] abc: Video unavailable"
        ));
        assert!(!is_transient_error(
            "ERROR: Requested format is not available"
        ));
    }

    #[test]
    fn classifies_stale_extractor_failures() {
        use super::is_engine_stale_error;

        assert!(is_engine_stale_error(
            "ERROR: Unable to extract player response; please report this issue"
        ));
        assert!(is_engine_stale_error("ERROR: nsig extraction failed"));
        assert!(is_engine_stale_error("ERROR: No video formats found"));
        assert!(is_engine_stale_error(
            "ERROR: Requested format is not available"
        ));
    }

    #[test]
    fn permanent_failures_do_not_trigger_an_engine_update() {
        use super::is_engine_stale_error;

        assert!(!is_engine_stale_error("ERROR: Private video"));
        assert!(!is_engine_stale_error("ERROR: Video unavailable"));
        assert!(!is_engine_stale_error("ERROR: HTTP Error 404: Not Found"));
        assert!(!is_engine_stale_error("ERROR: Read timed out"));
        // A bot wall is a rate limit, not a stale extractor. Retrying it after
        // an engine update only hammers the same address.
        assert!(!is_engine_stale_error(
            "ERROR: Sign in to confirm you're not a bot"
        ));
    }

    #[test]
    fn recognises_youtube_bot_checks() {
        use super::is_bot_check_error;

        assert!(is_bot_check_error(
            "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot"
        ));
        assert!(is_bot_check_error(
            "ERROR: Sign in to confirm you’re not a bot. This helps protect our community."
        ));
        assert!(is_bot_check_error(
            "ERROR: [youtube] abc: Sign in to confirm you are not a bot"
        ));
        assert!(!is_bot_check_error(
            "ERROR: [youtube] abc: Video unavailable"
        ));
        assert!(!is_bot_check_error("ERROR: Sign in to confirm your age"));
        assert!(!is_bot_check_error(
            "ERROR: HTTP Error 429: Too Many Requests"
        ));
    }

    #[test]
    fn recognises_youtube_session_rate_limits() {
        use super::{
            is_bot_check_error, is_youtube_rate_limit_error, is_youtube_session_rate_limit_error,
        };

        let message = "ERROR: [youtube] aSY4-A4xSbE: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.";
        assert!(is_youtube_session_rate_limit_error(message));
        assert!(is_youtube_rate_limit_error(message));
        assert!(is_youtube_session_rate_limit_error(
            "ERROR: HTTP Error 429: Too Many Requests"
        ));
        assert!(is_youtube_rate_limit_error(
            "ERROR: Sign in to confirm you're not a bot"
        ));
        assert!(!is_bot_check_error(message));
        assert!(!is_youtube_session_rate_limit_error(
            "ERROR: [youtube] abc: Video unavailable"
        ));
        assert!(!is_youtube_session_rate_limit_error(
            "ERROR: Sign in to confirm your age"
        ));
    }

    #[test]
    fn recognises_youtube_urls() {
        use super::is_youtube_url;

        assert!(is_youtube_url(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        ));
        assert!(is_youtube_url("https://youtu.be/dQw4w9WgXcQ"));
        assert!(is_youtube_url("https://music.youtube.com/watch?v=abc"));
        assert!(is_youtube_url("https://www.youtube-nocookie.com/embed/abc"));
        assert!(!is_youtube_url("https://vimeo.com/123"));
        assert!(!is_youtube_url(
            "https://example.com/?next=https://youtube.com/watch?v=abc"
        ));
        assert!(!is_youtube_url("not a url"));
    }

    #[test]
    fn reports_the_last_error_line() {
        assert_eq!(
            last_non_empty_line("WARNING: something\nERROR: Sign in to confirm\n\n").as_deref(),
            Some("ERROR: Sign in to confirm")
        );
        assert_eq!(last_non_empty_line("  \n\n"), None);
    }

    #[tokio::test]
    async fn decodes_lines_with_invalid_utf8_instead_of_failing() {
        // "M\xD6RDA" is a cp1252 "Ö" written as a lone byte.
        let input = b"M\xD6RDA - Track\r\n[download] 50%\n".to_vec();
        let mut reader = BufReader::new(&input[..]);
        let mut buffer = Vec::new();

        let first = read_line_lossy(&mut reader, &mut buffer).await.unwrap();
        assert_eq!(first.as_deref(), Some("M\u{fffd}RDA - Track"));

        let second = read_line_lossy(&mut reader, &mut buffer).await.unwrap();
        assert_eq!(second.as_deref(), Some("[download] 50%"));

        assert!(read_line_lossy(&mut reader, &mut buffer)
            .await
            .unwrap()
            .is_none());
    }
}
