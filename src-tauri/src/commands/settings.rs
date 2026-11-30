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
    database
        .save_settings(&value)
        .map_err(|err| err.to_string())?;
    ytdlp.set_proxy(value.proxy.clone());
    ytdlp.set_cookies(value.cookies_file.clone(), value.cookies_browser.clone());
    *settings.write() = value;
    manager.kick();
    Ok(())
}
