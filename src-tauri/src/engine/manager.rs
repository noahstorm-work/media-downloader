use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;

use anyhow::Result;
use chrono::Utc;
use parking_lot::{Mutex, RwLock};
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::db::Database;
use crate::engine::organizer::{build_output_path, format_index, unique_path, with_extension};
use crate::engine::ytdlp::YtDlp;
use crate::models::{
    AppSettings, DownloadEvent, DownloadItem, DownloadStatus, FormatSelection, MediaKind,
};

pub struct ItemMeta {
    pub title: Option<String>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
    pub duration: Option<f64>,
    pub playlist_id: Option<String>,
    pub playlist_index: Option<i64>,
    pub playlist_title: Option<String>,
}

pub struct DownloadManager {
    app: AppHandle,
    db: Arc<Database>,
    ytdlp: Arc<YtDlp>,
    settings: Arc<RwLock<AppSettings>>,
    items: Mutex<HashMap<String, Arc<Mutex<DownloadItem>>>>,
    cancel: Mutex<HashMap<String, CancellationToken>>,
    paused: Mutex<HashSet<String>>,
    running: Mutex<usize>,
}

impl DownloadManager {
    pub fn new(
        app: AppHandle,
        db: Arc<Database>,
        ytdlp: Arc<YtDlp>,
        settings: Arc<RwLock<AppSettings>>,
    ) -> Arc<Self> {
        Arc::new(Self {
            app,
            db,
            ytdlp,
            settings,
            items: Mutex::new(HashMap::new()),
            cancel: Mutex::new(HashMap::new()),
            paused: Mutex::new(HashSet::new()),
            running: Mutex::new(0),
        })
    }

    pub fn load_existing(self: &Arc<Self>) -> Result<()> {
        self.db.reset_interrupted()?;
        let stored = self.db.get_downloads()?;
        let mut map = self.items.lock();
        for item in stored {
            map.insert(item.id.clone(), Arc::new(Mutex::new(item)));
        }
        drop(map);
        // Pick up anything that was queued before the app closed.
        self.spawn_schedule();
        Ok(())
    }

    pub fn list(&self) -> Vec<DownloadItem> {
        let mut items: Vec<DownloadItem> = self
            .items
            .lock()
            .values()
            .map(|item| item.lock().clone())
            .collect();
        items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        items
    }

    pub fn get(&self, id: &str) -> Option<DownloadItem> {
        self.items.lock().get(id).map(|item| item.lock().clone())
    }

    pub fn add(
        self: &Arc<Self>,
        url: String,
        format: FormatSelection,
        meta: ItemMeta,
    ) -> Result<DownloadItem> {
        let now = Utc::now().to_rfc3339();
        let item = DownloadItem {
            id: uuid::Uuid::new_v4().to_string(),
            url,
            title: meta.title,
            thumbnail: meta.thumbnail,
            uploader: meta.uploader,
            duration: meta.duration,
            status: DownloadStatus::Queued,
            progress: 0.0,
            speed: None,
            eta: None,
            total_size: None,
            downloaded_size: None,
            format,
            output_path: None,
            error: None,
            playlist_id: meta.playlist_id,
            playlist_index: meta.playlist_index,
            playlist_title: meta.playlist_title,
            created_at: now.clone(),
            updated_at: now,
            raw_log: String::new(),
        };
        self.db.upsert_download(&item)?;
        self.items
            .lock()
            .insert(item.id.clone(), Arc::new(Mutex::new(item.clone())));
        self.emit_status(&item);
        self.spawn_schedule();
        Ok(item)
    }

    pub fn pause(&self, id: &str) {
        self.paused.lock().insert(id.to_string());
        if let Some(cancel) = self.cancel.lock().get(id).cloned() {
            cancel.cancel();
        }
        if let Some(item) = self.items.lock().get(id).cloned() {
            let mut guard = item.lock();
            guard.status = DownloadStatus::Paused;
            guard.updated_at = Utc::now().to_rfc3339();
            let snapshot = guard.clone();
            drop(guard);
            self.persist(&snapshot);
            self.emit_status(&snapshot);
        }
    }

    pub fn resume(self: &Arc<Self>, id: &str) {
        self.paused.lock().remove(id);
        if let Some(item) = self.items.lock().get(id).cloned() {
            let mut guard = item.lock();
            guard.status = DownloadStatus::Queued;
            guard.error = None;
            guard.updated_at = Utc::now().to_rfc3339();
            let snapshot = guard.clone();
            drop(guard);
            self.persist(&snapshot);
            self.emit_status(&snapshot);
        }
        self.spawn_schedule();
    }

