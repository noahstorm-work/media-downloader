use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use parking_lot::Mutex;
use tauri::State;
use tokio_util::sync::CancellationToken;

use crate::engine::ytdlp::YtDlp;
use crate::models::MetadataResult;

/// Tracks the metadata lookup currently shown on the Home tab so it can be
/// cancelled, and keeps running while the user switches tabs.
#[derive(Default)]
pub struct FetchState {
    next_id: AtomicU64,
    current: Mutex<Option<(u64, CancellationToken)>>,
}

impl FetchState {
    fn start(&self) -> (u64, CancellationToken) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let token = CancellationToken::new();
        *self.current.lock() = Some((id, token.clone()));
        (id, token)
    }

    fn finish(&self, id: u64) {
        let mut current = self.current.lock();
        if current
            .as_ref()
            .is_some_and(|(current_id, _)| *current_id == id)
        {
            *current = None;
        }
    }

    pub fn cancel(&self) {
        if let Some((_, token)) = self.current.lock().take() {
            token.cancel();
        }
    }
}

#[tauri::command]
pub async fn fetch_metadata(
    ytdlp: State<'_, Arc<YtDlp>>,
    fetch: State<'_, FetchState>,
    url: String,
) -> Result<MetadataResult, String> {
    let (id, token) = fetch.start();
    let result = ytdlp.fetch_metadata_cancellable(&url, token.clone()).await;
    fetch.finish(id);
    if token.is_cancelled() {
        return Err("cancelled".to_string());
    }
    result.map_err(|err| err.to_string())
}

#[tauri::command]
pub fn cancel_fetch_metadata(fetch: State<'_, FetchState>) {
    fetch.cancel();
}
