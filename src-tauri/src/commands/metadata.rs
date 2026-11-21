use std::sync::Arc;

use tauri::State;

use crate::engine::ytdlp::YtDlp;
use crate::models::MetadataResult;

#[tauri::command]
pub async fn fetch_metadata(
    ytdlp: State<'_, Arc<YtDlp>>,
    url: String,
) -> Result<MetadataResult, String> {
    ytdlp.fetch_metadata(&url).await.map_err(|err| err.to_string())
}
