use std::sync::Arc;

use parking_lot::RwLock;
use tauri::State;

use crate::db::Database;
use crate::engine::manager::DownloadManager;
use crate::engine::ytdlp::YtDlp;
use crate::models::AppSettings;

#[tauri::command]
pub fn get_settings(settings: State<'_, Arc<RwLock<AppSettings>>>) -> AppSettings {
    settings.read().clone()
}

#[tauri::command]
pub fn save_settings(
    settings: State<'_, Arc<RwLock<AppSettings>>>,
    database: State<'_, Arc<Database>>,
    ytdlp: State<'_, Arc<YtDlp>>,
    manager: State<'_, Arc<DownloadManager>>,
    value: AppSettings,
) -> Result<(), String> {
    // A saved cookie source or proxy can lift a YouTube bot check, so retry
    // the blocked items now instead of leaving them until the cool-down ends.
    let retry_blocked = {
        let current = settings.read();
        let changed = current.cookies_file != value.cookies_file
            || current.cookies_browser != value.cookies_browser
            || current.proxy != value.proxy;
        let configured = value.cookies_file.is_some()
            || value.cookies_browser.is_some()
            || value
                .proxy
                .as_ref()
                .is_some_and(|proxy| !proxy.trim().is_empty());
        changed && configured
    };

    database
        .save_settings(&value)
        .map_err(|err| err.to_string())?;
    ytdlp.set_proxy(value.proxy.clone());
    ytdlp.set_cookies(value.cookies_file.clone(), value.cookies_browser.clone());
    *settings.write() = value;
    if retry_blocked {
        manager.release_youtube_hold();
    } else {
        manager.kick();
    }
    Ok(())
}
