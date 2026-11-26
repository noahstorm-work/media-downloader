mod commands;
mod db;

// Public so integration tests can drive the engine directly.
pub mod engine;
pub mod models;

use std::sync::Arc;

use parking_lot::RwLock;
use tauri::Manager;

use crate::db::Database;
use crate::engine::manager::DownloadManager;
use crate::engine::sidecar::{find_binary, find_js_runtime};
use crate::engine::ytdlp::YtDlp;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let db_path = app
                .path()
                .app_data_dir()
                .expect("could not resolve app data dir")
                .join("media-downloader.db");
            let database = Arc::new(Database::open(&db_path).expect("failed to open database"));
            let settings = Arc::new(RwLock::new(
                database.get_settings().unwrap_or_default(),
            ));

            let yt_dlp = find_binary(app.handle(), "yt-dlp");
            let ffmpeg = find_binary(app.handle(), "ffmpeg");
            let js_runtime = find_js_runtime(app.handle());
            let configured = settings.read();
            let proxy = configured.proxy.clone();
            let cookies_file = configured.cookies_file.clone();
            drop(configured);
            let ytdlp = Arc::new(YtDlp::new(
                yt_dlp.unwrap_or_else(|| "yt-dlp".into()),
                ffmpeg,
                js_runtime,
                proxy,
                cookies_file,
            ));

            let manager = DownloadManager::new(
                app.handle().clone(),
                database.clone(),
                ytdlp.clone(),
                settings.clone(),
            );
            manager.load_existing().ok();

            app.manage(database.clone());
            app.manage(settings.clone());
            app.manage(ytdlp.clone());
            app.manage(manager.clone());
            app.manage(commands::FetchState::default());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::fetch_metadata,
            commands::cancel_fetch_metadata,
            commands::open_path,
            commands::reveal_path,
            commands::queue_download,
            commands::queue_playlist,
            commands::get_downloads,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::remove_download,
            commands::get_settings,
            commands::save_settings,
            commands::engine_status,
            commands::clear_finished,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
