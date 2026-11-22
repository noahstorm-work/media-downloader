use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// Directory where bundled/downloaded engine binaries live (per-user).
pub fn bin_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("media-downloader").join("bin"))
}

/// Directory of binaries shipped inside the app bundle (read-only).
pub fn resource_bin_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .resource_dir()
        .ok()
        .map(|d| d.join("bin"))
        .filter(|d| d.exists())
}

/// Resolve an external binary by name, preferring bundled copies over PATH.
pub fn find_binary(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let exe = format!("{}{}", name, std::env::consts::EXE_SUFFIX);

    let bundled = [
        bin_dir().map(|d| d.join(&exe)),
        resource_bin_dir(app).map(|d| d.join(&exe)),
    ];
    for candidate in bundled.into_iter().flatten() {
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(&exe);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

/// Prefer Deno for yt-dlp's signature solving, but fall back to Node.js.
pub fn find_js_runtime(app: &AppHandle) -> Option<(String, PathBuf)> {
    find_binary(app, "deno")
        .map(|path| ("deno".to_string(), path))
        .or_else(|| find_binary(app, "node").map(|path| ("node".to_string(), path)))
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub yt_dlp: Option<String>,
    pub ffmpeg: Option<String>,
    pub js_runtime: Option<String>,
    pub js_runtime_name: Option<String>,
    pub yt_dlp_version: Option<String>,
    pub ffmpeg_version: Option<String>,
    pub js_runtime_version: Option<String>,
}
