use std::fmt::Write as _;
use std::path::Path;
use std::sync::Arc;

use parking_lot::RwLock;
use tauri::{AppHandle, Manager, State};

use crate::commands::engine::engine_status;
use crate::db::{Database, DownloadStats, FailureSummary};
use crate::engine::sidecar::EngineStatus;
use crate::models::{AppSettings, MediaKind};

/// Build a redacted support report for bug reports.
///
/// The report stays local: the UI copies it to the clipboard and the user
/// decides whether to paste it into an issue. Paths under the home directory
/// and proxy credentials are removed before the text leaves the app.
#[tauri::command]
pub async fn diagnostics(
    app: AppHandle,
    database: State<'_, Arc<Database>>,
    settings: State<'_, Arc<RwLock<AppSettings>>>,
) -> Result<String, String> {
    let settings = settings.read().clone();
    let home = app.path().home_dir().ok();
    let db_path = app
        .path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("media-downloader.db"));
    let db_bytes = db_path
        .as_ref()
        .and_then(|path| std::fs::metadata(path).ok())
        .map(|metadata| metadata.len());
    let engine = engine_status(app.clone()).await;
    let stats = database.download_stats().map_err(|err| err.to_string())?;
    let failures = database.recent_failures(5).map_err(|err| err.to_string())?;
    let app_version = app.package_info().version.to_string();

    Ok(render_report(&ReportInput {
        app_version: &app_version,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        settings: &settings,
        engine: &engine,
        home: home.as_deref(),
        db_path: db_path.as_deref(),
        db_bytes,
        stats: &stats,
        failures: &failures,
    }))
}

struct ReportInput<'a> {
    app_version: &'a str,
    os: &'a str,
    arch: &'a str,
    settings: &'a AppSettings,
    engine: &'a EngineStatus,
    home: Option<&'a Path>,
    db_path: Option<&'a Path>,
    db_bytes: Option<u64>,
    stats: &'a DownloadStats,
    failures: &'a [FailureSummary],
}

