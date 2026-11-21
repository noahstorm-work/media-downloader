use std::path::PathBuf;

use tauri::AppHandle;

use crate::engine::sidecar::{find_binary, EngineStatus};

#[tauri::command]
pub async fn engine_status(app: AppHandle) -> EngineStatus {
    let yt_dlp = find_binary(&app, "yt-dlp");
    let ffmpeg = find_binary(&app, "ffmpeg");
    let deno = find_binary(&app, "deno");

    EngineStatus {
        yt_dlp_version: version_of(&yt_dlp, "--version").await,
        ffmpeg_version: version_of(&ffmpeg, "-version").await,
        deno_version: version_of(&deno, "--version").await,
        yt_dlp: yt_dlp.map(|path| path.to_string_lossy().to_string()),
        ffmpeg: ffmpeg.map(|path| path.to_string_lossy().to_string()),
        deno: deno.map(|path| path.to_string_lossy().to_string()),
    }
}

async fn version_of(path: &Option<PathBuf>, flag: &str) -> Option<String> {
    let path = path.as_ref()?;
    let output = tokio::process::Command::new(path)
        .arg(flag)
        .output()
        .await
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().next().map(|line| line.trim().to_string())
}
