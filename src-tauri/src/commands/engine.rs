use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::engine::installer;
use crate::engine::process::hide_console;
use crate::engine::sidecar::{find_binary, find_js_runtime, EngineStatus};
use crate::engine::ytdlp::{CookieCheck, YtDlp};

#[tauri::command]
pub async fn engine_status(app: AppHandle) -> EngineStatus {
    let yt_dlp = find_binary(&app, "yt-dlp");
    let ffmpeg = find_binary(&app, "ffmpeg");
    let js_runtime = find_js_runtime(&app);
    let js_path = js_runtime.as_ref().map(|(_, path)| path.clone());

    EngineStatus {
        yt_dlp_version: version_of(yt_dlp.as_ref(), "--version").await,
        ffmpeg_version: version_of(ffmpeg.as_ref(), "-version").await,
        js_runtime_version: version_of(js_path.as_ref(), "--version").await,
        yt_dlp: yt_dlp.map(|path| path.to_string_lossy().to_string()),
        ffmpeg: ffmpeg.map(|path| path.to_string_lossy().to_string()),
        js_runtime: js_path.map(|path| path.to_string_lossy().to_string()),
        js_runtime_name: js_runtime.map(|(name, _)| name),
    }
}

/// Result of a yt-dlp self-update, shown in Settings.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineUpdate {
    pub version: Option<String>,
    pub message: String,
}

/// Ask the bundled yt-dlp executable to update itself.
///
/// YouTube changes frequently break older yt-dlp builds, so this is the one
/// engine the user should be able to refresh without reinstalling the app.
#[tauri::command]
pub async fn update_ytdlp(ytdlp: State<'_, Arc<YtDlp>>) -> Result<EngineUpdate, String> {
    let outcome = ytdlp
        .self_update(true)
        .await
        .map_err(|err| err.to_string())?;
    Ok(EngineUpdate {
        version: outcome.version,
        message: outcome.message,
    })
}

/// Test whatever cookie source Settings currently shows, before a download
/// depends on it. Runs no network request; see `YtDlp::check_cookie_source`.
#[tauri::command]
pub async fn test_cookie_source(
    ytdlp: State<'_, Arc<YtDlp>>,
    cookies_file: Option<String>,
    cookies_browser: Option<String>,
) -> Result<CookieCheck, String> {
    // The probe reports failures as `status`; an Err here would mean the
    // command could not run at all.
    Ok(ytdlp
        .check_cookie_source(cookies_file, cookies_browser)
        .await)
}

async fn version_of(path: Option<&PathBuf>, flag: &str) -> Option<String> {
    let path: &Path = path?;
    let mut cmd = tokio::process::Command::new(path);
    cmd.arg(flag);
    hide_console(&mut cmd);
    let output = cmd.output().await.ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().next().map(|line| line.trim().to_string())
}

/// Download ffmpeg and ffprobe into the writable engine folder.
///
/// This is the one-click alternative to finding builds and editing PATH.
/// Pass `force` to replace an existing pair.
#[tauri::command]
pub async fn install_ffmpeg(
    app: AppHandle,
    ytdlp: State<'_, Arc<YtDlp>>,
    force: bool,
) -> Result<EngineStatus, String> {
    let paths = installer::install(&app, force).await?;
    ytdlp.set_ffmpeg(paths.first().cloned());
    Ok(engine_status(app).await)
}