fn render_report(input: &ReportInput<'_>) -> String {
    let mut out = String::new();
    let _ = writeln!(out, "# Media Downloader diagnostics");
    let _ = writeln!(out);
    let _ = writeln!(out, "- App: {}", input.app_version);
    let _ = writeln!(out, "- OS: {} {}", input.os, input.arch);
    let _ = writeln!(out, "- Theme: {}", input.settings.theme);
    let _ = writeln!(out, "- Language: {}", input.settings.language);
    let _ = writeln!(
        out,
        "- Download folder: {}",
        redact_path(&input.settings.download_dir, input.home)
    );
    if let Some(path) = input.db_path {
        let size = input
            .db_bytes
            .map(format_bytes)
            .unwrap_or_else(|| "unknown size".to_string());
        let _ = writeln!(
            out,
            "- Database: {} ({size})",
            redact_path(&path.to_string_lossy(), input.home)
        );
    }

    let _ = writeln!(out);
    let _ = writeln!(out, "## Settings");
    let _ = writeln!(out, "- Concurrency: {}", input.settings.concurrency);
    let _ = writeln!(
        out,
        "- Bandwidth limit: {}",
        input.settings.bandwidth_limit.as_deref().unwrap_or("none")
    );
    let _ = writeln!(
        out,
        "- Proxy: {}",
        configured(input.settings.proxy.as_deref())
    );
    let _ = writeln!(
        out,
        "- Cookies: {}",
        cookies_summary(input.settings, input.home)
    );
    let _ = writeln!(out, "- Single pattern: {}", input.settings.filename_pattern);
    let _ = writeln!(
        out,
        "- Playlist pattern: {}",
        input.settings.playlist_filename_pattern
    );
    let _ = writeln!(
        out,
        "- Playlist index prefix: {}",
        input.settings.playlist_index_prefix
    );
    let _ = writeln!(out, "- Write M3U8: {}", input.settings.create_m3u8);
    let _ = writeln!(out, "- Default format: {}", format_summary(input.settings));
    let _ = writeln!(out, "- Close to tray: {}", input.settings.close_to_tray);
    let _ = writeln!(
        out,
        "- Resume on launch: {}",
        input.settings.resume_on_launch
    );
    let _ = writeln!(
        out,
        "- Auto-check updates: {}",
        input.settings.auto_check_updates
    );

    let _ = writeln!(out);
    let _ = writeln!(out, "## Engines");
    let _ = writeln!(
        out,
        "- yt-dlp: {}",
        engine_line(
            input.engine.yt_dlp.as_deref(),
            input.engine.yt_dlp_version.as_deref(),
            input.home
        )
    );
    let _ = writeln!(
        out,
        "- ffmpeg: {}",
        engine_line(
            input.engine.ffmpeg.as_deref(),
            input.engine.ffmpeg_version.as_deref(),
            input.home
        )
    );
    let _ = writeln!(
        out,
        "- JS runtime{}: {}",
        input
            .engine
            .js_runtime_name
            .as_deref()
            .map(|name| format!(" ({name})"))
            .unwrap_or_default(),
        engine_line(
            input.engine.js_runtime.as_deref(),
            input.engine.js_runtime_version.as_deref(),
            input.home
        )
    );

    let _ = writeln!(out);
    let _ = writeln!(out, "## Library");
    let _ = writeln!(
        out,
        "- Total: {} (completed {}, failed {}, cancelled {}, queued {}, downloading {}, paused {})",
        input.stats.total,
        input.stats.completed,
        input.stats.failed,
        input.stats.cancelled,
        input.stats.queued,
        input.stats.downloading,
        input.stats.paused
    );
    let _ = writeln!(out, "- Interrupted: {}", input.stats.interrupted);

    let _ = writeln!(out);
    let _ = writeln!(out, "## Recent failures");
    if input.failures.is_empty() {
        let _ = writeln!(out, "None.");
    } else {
        for (index, item) in input.failures.iter().enumerate() {
            let title = item.title.as_deref().unwrap_or("Untitled");
            let error = item.error.as_deref().unwrap_or("No error message");
            let _ = writeln!(out, "{}. {title} ({})", index + 1, item.updated_at);
            let _ = writeln!(out, "   Error: {error}");
            let log = tail_chars(&item.raw_log, 1_500);
            if !log.trim().is_empty() {
                let _ = writeln!(out, "   ~~~text");
                for line in log.lines() {
                    let _ = writeln!(out, "   {line}");
                }
                let _ = writeln!(out, "   ~~~");
            }
        }
    }

    let _ = writeln!(out);
    let _ = writeln!(
        out,
        "_Review before sharing: titles, paths and error logs can contain personal data._"
    );
    out
}

fn configured(value: Option<&str>) -> &'static str {
    match value {
        Some(value) if !value.trim().is_empty() => "configured",
        _ => "not configured",
    }
}

fn cookies_summary(settings: &AppSettings, home: Option<&Path>) -> String {
    if let Some(file) = settings
        .cookies_file
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        return format!("file {}", redact_path(file, home));
    }
    if let Some(browser) = settings
        .cookies_browser
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        return format!("browser {browser}");
    }
    "none".to_string()
}

fn format_summary(settings: &AppSettings) -> String {
    let format = &settings.default_format;
    let mut summary = match format.kind {
        MediaKind::Audio => format!(
            "audio {} {}",
            format.audio_format.as_deref().unwrap_or("mp3"),
            format.audio_quality.as_deref().unwrap_or("best")
        ),
        MediaKind::Video => format!(
            "video {} {}",
            format.quality,
            format.container.as_deref().unwrap_or("mp4")
        ),
    };
    let mut extras = Vec::new();
    if format.write_subtitles {
        extras.push("subtitles");
    }
    if format.write_thumbnail {
        extras.push("thumbnail");
    }
    if format.embed_metadata {
        extras.push("metadata");
    }
    if format.sponsorblock {
        extras.push("sponsorblock");
    }
    if !extras.is_empty() {
        let _ = write!(summary, " + {}", extras.join(", "));
    }
    summary
}

fn engine_line(path: Option<&str>, version: Option<&str>, home: Option<&Path>) -> String {
    match path {
        Some(path) => format!(
            "{} ({})",
            version.unwrap_or("version unknown"),
            redact_path(path, home)
        ),
        None => "not found".to_string(),
    }
}