    pub fn cancel(&self, id: &str) {
        self.paused.lock().remove(id);
        if let Some(cancel) = self.cancel.lock().get(id).cloned() {
            cancel.cancel();
        }
        if let Some(item) = self.items.lock().get(id).cloned() {
            let mut guard = item.lock();
            guard.status = DownloadStatus::Cancelled;
            guard.updated_at = Utc::now().to_rfc3339();
            let snapshot = guard.clone();
            drop(guard);
            self.persist(&snapshot);
            self.emit_status(&snapshot);
        }
    }

    pub fn clear_finished(&self) -> Result<()> {
        self.db.clear_finished()?;
        self.items.lock().retain(|_, item| {
            let status = item.lock().status;
            !matches!(
                status,
                DownloadStatus::Completed | DownloadStatus::Failed | DownloadStatus::Cancelled
            )
        });
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        self.cancel(id);
        self.db.delete_download(id)?;
        self.items.lock().remove(id);
        Ok(())
    }

    /// Re-run the scheduler (e.g. after settings changed).
    pub fn kick(self: &Arc<Self>) {
        self.spawn_schedule();
    }

    fn spawn_schedule(self: &Arc<Self>) {
        let manager = self.clone();
        tauri::async_runtime::spawn(async move {
            manager.schedule().await;
        });
    }

    async fn schedule(self: &Arc<Self>) {
        let concurrency = self.settings.read().concurrency.max(1) as usize;
        loop {
            let next = {
                let items = self.items.lock();
                if *self.running.lock() >= concurrency {
                    break;
                }

                let mut best: Option<Arc<Mutex<DownloadItem>>> = None;
                let mut best_created = String::new();
                for item in items.values() {
                    let guard = item.lock();
                    if guard.status != DownloadStatus::Queued {
                        continue;
                    }
                    let created = guard.created_at.clone();
                    drop(guard);
                    if best.is_none() || created < best_created {
                        best_created = created;
                        best = Some(item.clone());
                    }
                }

                let Some(item) = best else { break };

                let snapshot = {
                    let mut guard = item.lock();
                    guard.status = DownloadStatus::Downloading;
                    guard.updated_at = Utc::now().to_rfc3339();
                    guard.clone()
                };
                *self.running.lock() += 1;
                self.persist(&snapshot);
                self.emit_status(&snapshot);
                item
            };

            let id = next.lock().id.clone();
            let cancel = CancellationToken::new();
            self.cancel.lock().insert(id, cancel.clone());
            self.spawn_download(next, cancel);
        }
    }
    fn spawn_download(
        self: &Arc<Self>,
        item: Arc<Mutex<DownloadItem>>,
        cancel: CancellationToken,
    ) {
        let manager = self.clone();
        tauri::async_runtime::spawn(async move {
            let result = manager.run_download(&item, cancel.clone()).await;
            let finished_id = item.lock().id.clone();
            manager.cancel.lock().remove(&finished_id);
            let mut running = manager.running.lock();
            *running = running.saturating_sub(1);
            drop(running);

            let mut guard = item.lock();
            match result {
                Ok(path) => {
                    guard.status = DownloadStatus::Completed;
                    guard.progress = 100.0;
                    guard.output_path = Some(path);
                    guard.error = None;
                    guard.updated_at = Utc::now().to_rfc3339();
                }
                Err(err) => {
                    // A pause, cancel or resume that happened while the process
                    // was shutting down wins over the error we just received.
                    match guard.status {
                        DownloadStatus::Queued
                        | DownloadStatus::Paused
                        | DownloadStatus::Cancelled => {
                            guard.error = None;
                        }
                        _ => {
                            guard.status = DownloadStatus::Failed;
                            guard.error = Some(err.to_string());
                        }
                    }
                    guard.updated_at = Utc::now().to_rfc3339();
                }
            }
            let snapshot = guard.clone();
            drop(guard);

            manager.persist(&snapshot);
            match snapshot.status {
                DownloadStatus::Completed => {
                    manager.emit(
                        &snapshot,
                        DownloadEvent::Completed {
                            id: snapshot.id.clone(),
                            output_path: snapshot.output_path.clone().unwrap_or_default(),
                        },
                    );
                    manager.write_playlist_file(&snapshot);
                }
                DownloadStatus::Failed => {
                    manager.emit(
                        &snapshot,
                        DownloadEvent::Failed {
                            id: snapshot.id.clone(),
                            error: snapshot.error.clone().unwrap_or_default(),
                            raw_log: snapshot.raw_log.clone(),
                        },
                    );
                }
                _ => manager.emit_status(&snapshot),
            }
            manager.spawn_schedule();        });
    }

