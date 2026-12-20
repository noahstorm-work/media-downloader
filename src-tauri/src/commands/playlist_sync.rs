use std::sync::Arc;

use parking_lot::RwLock;
use tauri::State;

use crate::db::Database;
use crate::engine::manager::DownloadManager;
use crate::engine::playlist_sync::{
    apply_playlist_sync as apply_sync, preview_playlist_sync as preview_sync, PlaylistSyncReport,
    PlaylistSyncState, PreviewOutcome,
};
use crate::engine::ytdlp::YtDlp;
use crate::models::AppSettings;

#[tauri::command]
pub async fn preview_playlist_sync(
    manager: State<'_, Arc<DownloadManager>>,
    db: State<'_, Arc<Database>>,
    ytdlp: State<'_, Arc<YtDlp>>,
    settings: State<'_, Arc<RwLock<AppSettings>>>,
    sync: State<'_, Arc<PlaylistSyncState>>,
    playlist_id: String,
    source_url: Option<String>,
) -> Result<PreviewOutcome, String> {
    preview_sync(
        manager.inner(),
        db.inner(),
        ytdlp.inner(),
        settings.inner(),
        sync.inner(),
        playlist_id,
        source_url,
    )
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn apply_playlist_sync(
    manager: State<'_, Arc<DownloadManager>>,
    db: State<'_, Arc<Database>>,
    settings: State<'_, Arc<RwLock<AppSettings>>>,
    sync: State<'_, Arc<PlaylistSyncState>>,
    token: String,
) -> Result<PlaylistSyncReport, String> {
    apply_sync(
        manager.inner(),
        db.inner(),
        settings.inner(),
        sync.inner(),
        token,
    )
    .await
    .map_err(|err| err.to_string())
}