/// Replace the user's home directory with `~` so reports do not leak usernames.
fn redact_path(value: &str, home: Option<&Path>) -> String {
    let Some(home) = home else {
        return value.to_string();
    };
    let home = home.to_string_lossy();
    if home.is_empty() {
        return value.to_string();
    }
    value.replace(home.as_ref(), "~")
}

fn format_bytes(bytes: u64) -> String {
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = MB * 1024.0;
    if bytes as f64 >= GB {
        format!("{:.1} GB", bytes as f64 / GB)
    } else {
        format!("{:.1} MB", bytes as f64 / MB)
    }
}

fn tail_chars(value: &str, limit: usize) -> String {
    let count = value.chars().count();
    if count <= limit {
        return value.to_string();
    }
    let tail: String = value.chars().skip(count - limit).collect();
    format!("…{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_stats() -> DownloadStats {
        DownloadStats::default()
    }

    #[test]
    fn redacts_the_home_directory() {
        let home = Path::new("/home/alice");
        assert_eq!(
            redact_path("/home/alice/Videos/clip.mp4", Some(home)),
            "~/Videos/clip.mp4"
        );
        assert_eq!(redact_path("/opt/yt-dlp", Some(home)), "/opt/yt-dlp");
        assert_eq!(redact_path("/home/alice/x", None), "/home/alice/x");
    }

    #[test]
    fn redacts_windows_home_paths() {
        let home = Path::new(r"C:\Users\alice");
        assert_eq!(
            redact_path(r"C:\Users\alice\Videos\clip.mp4", Some(home)),
            r"~\Videos\clip.mp4"
        );
    }

    #[test]
    fn trims_long_logs_to_the_tail() {
        assert_eq!(tail_chars("short", 10), "short");
        assert_eq!(tail_chars("abcdef", 3), "…def");
    }

    #[test]
    fn formats_engine_entries() {
        let home = Path::new("/home/alice");
        assert_eq!(
            engine_line(
                Some("/home/alice/bin/yt-dlp"),
                Some("2026.11.27"),
                Some(home)
            ),
            "2026.11.27 (~/bin/yt-dlp)"
        );
        assert_eq!(engine_line(None, None, Some(home)), "not found");
    }

    #[test]
    fn treats_blank_proxy_as_unconfigured() {
        assert_eq!(configured(None), "not configured");
        assert_eq!(configured(Some("  ")), "not configured");
        assert_eq!(configured(Some("socks5://127.0.0.1:1080")), "configured");
    }

    #[test]
    fn report_contains_the_sections_support_needs() {
        let settings = AppSettings::default();
        let engine = EngineStatus {
            yt_dlp: None,
            ffmpeg: None,
            js_runtime: None,
            js_runtime_name: None,
            yt_dlp_version: None,
            ffmpeg_version: None,
            js_runtime_version: None,
        };
        let stats = DownloadStats {
            total: 3,
            completed: 1,
            failed: 1,
            cancelled: 1,
            ..empty_stats()
        };
        let failures = vec![FailureSummary {
            title: Some("A broken clip".to_string()),
            error: Some("HTTP Error 403".to_string()),
            updated_at: "2026-12-01T10:00:00Z".to_string(),
            raw_log: "ERROR: unable to download".to_string(),
        }];
        let report = render_report(&ReportInput {
            app_version: "0.3.2",
            os: "windows",
            arch: "x86_64",
            settings: &settings,
            engine: &engine,
            home: Some(Path::new("/home/alice")),
            db_path: Some(Path::new("/home/alice/media-downloader.db")),
            db_bytes: Some(2 * 1024 * 1024),
            stats: &stats,
            failures: &failures,
        });

        assert!(report.contains("# Media Downloader diagnostics"));
        assert!(report.contains("## Engines"));
        assert!(report.contains("## Library"));
        assert!(report.contains("## Recent failures"));
        assert!(report.contains("Total: 3 (completed 1, failed 1, cancelled 1"));
        assert!(report.contains("A broken clip"));
        assert!(report.contains("HTTP Error 403"));
        assert!(report.contains("~/media-downloader.db"));
        assert!(report.contains("2.0 MB"));
    }
}
