use std::path::{Path, PathBuf};

use tauri::AppHandle;

use crate::engine::sidecar::{find_binary, find_js_runtime, EngineStatus};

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

async fn version_of(path: Option<&PathBuf>, flag: &str) -> Option<String> {
    let path: &Path = path?;
    let output = tokio::process::Command::new(path)
        .arg(flag)
        .output()
        .await
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().next().map(|line| line.trim().to_string())
}
