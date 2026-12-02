use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

/// Open a downloaded file, or a folder, with the system default application.
/// Running this in Rust keeps it working regardless of how the JS opener
/// capability scope is configured.
#[tauri::command]
pub fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|err| err.to_string())
}

/// Show a file in the system file manager.
#[tauri::command]
pub fn reveal_path(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|err| err.to_string())
}

/// Open the latest release page, so a failed update still has a way forward.
#[tauri::command]
pub fn open_releases_page(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url(
            "https://github.com/noahstorm-work/media-downloader/releases/latest",
            None::<&str>,
        )
        .map_err(|err| err.to_string())
}
