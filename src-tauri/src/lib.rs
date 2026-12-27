mod commands;
mod db;

// Public so integration tests can drive the engine directly.
pub mod engine;
pub mod models;

use std::sync::Arc;

use parking_lot::RwLock;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};

use crate::db::Database;
use crate::engine::manager::DownloadManager;
use crate::engine::playlist_sync::{recover_sync_journal, PlaylistSyncState};
use crate::engine::sidecar::{ensure_managed_binary, find_binary, find_js_runtime};
use crate::engine::ytdlp::YtDlp;
use crate::models::AppSettings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let db_path = app
                .path()
                .app_data_dir()
                .expect("could not resolve app data dir")
                .join("media-downloader.db");
            let database = Arc::new(Database::open(&db_path).expect("failed to open database"));
            // A journal left behind means a sync stopped before its database
            // commit; put the renamed files back before rows are loaded.
            recover_sync_journal(&database);
            let settings = Arc::new(RwLock::new(database.get_settings().unwrap_or_default()));

            // Seed the writable engine folder before discovery, so a bundled
            // yt-dlp can update itself even when the app bundle is read-only.
            if let Err(err) = ensure_managed_binary(app.handle(), "yt-dlp") {
                eprintln!("could not prepare yt-dlp: {err}");
            }

            let yt_dlp = find_binary(app.handle(), "yt-dlp");
            let ffmpeg = find_binary(app.handle(), "ffmpeg");
            let js_runtime = find_js_runtime(app.handle());
            let configured = settings.read();
            let proxy = configured.proxy.clone();
            let cookies_file = configured.cookies_file.clone();
            let cookies_browser = configured.cookies_browser.clone();
            drop(configured);
            let ytdlp = Arc::new(YtDlp::new(
                yt_dlp.unwrap_or_else(|| "yt-dlp".into()),
                ffmpeg,
                js_runtime,
                proxy,
                cookies_file,
                cookies_browser,
            ));

            let manager = DownloadManager::new(
                app.handle().clone(),
                database.clone(),
                ytdlp.clone(),
                settings.clone(),
            );
            let resume_on_launch = settings.read().resume_on_launch;
            if let Err(err) = manager.load_existing(resume_on_launch) {
                eprintln!("could not restore saved downloads: {err}");
            }

            app.manage(database.clone());
            app.manage(settings.clone());
            app.manage(ytdlp.clone());
            app.manage(manager.clone());
            app.manage(commands::FetchState::default());
            app.manage(Arc::new(PlaylistSyncState::default()));

            // Closing the window can leave the app in the tray instead of
            // quitting. The tray menu still offers a real quit.
            if let Some(window) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        let close_to_tray = handle
                            .state::<Arc<RwLock<AppSettings>>>()
                            .read()
                            .close_to_tray;
                        if close_to_tray {
                            api.prevent_close();
                            if let Some(window) = handle.get_webview_window("main") {
                                let _ = window.hide();
                            }
                        }
                    }
                });
            }

            setup_tray(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::fetch_metadata,
            commands::cancel_fetch_metadata,
            commands::open_path,
            commands::reveal_path,
            commands::open_releases_page,
            commands::queue_download,
            commands::queue_playlist,
            commands::preview_playlist_sync,
            commands::apply_playlist_sync,
            commands::get_downloads,
            commands::pause_download,
            commands::resume_download,
            commands::prioritize_download,
            commands::reorder_queue,
            commands::cancel_download,
            commands::pause_downloads,
            commands::resume_downloads,
            commands::cancel_downloads,
            commands::remove_download,
            commands::missing_downloads,
            commands::get_settings,
            commands::save_settings,
            commands::engine_status,
            commands::update_ytdlp,
            commands::test_cookie_source,
            commands::install_ffmpeg,
            commands::clear_finished,
            commands::diagnostics,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show Media Downloader", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Media Downloader")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_main_window(app);
        }
    }
}