    async fn run_download(
        &self,
        item: &Arc<Mutex<DownloadItem>>,
        cancel: CancellationToken,
    ) -> Result<String> {
        let (id, url, format, playlist_index, playlist_id, playlist_title, title, uploader) = {
            let guard = item.lock();
            (
                guard.id.clone(),
                guard.url.clone(),
                guard.format.clone(),
                guard.playlist_index,
                guard.playlist_id.clone(),
                guard.playlist_title.clone(),
                guard.title.clone(),
                guard.uploader.clone(),
            )
        };

        let settings = self.settings.read().clone();
        let mut vars: HashMap<String, String> = HashMap::new();
        vars.insert(
            "title".to_string(),
            title.unwrap_or_else(|| "media".to_string()),
        );
        vars.insert(
            "uploader".to_string(),
            uploader.unwrap_or_else(|| "Unknown".to_string()),
        );

        let pattern = if playlist_index.is_some() {
            let total = self.playlist_total(playlist_id.as_deref());
            vars.insert(
                "index".to_string(),
                playlist_index
                    .map(|index| format_index(index, total))
                    .unwrap_or_default(),
            );
            vars.insert(
                "playlist".to_string(),
                playlist_title.unwrap_or_default(),
            );
            settings.playlist_filename_pattern.clone()
        } else {
            settings.filename_pattern.clone()
        };

        let output_base = build_output_path(Path::new(&settings.download_dir), &pattern, &vars);
        let ext = predicted_ext(&format);
        let output = unique_path(&with_extension(&output_base, &ext));
        if let Some(parent) = output.parent() {
            tokio::fs::create_dir_all(parent).await.ok();
        }

        let (tx, mut rx) = mpsc::unbounded_channel();
        let app = self.app.clone();
        let item_events = item.clone();
        let forward = tauri::async_runtime::spawn(async move {
            while let Some(event) = rx.recv().await {
                match &event {
                    DownloadEvent::Progress {
                        fraction,
                        speed,
                        eta,
                        downloaded,
                        total,
                        ..
                    } => {
                        let mut guard = item_events.lock();
                        guard.progress = *fraction;
                        guard.speed = *speed;
                        guard.eta = *eta;
                        guard.downloaded_size = *downloaded;
                        guard.total_size = *total;
                    }
                    DownloadEvent::Log { line, .. } => {
                        let mut guard = item_events.lock();
                        guard.raw_log.push_str(line);
                        guard.raw_log.push('\n');
                    }
                    _ => {}
                }
                let _ = app.emit("download:event", &event);
            }
        });

        let track = playlist_index.map(|index| (index, self.playlist_total(playlist_id.as_deref())));
        let result = self
            .ytdlp
            .run(&id, &url, &format, &output, track, &tx, cancel)
            .await;

        drop(tx);
        let _ = forward.await;
        self.persist(&item.lock());

        result.map(|path| path.to_string_lossy().to_string())
    }

    /// Rewrite the playlist .m3u8 after a playlist item finishes, keeping order.
    fn write_playlist_file(&self, item: &DownloadItem) {
        let settings = self.settings.read().clone();
        if !settings.create_m3u8 {
            return;
        }
        let Some(playlist_id) = item.playlist_id.clone() else {
            return;
        };

        let mut files: Vec<(i64, std::path::PathBuf)> = self
            .items
            .lock()
            .values()
            .filter_map(|entry| {
                let guard = entry.lock();
                if guard.playlist_id.as_deref() != Some(playlist_id.as_str())
                    || guard.status != DownloadStatus::Completed
                {
                    return None;
                }
                let path = guard.output_path.as_ref().map(std::path::PathBuf::from)?;
                Some((guard.playlist_index.unwrap_or(i64::MAX), path))
            })
            .collect();
        files.sort_by_key(|(index, _)| *index);

        let Some(first) = files.first().map(|(_, path)| path.clone()) else {
            return;
        };
        let Some(dir) = first.parent().map(std::path::Path::to_path_buf) else {
            return;
        };
        let paths: Vec<std::path::PathBuf> = files.into_iter().map(|(_, path)| path).collect();
        let _ = crate::engine::organizer::write_m3u8(&dir, &paths);
    }

    fn playlist_total(&self, playlist_id: Option<&str>) -> i64 {
        let Some(id) = playlist_id else {
            return 1;
        };
        self.items
            .lock()
            .values()
            .filter(|item| item.lock().playlist_id.as_deref() == Some(id))
            .count() as i64
    }


    fn persist(&self, item: &DownloadItem) {
        self.db.upsert_download(item).ok();
    }

    fn emit(&self, _item: &DownloadItem, event: DownloadEvent) {
        let _ = self.app.emit("download:event", &event);
    }

    fn emit_status(&self, item: &DownloadItem) {
        self.emit(
            item,
            DownloadEvent::Status {
                id: item.id.clone(),
                status: item.status,
            },
        );
    }
}

fn predicted_ext(format: &FormatSelection) -> String {
    match format.kind {
        MediaKind::Audio => format
            .audio_format
            .clone()
            .unwrap_or_else(|| "mp3".to_string()),
        MediaKind::Video => format
            .container
            .clone()
            .unwrap_or_else(|| "mp4".to_string()),
    }
}
