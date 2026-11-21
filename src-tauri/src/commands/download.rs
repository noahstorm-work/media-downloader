use serde::Deserialize;
use std::sync::Arc;
use tauri::State;

use crate::engine::manager::{DownloadManager, ItemMeta};
use crate::models::{DownloadItem, FormatSelection};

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
    pub format: FormatSelection,
    pub items: Vec<QueuePlaylistItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuePlaylistItem {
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

#[tauri::command]
pub fn queue_playlist(
    manager: State<'_, Arc<DownloadManager>>,
    request: QueuePlaylistRequest,
) -> Result<Vec<DownloadItem>, String> {
    let mut items = Vec::with_capacity(request.items.len());
    for entry in request.items {
        let meta = ItemMeta {
            title: entry.title,
            thumbnail: entry.thumbnail,
            uploader: entry.uploader,
            duration: entry.duration,
            playlist_id: Some(request.playlist_id.clone()),
            playlist_title: request.playlist_title.clone(),
            playlist_index: Some(entry.index),
        };
        items.push(
            manager
                .add(entry.url, request.format.clone(), meta)
                .map_err(|err| err.to_string())?,
        );
    }
    Ok(items)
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
pub fn cancel_download(manager: State<'_, Arc<DownloadManager>>, id: String) {
    manager.cancel(&id);
}

#[tauri::command]
pub fn remove_download(
    manager: State<'_, Arc<DownloadManager>>,
    id: String,
) -> Result<(), String> {
    manager.remove(&id).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn clear_finished(manager: State<'_, Arc<DownloadManager>>) -> Result<(), String> {
    manager.clear_finished().map_err(|err| err.to_string())
}