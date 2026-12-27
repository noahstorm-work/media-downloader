use serde::Deserialize;
use std::sync::Arc;
use tauri::State;

use crate::engine::manager::{DownloadManager, ItemMeta};
use crate::models::{DownloadItem, FormatSelection, PlaylistSyncProfile};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueRequest {
    pub url: String,
    pub format: FormatSelection,
    pub title: Option<String>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
    pub duration: Option<f64>,
    pub playlist_id: Option<String>,
    pub playlist_title: Option<String>,
    pub playlist_index: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuePlaylistRequest {
    pub playlist_id: String,
    pub playlist_title: Option<String>,
    pub source_url: String,
    pub format: FormatSelection,
    pub items: Vec<QueuePlaylistItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuePlaylistItem {
    pub id: String,
    pub url: String,
    pub title: Option<String>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
    pub duration: Option<f64>,
    pub index: i64,
}

#[tauri::command]
pub fn queue_download(
    manager: State<'_, Arc<DownloadManager>>,
    request: QueueRequest,
) -> Result<DownloadItem, String> {
    let meta = ItemMeta {
        title: request.title,
        thumbnail: request.thumbnail,
        uploader: request.uploader,
        duration: request.duration,
        playlist_id: request.playlist_id,
        playlist_title: request.playlist_title,
        playlist_index: request.playlist_index,
    };
    manager
        .add(request.url, request.format, meta)
        .map_err(|err| err.to_string())
}

// Queueing a large playlist writes one database row per entry. Run it on a
// blocking thread so the window keeps repainting and responding while a
// 3000-video playlist is saved and handed to the scheduler.
#[tauri::command]
pub async fn queue_playlist(
    manager: State<'_, Arc<DownloadManager>>,
    request: QueuePlaylistRequest,
) -> Result<Vec<DownloadItem>, String> {
    let manager = manager.inner().clone();
    let QueuePlaylistRequest {
        playlist_id,
        playlist_title,
        source_url,
        format,
        items,
    } = request;
    let now = chrono::Utc::now().to_rfc3339();
    let kind = format.kind;
    let uploader = items.iter().find_map(|item| item.uploader.clone());
    let profile = PlaylistSyncProfile {
        playlist_id: playlist_id.clone(),
        media_kind: kind,
        source_url: source_url.trim().to_string(),
        playlist_title: playlist_title
            .clone()
            .filter(|title| !title.trim().is_empty())
            .unwrap_or_else(|| "Playlist".to_string()),
        uploader,
        format: format.clone(),
        m3u8_path: None,
        created_at: now.clone(),
        updated_at: now,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let entries = items
            .into_iter()
            .map(|entry| {
                let meta = ItemMeta {
                    title: entry.title,
                    thumbnail: entry.thumbnail,
                    uploader: entry.uploader,
                    duration: entry.duration,
                    playlist_id: Some(playlist_id.clone()),
                    playlist_title: playlist_title.clone(),
                    playlist_index: Some(entry.index),
                };
                (entry.id, entry.url, format.clone(), meta)
            })
            .collect();
        let playlist_id = profile.playlist_id.clone();
        manager
            .add_playlist_batch(&playlist_id, kind, entries, profile)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn get_downloads(manager: State<'_, Arc<DownloadManager>>) -> Vec<DownloadItem> {
    manager.list()
}

#[tauri::command]
pub fn pause_download(manager: State<'_, Arc<DownloadManager>>, id: String) {
    manager.pause(&id);
}

#[tauri::command]
pub fn resume_download(manager: State<'_, Arc<DownloadManager>>, id: String) {
    manager.resume(&id);
}

#[tauri::command]
pub fn prioritize_download(
    manager: State<'_, Arc<DownloadManager>>,
    id: String,
) -> Result<DownloadItem, String> {
    manager.prioritize(&id).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn reorder_queue(
    manager: State<'_, Arc<DownloadManager>>,
    ids: Vec<String>,
) -> Result<Vec<DownloadItem>, String> {
    manager.reorder(&ids).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn cancel_download(manager: State<'_, Arc<DownloadManager>>, id: String) {
    manager.cancel(&id);
}

// The bulk variants are async so a thousand-item queue action runs on the
// async runtime instead of blocking the UI thread with database writes.
#[tauri::command]
pub async fn pause_downloads(
    manager: State<'_, Arc<DownloadManager>>,
    ids: Vec<String>,
) -> Result<(), String> {
    manager.pause_many(&ids);
    Ok(())
}

#[tauri::command]
pub async fn resume_downloads(
    manager: State<'_, Arc<DownloadManager>>,
    ids: Vec<String>,
) -> Result<(), String> {
    manager.resume_many(&ids);
    Ok(())
}

#[tauri::command]
pub async fn cancel_downloads(
    manager: State<'_, Arc<DownloadManager>>,
    ids: Vec<String>,
) -> Result<(), String> {
    manager.cancel_many(&ids);
    Ok(())
}

#[tauri::command]
pub fn remove_download(manager: State<'_, Arc<DownloadManager>>, id: String) -> Result<(), String> {
    manager.remove(&id).map_err(|err| err.to_string())
}

/// Completed ids whose file is no longer on disk.
#[tauri::command]
pub fn missing_downloads(manager: State<'_, Arc<DownloadManager>>) -> Vec<String> {
    manager.missing_outputs()
}

#[tauri::command]
pub fn clear_finished(manager: State<'_, Arc<DownloadManager>>) -> Result<(), String> {
    manager.clear_finished().map_err(|err| err.to_string())
}
