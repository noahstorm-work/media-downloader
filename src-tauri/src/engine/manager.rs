use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{bail, Result};
use chrono::{DateTime, Utc};
use parking_lot::{Mutex, RwLock};
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::db::Database;
use crate::engine::organizer::unique_path;
use crate::engine::ytdlp::{
    is_engine_stale_error, is_transient_error, is_youtube_rate_limit_error,
    is_youtube_session_rate_limit_error, is_youtube_url, YtDlp,
};
use crate::models::{
    AppSettings, DownloadEvent, DownloadItem, DownloadStatus, FormatSelection, MediaKind,
    PlaylistSyncLink, PlaylistSyncProfile,
};

/// How often in-flight progress is written to SQLite. Frequent enough to keep
/// a useful resume point after a crash, rare enough to stay off the hot path.
const PROGRESS_SAVE_INTERVAL: Duration = Duration::from_secs(2);

/// After a bot check, run one YouTube download at a time and leave this gap
/// between starts. The yt-dlp wiki recommends 5-10 seconds between requests
/// for exactly this reason; the gap is cheap compared with an hour-long block.
const YOUTUBE_START_GAP: Duration = Duration::from_secs(10);

/// Consecutive successful YouTube downloads after which pacing turns off and
/// the configured concurrency applies again. A later bot check turns it back
/// on and resets the count.
const PACING_RECOVERY_SUCCESSES: u32 = 3;

/// Cooldowns for consecutive bot checks, in seconds. YouTube's guest limit
/// clears within minutes for a short burst and can take an hour after a long
/// one, so each further check waits longer instead of retrying in a tight loop.
const BOT_CHECK_COOLDOWNS: [u64; 6] = [120, 300, 600, 1200, 2400, 3600];

/// YouTube's explicit session rate limit says it can last up to an hour, so
/// wait the whole window before the one automatic retry. A bot wall starts at
/// two minutes instead.
const YOUTUBE_SESSION_RATE_LIMIT_COOLDOWN: Duration = Duration::from_secs(3600);

fn bot_check_cooldown(streak: u32) -> Duration {
    let index = (streak.saturating_sub(1) as usize).min(BOT_CHECK_COOLDOWNS.len() - 1);
    Duration::from_secs(BOT_CHECK_COOLDOWNS[index])
}

fn describe_duration(duration: Duration) -> String {
    let minutes = duration.as_secs() / 60;
    if minutes == 1 {
        "1 minute".to_string()
    } else {
        format!("{minutes} minutes")
    }
}

/// YouTube rate-limit state shared by every download in this session.
#[derive(Clone, Copy, Default)]
struct YoutubeBackoff {
    /// No YouTube download starts before this instant.
    blocked_until: Option<Instant>,
    /// Earliest start for the next YouTube download while pacing is active.
    next_start: Option<Instant>,
    /// Consecutive bot checks; drives the cooldown length.
    streak: u32,
    /// A bot check turns on a slower pace: one YouTube download at a time.
    /// The address has just been flagged, so going straight back to several
    /// concurrent downloads would put it there again.
    pacing: bool,
    /// Consecutive successful YouTube downloads while pacing is active.
    paced_successes: u32,
}

impl YoutubeBackoff {
    /// Record a throttle (bot wall or session rate limit) and return the
    /// cool-down before YouTube starts again. Escalates the cool-down, turns
    /// on pacing and restarts the recovery count. A floor lets a session rate
    /// limit wait its full window without changing the bot-wall schedule.
    fn note_throttle(&mut self, now: Instant, minimum: Duration) -> Duration {
        self.streak = self.streak.saturating_add(1);
        let cooldown = bot_check_cooldown(self.streak).max(minimum);
        self.blocked_until = Some(now + cooldown);
        self.pacing = true;
        self.paced_successes = 0;
        cooldown
    }

    /// A YouTube download finished, so this address is serving requests again.
    /// Reset the escalation and, after a few successes in a row under pacing,
    /// return to the configured concurrency. Any cool-down another in-flight
    /// download just set is kept.
    fn note_success(&mut self) {
        self.streak = 0;
        if !self.pacing {
            return;
        }
        self.paced_successes = self.paced_successes.saturating_add(1);
        if self.paced_successes >= PACING_RECOVERY_SUCCESSES {
            self.pacing = false;
            self.paced_successes = 0;
            self.next_start = None;
        }
    }

    /// Cookies or a proxy were just configured: drop the cool-down, pacing
    /// and escalation so the next YouTube downloads start at the configured
    /// concurrency.
    fn release_hold(&mut self) {
        self.blocked_until = None;
        self.next_start = None;
        self.pacing = false;
        self.streak = 0;
        self.paced_successes = 0;
    }
}

/// Why a queued YouTube item may not start yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum YoutubeGate {
    Start,
    /// The cool-down ends at this instant.
    WaitUntil(Instant),
    /// Another YouTube download must finish first.
    WaitForRunning,
}

fn youtube_gate(now: Instant, backoff: &YoutubeBackoff, youtube_running: usize) -> YoutubeGate {
    if let Some(until) = backoff.blocked_until {
        if now < until {
            return YoutubeGate::WaitUntil(until);
        }
    }
    if backoff.pacing {
        if youtube_running >= 1 {
            return YoutubeGate::WaitForRunning;
        }
        if let Some(start) = backoff.next_start {
            if now < start {
                return YoutubeGate::WaitUntil(start);
            }
        }
    }
    YoutubeGate::Start
}

fn next_queue_priority(queued: impl IntoIterator<Item = i64>) -> i64 {
    queued.into_iter().max().unwrap_or(0).saturating_add(1)
}

struct QueuedCandidate {
    id: String,
    created_at: String,
    queue_priority: i64,
    playlist_index: Option<i64>,
    youtube: bool,
}

fn compare_created_at(a: &str, b: &str) -> Ordering {
    match (
        DateTime::parse_from_rfc3339(a),
        DateTime::parse_from_rfc3339(b),
    ) {
        (Ok(a), Ok(b)) => a.cmp(&b),
        _ => a.cmp(b),
    }
}

fn ranks_before(candidate: &QueuedCandidate, current: &QueuedCandidate) -> bool {
    if candidate.queue_priority != current.queue_priority {
        return candidate.queue_priority > current.queue_priority;
    }
    let created = compare_created_at(&candidate.created_at, &current.created_at);
    if created != Ordering::Equal {
        return created.is_lt();
    }
    candidate.playlist_index.unwrap_or(i64::MAX) < current.playlist_index.unwrap_or(i64::MAX)
}

fn choose_next<'a>(
    candidates: &'a [QueuedCandidate],
    now: Instant,
    backoff: &YoutubeBackoff,
    youtube_running: usize,
) -> (Option<&'a QueuedCandidate>, Option<Instant>) {
    let mut best: Option<&QueuedCandidate> = None;
    let mut wake_at: Option<Instant> = None;
    for candidate in candidates {
        if candidate.youtube {
            match youtube_gate(now, backoff, youtube_running) {
                YoutubeGate::Start => {}
                YoutubeGate::WaitUntil(at) => {
                    wake_at = Some(wake_at.map_or(at, |wake| wake.min(at)));
                    continue;
                }
                YoutubeGate::WaitForRunning => continue,
            }
        }
        let better = match best {
            None => true,
            Some(current) => ranks_before(candidate, current),
        };
        if better {
            best = Some(candidate);
        }
    }
    (best, wake_at)
}

fn prioritize_queued_item(
    items: &HashMap<String, Arc<Mutex<DownloadItem>>>,
    id: &str,
    persist: impl FnOnce(&DownloadItem) -> Result<()>,
) -> Result<DownloadItem> {
    let next = next_queue_priority(items.values().filter_map(|item| {
        let guard = item.lock();
        (guard.status == DownloadStatus::Queued).then_some(guard.queue_priority)
    }));
    let Some(entry) = items.get(id) else {
        bail!("download not found");
    };
    let mut guard = entry.lock();
    if guard.status != DownloadStatus::Queued {
        bail!("only queued downloads can be moved next");
    }
    let previous = guard.clone();
    guard.queue_priority = next;
    guard.updated_at = Utc::now().to_rfc3339();
    let snapshot = guard.clone();
    if let Err(err) = persist(&snapshot) {
        *guard = previous;
        return Err(err);
    }
    Ok(snapshot)
}

fn queued_order_cmp(a: &DownloadItem, b: &DownloadItem) -> Ordering {
    if a.queue_priority != b.queue_priority {
        return b.queue_priority.cmp(&a.queue_priority);
    }
    let created = compare_created_at(&a.created_at, &b.created_at);
    if created != Ordering::Equal {
        return created;
    }
    a.playlist_index
        .unwrap_or(i64::MAX)
        .cmp(&b.playlist_index.unwrap_or(i64::MAX))
}

fn reorder_queued_items(
    items: &HashMap<String, Arc<Mutex<DownloadItem>>>,
    ids: &[String],
    persist: impl FnOnce(&[DownloadItem]) -> Result<()>,
) -> Result<Vec<DownloadItem>> {
    if ids.is_empty() {
        bail!("queue order cannot be empty");
    }
    let mut seen = HashSet::new();
    for id in ids {
        if !seen.insert(id.as_str()) {
            bail!("duplicate download id in queue order");
        }
        let Some(entry) = items.get(id) else {
            bail!("download not found");
        };
        if entry.lock().status != DownloadStatus::Queued {
            bail!("only queued downloads can be reordered");
        }
    }

    // Lock every row in a stable order so two reorders cannot deadlock.
    let mut all: Vec<(String, Arc<Mutex<DownloadItem>>)> = items
        .iter()
        .map(|(id, item)| (id.clone(), item.clone()))
        .collect();
    all.sort_by(|a, b| a.0.cmp(&b.0));
    let mut guards: Vec<(String, parking_lot::MutexGuard<'_, DownloadItem>)> = all
        .iter()
        .map(|(id, item)| (id.clone(), item.lock()))
        .collect();

    let mut requested = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(index) = guards.iter().position(|(entry_id, _)| entry_id == id) else {
            bail!("download not found");
        };
        if guards[index].1.status != DownloadStatus::Queued {
            bail!("only queued downloads can be reordered");
        }
        requested.push(index);
    }
    let requested_set: HashSet<usize> = requested.iter().copied().collect();
    let mut remaining: Vec<usize> = guards
        .iter()
        .enumerate()
        .filter_map(|(index, (_, item))| {
            (item.status == DownloadStatus::Queued && !requested_set.contains(&index))
                .then_some(index)
        })
        .collect();
    remaining.sort_by(|&a, &b| {
        queued_order_cmp(&guards[a].1, &guards[b].1).then_with(|| guards[a].0.cmp(&guards[b].0))
    });
    let order: Vec<usize> = requested.into_iter().chain(remaining).collect();
    let total = order.len();
    let now = Utc::now().to_rfc3339();
    let mut previous = Vec::new();
    let mut changed = Vec::new();
    for (position, index) in order.into_iter().enumerate() {
        let next_priority = (total - position) as i64;
        let guard = &mut guards[index].1;
        if guard.queue_priority != next_priority {
            previous.push((index, guard.clone()));
            guard.queue_priority = next_priority;
            guard.updated_at = now.clone();
            changed.push(guard.clone());
        }
    }
    if changed.is_empty() {
        return Ok(Vec::new());
    }
    if let Err(err) = persist(&changed) {
        for (index, snapshot) in previous {
            *guards[index].1 = snapshot;
        }
        return Err(err);
    }
    Ok(changed)
}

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
    /// Output paths that are already claimed by an in-flight download. Without
    /// this, two downloads with the same title could pick the same file.
    reserved: Mutex<HashSet<PathBuf>>,
    /// Ids removed while their process was still shutting down. The finishing
    /// task checks this so a removed item is never persisted again.
    removed: Mutex<HashSet<String>>,
    /// Serializes scheduler passes so two concurrent `add` calls cannot both
    /// start downloads and exceed the concurrency limit.
    scheduler: tokio::sync::Mutex<()>,
    /// YouTube cool-down and pacing after a bot check.
    youtube: Mutex<YoutubeBackoff>,
    /// Items that already used their one automatic retry after a bot check, so
    /// a still-blocked address does not retry forever.
    bot_retried: Mutex<HashSet<String>>,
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
            reserved: Mutex::new(HashSet::new()),
            removed: Mutex::new(HashSet::new()),
            scheduler: tokio::sync::Mutex::new(()),
            youtube: Mutex::new(YoutubeBackoff::default()),
            bot_retried: Mutex::new(HashSet::new()),
        })
    }

    pub fn load_existing(self: &Arc<Self>, resume_on_launch: bool) -> Result<()> {
        self.db.reset_interrupted(resume_on_launch)?;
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

    pub fn add(
        self: &Arc<Self>,
        url: String,
        format: FormatSelection,
        meta: ItemMeta,
    ) -> Result<DownloadItem> {
        let item = self.insert(url, format, meta)?;
        self.spawn_schedule();
        Ok(item)
    }

    /// Insert every playlist entry first, then schedule once. Scheduling after
    /// the batch is important: the playlist total (used for zero padding and
    /// track totals) must be known before the first item starts.
    ///
    /// The rows are written in one transaction and no per-entry event is
    /// emitted: a 3000-video playlist used to cost thousands of commits and
    /// thousands of UI updates while the window waited. The caller reloads the
    /// queue as soon as this returns, and the scheduler still announces the
    /// items it actually starts.
    pub fn add_batch(
        self: &Arc<Self>,
        entries: Vec<(String, FormatSelection, ItemMeta)>,
    ) -> Result<Vec<DownloadItem>> {
        let items: Vec<DownloadItem> = entries
            .into_iter()
            .map(|(url, format, meta)| Self::new_item(url, format, meta))
            .collect();
        self.db.upsert_downloads(&items)?;
        {
            let mut map = self.items.lock();
            for item in &items {
                map.insert(item.id.clone(), Arc::new(Mutex::new(item.clone())));
            }
        }
        self.spawn_schedule();
        Ok(items)
    }

    /// Queue a fresh playlist while storing its sync profile and links in the
    /// same database transaction as the queued rows.
    pub fn add_playlist_batch(
        self: &Arc<Self>,
        playlist_id: &str,
        media_kind: MediaKind,
        entries: Vec<(String, String, FormatSelection, ItemMeta)>,
        profile: PlaylistSyncProfile,
    ) -> Result<Vec<DownloadItem>> {
        let items: Vec<DownloadItem> = entries
            .iter()
            .map(|(_, url, format, meta)| {
                Self::new_item(
                    url.clone(),
                    format.clone(),
                    ItemMeta {
                        title: meta.title.clone(),
                        thumbnail: meta.thumbnail.clone(),
                        uploader: meta.uploader.clone(),
                        duration: meta.duration,
                        playlist_id: meta.playlist_id.clone(),
                        playlist_title: meta.playlist_title.clone(),
                        playlist_index: meta.playlist_index,
                    },
                )
            })
            .collect();
        let mut seen: HashMap<String, i64> = HashMap::new();
        let links: Vec<PlaylistSyncLink> = entries
            .iter()
            .zip(items.iter())
            .map(|((item_id, url, _format, _), item)| {
                let base = if item_id.trim().is_empty() {
                    crate::engine::playlist_sync::canonical_url(url)
                } else {
                    item_id.clone()
                };
                let count = seen.entry(base.clone()).or_insert(0);
                *count += 1;
                let key = if *count == 1 {
                    base
                } else {
                    format!("{base}#{}", *count)
                };
                PlaylistSyncLink {
                    playlist_id: playlist_id.to_string(),
                    media_kind,
                    item_id: key,
                    url: url.clone(),
                    download_id: item.id.clone(),
                }
            })
            .collect();
        self.db.commit_queue_playlist(&profile, &links, &items)?;
        {
            let mut map = self.items.lock();
            for item in &items {
                map.insert(item.id.clone(), Arc::new(Mutex::new(item.clone())));
            }
        }
        self.spawn_schedule();
        Ok(items)
    }

    /// Apply the database half of a sync: profiles, links, removals, updated
    /// rows, new queued rows and journal clearing commit together, then the
    /// in-memory queue is updated to match.
    #[allow(clippy::too_many_arguments)]
    pub fn commit_sync_apply(
        self: &Arc<Self>,
        profiles: &[PlaylistSyncProfile],
        replaced_links: &[(String, MediaKind, Vec<PlaylistSyncLink>)],
        delete_ids: &[String],
        updated: &[DownloadItem],
        new_items: &[DownloadItem],
        journal_plan: &str,
    ) -> Result<()> {
        self.db.commit_playlist_sync(
            profiles,
            replaced_links,
            delete_ids,
            updated,
            new_items,
            Some(journal_plan),
        )?;
        {
            let mut map = self.items.lock();
            let mut paused = self.paused.lock();
            for id in delete_ids {
                map.remove(id);
                paused.remove(id);
            }
            for item in updated {
                map.insert(item.id.clone(), Arc::new(Mutex::new(item.clone())));
            }
            for item in new_items {
                map.insert(item.id.clone(), Arc::new(Mutex::new(item.clone())));
            }
        }
        if !new_items.is_empty() {
            self.spawn_schedule();
        }
        Ok(())
    }

    fn new_item(url: String, format: FormatSelection, meta: ItemMeta) -> DownloadItem {
        let now = Utc::now().to_rfc3339();
        DownloadItem {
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
            interrupted: false,
            queue_priority: 0,
            playlist_id: meta.playlist_id,
            playlist_index: meta.playlist_index,
            playlist_title: meta.playlist_title,
            created_at: now.clone(),
            updated_at: now,
            raw_log: String::new(),
        }
    }

    fn insert(&self, url: String, format: FormatSelection, meta: ItemMeta) -> Result<DownloadItem> {
        let item = Self::new_item(url, format, meta);
        self.db.upsert_download(&item)?;
        self.items
            .lock()
            .insert(item.id.clone(), Arc::new(Mutex::new(item.clone())));
        self.emit_status(&item);
        Ok(item)
    }

    fn status_of(&self, id: &str) -> Option<DownloadStatus> {
        self.items.lock().get(id).map(|item| item.lock().status)
    }

    /// Pause a download. Items that are not waiting or running are left alone,
    /// so bulk actions cannot "pause" something that already finished.
    pub fn pause(&self, id: &str) {
        if !matches!(
            self.status_of(id),
            Some(DownloadStatus::Queued | DownloadStatus::Downloading)
        ) {
            return;
        }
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

    /// Resume a paused or cancelled download, or retry a failed one.
    pub fn resume(self: &Arc<Self>, id: &str) {
        if !matches!(
            self.status_of(id),
            Some(DownloadStatus::Paused | DownloadStatus::Failed | DownloadStatus::Cancelled)
        ) {
            return;
        }
        self.paused.lock().remove(id);
        if let Some(item) = self.items.lock().get(id).cloned() {
            let mut guard = item.lock();
            // Retrying a failure starts fresh; resuming a pause keeps the
            // partial progress and log so the user can see where it stopped.
            let retrying = guard.status == DownloadStatus::Failed;
            guard.status = DownloadStatus::Queued;
            guard.error = None;
            if retrying {
                guard.progress = 0.0;
                guard.speed = None;
                guard.eta = None;
                guard.downloaded_size = None;
                guard.raw_log.clear();
            }
            guard.updated_at = Utc::now().to_rfc3339();
            let snapshot = guard.clone();
            drop(guard);
            self.persist(&snapshot);
            self.emit_status(&snapshot);
        }
        self.spawn_schedule();
    }

    /// Move a queued item ahead of every other waiting item, persist the
    /// choice and let the scheduler start it as soon as a slot is free.
    pub fn prioritize(self: &Arc<Self>, id: &str) -> Result<DownloadItem> {
        let snapshot = {
            let items = self.items.lock();
            prioritize_queued_item(&items, id, |item| self.db.upsert_download(item))?
        };
        self.spawn_schedule();
        Ok(snapshot)
    }

    /// Persist an explicit queue order (front to back) for every queued row
    /// so moves survive a restart and match the scheduler's priority order.
    pub fn reorder(self: &Arc<Self>, ids: &[String]) -> Result<Vec<DownloadItem>> {
        let snapshots = {
            let items = self.items.lock();
            reorder_queued_items(&items, ids, |changed| self.db.upsert_downloads(changed))?
        };
        self.spawn_schedule();
        Ok(snapshots)
    }

    pub fn cancel(&self, id: &str) {
        if !matches!(
            self.status_of(id),
            Some(DownloadStatus::Queued | DownloadStatus::Downloading | DownloadStatus::Paused)
        ) {
            return;
        }
        self.paused.lock().remove(id);
        if let Some(cancel) = self.cancel.lock().get(id).cloned() {
            cancel.cancel();
        }
        if let Some(item) = self.items.lock().get(id).cloned() {
            let mut guard = item.lock();
            guard.status = DownloadStatus::Cancelled;
            guard.interrupted = false;
            guard.updated_at = Utc::now().to_rfc3339();
            let snapshot = guard.clone();
            drop(guard);
            self.persist(&snapshot);
            self.emit_status(&snapshot);
        }
    }

    /// Bulk variants used by the queue's "pause all" / "stop all" actions.
    /// Each item still persists and emits its own status event, so the UI can
    /// show exactly which downloads changed.
    pub fn pause_many(&self, ids: &[String]) {
        for id in ids {
            self.pause(id);
        }
    }

    pub fn resume_many(self: &Arc<Self>, ids: &[String]) {
        for id in ids {
            self.resume(id);
        }
    }

    pub fn cancel_many(&self, ids: &[String]) {
        for id in ids {
            self.cancel(id);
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
        self.paused.lock().remove(id);
        self.removed.lock().insert(id.to_string());
        if let Some(cancel) = self.cancel.lock().get(id).cloned() {
            cancel.cancel();
        }
        self.db.delete_download(id)?;
        self.items.lock().remove(id);
        Ok(())
    }

    /// Completed downloads whose output file has moved or been deleted.
    pub fn missing_outputs(&self) -> Vec<String> {
        self.items
            .lock()
            .values()
            .filter_map(|item| {
                let item = item.lock();
                if item.status != DownloadStatus::Completed {
                    return None;
                }
                let path = item.output_path.as_deref()?;
                if Path::new(path).exists() {
                    None
                } else {
                    Some(item.id.clone())
                }
            })
            .collect()
    }

    /// Re-run the scheduler (e.g. after settings changed).
    pub fn kick(self: &Arc<Self>) {
        self.spawn_schedule();
    }

    /// Record a YouTube throttle and return the cool-down before YouTube
    /// starts again. Session rate limits wait at least an hour.
    fn note_youtube_throttle(&self, session_rate_limited: bool) -> Duration {
        let minimum = if session_rate_limited {
            YOUTUBE_SESSION_RATE_LIMIT_COOLDOWN
        } else {
            Duration::ZERO
        };
        self.youtube.lock().note_throttle(Instant::now(), minimum)
    }

    /// A YouTube download finished, so this address is serving requests again.
    fn note_youtube_success(&self) {
        self.youtube.lock().note_success();
    }

    /// Cookies or a proxy were just configured. Drop the YouTube gate and
    /// retry the items waiting on a throttle, so the new source is used now
    /// instead of at the end of the cool-down.
    pub fn release_youtube_hold(self: &Arc<Self>) {
        self.youtube.lock().release_hold();

        let waiting: Vec<String> = self.bot_retried.lock().iter().cloned().collect();
        for id in waiting {
            let failed_on_bot_check = {
                let items = self.items.lock();
                match items.get(&id) {
                    Some(item) => {
                        let guard = item.lock();
                        guard.status == DownloadStatus::Failed
                            && guard
                                .error
                                .as_deref()
                                .is_some_and(is_youtube_rate_limit_error)
                    }
                    None => false,
                }
            };
            if failed_on_bot_check {
                self.resume(&id);
            }
        }
        self.spawn_schedule();
    }

    /// Retry a throttled item after its cool-down. resume() ignores items the
    /// user paused, cancelled or removed in the meantime.
    fn schedule_resume(self: &Arc<Self>, id: String, after: Duration) {
        let manager = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(after).await;
            manager.resume(&id);
        });
    }

    /// Wake the scheduler when a YouTube gate opens, so a queue whose only
    /// remaining items are YouTube resumes without a user action.
    fn schedule_wake(self: &Arc<Self>, at: Instant) {
        let manager = self.clone();
        let delay = at.saturating_duration_since(Instant::now());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            manager.spawn_schedule();
        });
    }

    fn spawn_schedule(self: &Arc<Self>) {
        let manager = self.clone();
        tauri::async_runtime::spawn(async move {
            let _guard = manager.scheduler.lock().await;
            manager.schedule().await;
        });
    }

    async fn schedule(self: &Arc<Self>) {
        let concurrency = self.settings.read().concurrency.max(1) as usize;
        loop {
            let now = Instant::now();
            let backoff = {
                let mut backoff = self.youtube.lock();
                if backoff.blocked_until.is_some_and(|until| until <= now) {
                    backoff.blocked_until = None;
                }
                *backoff
            };

            // Pacing counts only YouTube downloads, and only after the first
            // bot check. Other sites keep their full concurrency.
            let youtube_running = if backoff.pacing {
                self.items
                    .lock()
                    .values()
                    .filter(|item| {
                        let guard = item.lock();
                        guard.status == DownloadStatus::Downloading && is_youtube_url(&guard.url)
                    })
                    .count()
            } else {
                0
            };

            let next = {
                let items = self.items.lock();
                if *self.running.lock() >= concurrency {
                    break;
                }

                let in_flight: HashSet<String> = self.cancel.lock().keys().cloned().collect();
                let candidates: Vec<QueuedCandidate> = items
                    .values()
                    .filter_map(|item| {
                        let guard = item.lock();
                        if guard.status != DownloadStatus::Queued {
                            return None;
                        }
                        // A paused/removed item whose process is still shutting
                        // down must not be started a second time. Its completion
                        // callback removes the token and reschedules.
                        if in_flight.contains(&guard.id) {
                            return None;
                        }
                        Some(QueuedCandidate {
                            id: guard.id.clone(),
                            created_at: guard.created_at.clone(),
                            queue_priority: guard.queue_priority,
                            playlist_index: guard.playlist_index,
                            youtube: is_youtube_url(&guard.url),
                        })
                    })
                    .collect();

                let (chosen, wake_at) = choose_next(&candidates, now, &backoff, youtube_running);
                let Some(chosen) = chosen else {
                    if let Some(at) = wake_at {
                        self.schedule_wake(at);
                    }
                    break;
                };
                let Some(item) = items.get(&chosen.id).cloned() else {
                    break;
                };

                let snapshot = {
                    let mut guard = item.lock();
                    guard.status = DownloadStatus::Downloading;
                    guard.updated_at = Utc::now().to_rfc3339();
                    guard.clone()
                };
                *self.running.lock() += 1;
                if backoff.pacing && is_youtube_url(&snapshot.url) {
                    self.youtube.lock().next_start = Some(Instant::now() + YOUTUBE_START_GAP);
                }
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

    fn spawn_download(self: &Arc<Self>, item: Arc<Mutex<DownloadItem>>, cancel: CancellationToken) {
        let manager = self.clone();
        tauri::async_runtime::spawn(async move {
            let result = manager.run_download(&item, cancel.clone()).await;
            let finished_id = item.lock().id.clone();
            manager.cancel.lock().remove(&finished_id);
            {
                let mut running = manager.running.lock();
                *running = running.saturating_sub(1);
            }

            // The user removed this item while it was running: do not write it
            // back to the database when the process finishes.
            if !manager.items.lock().contains_key(&finished_id)
                || manager.removed.lock().contains(&finished_id)
            {
                manager.removed.lock().remove(&finished_id);
                manager.spawn_schedule();
                return;
            }

            let mut guard = item.lock();
            match result {
                Ok(path) => {
                    guard.status = DownloadStatus::Completed;
                    guard.progress = 100.0;
                    guard.output_path = Some(path);
                    guard.error = None;
                    guard.interrupted = false;
                    guard.updated_at = Utc::now().to_rfc3339();
                    if is_youtube_url(&guard.url) {
                        manager.note_youtube_success();
                    }
                    manager.bot_retried.lock().remove(&guard.id);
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
                            guard.interrupted = false;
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
            manager.spawn_schedule();
        });
    }

    async fn run_download(
        self: &Arc<Self>,
        item: &Arc<Mutex<DownloadItem>>,
        cancel: CancellationToken,
    ) -> Result<String> {
        let (id, url, format, playlist_index, playlist_id, playlist_title, title, uploader) = {
            let mut guard = item.lock();
            // Each attempt owns its log so a retry never mixes the previous
            // failure output into the new run. Progress is kept: a row that
            // was interrupted shows where it stopped until yt-dlp reports the
            // real position, and a fresh row is already at zero.
            guard.speed = None;
            guard.eta = None;
            guard.error = None;
            guard.raw_log.clear();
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
        let max_index = if playlist_index.is_some() {
            self.playlist_max_index(playlist_id.as_deref())
        } else {
            1
        };
        // Same renderer the sync planner uses, so a preview's rename list and
        // real downloads cannot drift apart.
        let output = crate::engine::playlist_sync::render_download_path(
            &settings,
            &format,
            title.as_deref(),
            uploader.as_deref(),
            playlist_title.as_deref(),
            playlist_index,
            max_index,
        );
        let output = self.reserve_path(&output);
        if let Some(parent) = output.parent() {
            tokio::fs::create_dir_all(parent).await.ok();
        }

        let (tx, mut rx) = mpsc::unbounded_channel();
        let app = self.app.clone();
        let item_events = item.clone();
        let progress_db = self.db.clone();
        let forward = tauri::async_runtime::spawn(async move {
            let mut saved_at = Instant::now();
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
                        // A quit or crash should not throw away how far this
                        // file got. Writing every event would hammer the
                        // database, so keep the newest values and flush on a
                        // timer.
                        if saved_at.elapsed() >= PROGRESS_SAVE_INTERVAL {
                            let snapshot = guard.clone();
                            drop(guard);
                            progress_db.update_progress(&snapshot).ok();
                            saved_at = Instant::now();
                        }
                    }
                    DownloadEvent::Log { line, .. } => {
                        let mut guard = item_events.lock();
                        append_log(&mut guard.raw_log, line);
                    }
                    _ => {}
                }
                let _ = app.emit("download:event", &event);
            }
        });

        let track =
            playlist_index.map(|index| (index, self.playlist_total(playlist_id.as_deref())));
        let limit_rate = settings.bandwidth_limit.clone();
        let mut result = self
            .ytdlp
            .run(
                &id,
                &url,
                &format,
                &output,
                track,
                limit_rate.as_deref(),
                &tx,
                cancel.clone(),
            )
            .await;

        // One automatic retry rides out rate limits and network blips, which is
        // what usually fails a single track in a long playlist. yt-dlp resumes
        // the partial file, so the second attempt costs little.
        let transient = result
            .as_ref()
            .err()
            .is_some_and(|err| is_transient_error(&err.to_string()));
        if transient && !cancel.is_cancelled() {
            let _ = tx.send(DownloadEvent::Log {
                id: id.clone(),
                line: "Temporary error, retrying once...".to_string(),
            });
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            if !cancel.is_cancelled() {
                result = self
                    .ytdlp
                    .run(
                        &id,
                        &url,
                        &format,
                        &output,
                        track,
                        limit_rate.as_deref(),
                        &tx,
                        cancel.clone(),
                    )
                    .await;
            }
        }

        // YouTube's bot wall and explicit session rate limit are throttles on
        // this address/session, not a broken video. Pause YouTube starts, then
        // retry this item once after the cool-down. Cookies or a proxy set in
        // the meantime release the hold and are picked up by the retry because
        // base_command reads them fresh.
        let throttle = result
            .as_ref()
            .err()
            .map(|err| err.to_string())
            .filter(|message| is_youtube_rate_limit_error(message));
        if let Some(message) = throttle {
            let session_rate_limited = is_youtube_session_rate_limit_error(&message);
            if is_youtube_url(&url) && !cancel.is_cancelled() {
                let cooldown = self.note_youtube_throttle(session_rate_limited);
                let line = if session_rate_limited {
                    format!(
                        "YouTube rate-limited this session. Pausing YouTube downloads for {} and retrying once afterwards...",
                        describe_duration(cooldown)
                    )
                } else {
                    format!(
                        "YouTube is limiting downloads from this network. Pausing YouTube downloads for {} and retrying once afterwards...",
                        describe_duration(cooldown)
                    )
                };
                let _ = tx.send(DownloadEvent::Log {
                    id: id.clone(),
                    line,
                });
                if self.bot_retried.lock().insert(id.clone()) {
                    self.schedule_resume(id.clone(), cooldown);
                }
            }
        }

        // A stale extractor fails with "Unable to extract ..." and retrying
        // cannot fix it. Ask yt-dlp to update itself once, then retry only if
        // the binary actually moved. That keeps a site-wide breakage from
        // turning into an endless loop on every queued item.
        let stale = result
            .as_ref()
            .err()
            .is_some_and(|err| is_engine_stale_error(&err.to_string()));
        if stale && !cancel.is_cancelled() {
            let _ = tx.send(DownloadEvent::Log {
                id: id.clone(),
                line: "yt-dlp could not read this page; checking for an engine update..."
                    .to_string(),
            });
            match self.ytdlp.self_update(false).await {
                Ok(outcome) if outcome.changed => {
                    let version = outcome
                        .version
                        .clone()
                        .unwrap_or_else(|| "the new build".to_string());
                    let _ = tx.send(DownloadEvent::Log {
                        id: id.clone(),
                        line: format!("yt-dlp updated to {version}, retrying..."),
                    });
                    if !cancel.is_cancelled() {
                        result = self
                            .ytdlp
                            .run(
                                &id,
                                &url,
                                &format,
                                &output,
                                track,
                                limit_rate.as_deref(),
                                &tx,
                                cancel.clone(),
                            )
                            .await;
                    }
                }
                Ok(_) => {
                    let _ = tx.send(DownloadEvent::Log {
                        id: id.clone(),
                        line: "yt-dlp is already up to date.".to_string(),
                    });
                }
                Err(err) => {
                    let _ = tx.send(DownloadEvent::Log {
                        id: id.clone(),
                        line: format!("yt-dlp update failed: {err}"),
                    });
                }
            }
        }

        drop(tx);
        let _ = forward.await;
        self.release_path(&output);

        result.map(|path| path.to_string_lossy().to_string())
    }

    fn reserve_path(&self, base: &Path) -> PathBuf {
        let mut reserved = self.reserved.lock();
        let mut candidate = unique_path(base);
        let stem = base
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let ext = base
            .extension()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let parent = base.parent().unwrap_or_else(|| Path::new(""));
        let mut counter = 1;
        while reserved.contains(&candidate) {
            let name = if ext.is_empty() {
                format!("{} ({})", stem, counter)
            } else {
                format!("{} ({}).{}", stem, counter, ext)
            };
            candidate = parent.join(name);
            counter += 1;
        }
        reserved.insert(candidate.clone());
        candidate
    }

    fn release_path(&self, path: &Path) {
        self.reserved.lock().remove(path);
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

        let kind = item.format.kind;
        // Once a playlist is tracked, only files linked to the live playlist
        // belong in its list; unlinked legacy duplicates stay out of it.
        let linked_ids: Option<HashSet<String>> = self
            .db
            .get_sync_links(&playlist_id)
            .ok()
            .map(|links| {
                links
                    .into_iter()
                    .filter(|link| link.media_kind == kind)
                    .map(|link| link.download_id)
                    .collect::<HashSet<_>>()
            })
            .filter(|ids| !ids.is_empty());
        let mut files: Vec<(i64, PathBuf)> = self
            .items
            .lock()
            .values()
            .filter_map(|entry| {
                let guard = entry.lock();
                if guard.playlist_id.as_deref() != Some(playlist_id.as_str())
                    || guard.format.kind != kind
                    || guard.status != DownloadStatus::Completed
                    || linked_ids
                        .as_ref()
                        .map(|ids| !ids.contains(&guard.id))
                        .unwrap_or(false)
                {
                    return None;
                }
                let path = guard.output_path.as_ref().map(PathBuf::from)?;
                Some((guard.playlist_index.unwrap_or(i64::MAX), path))
            })
            .collect();
        files.sort_by_key(|(index, _)| *index);

        let Some(first) = files.first().map(|(_, path)| path.clone()) else {
            return;
        };
        let Some(dir) = first.parent().map(Path::to_path_buf) else {
            return;
        };
        let paths: Vec<PathBuf> = files.into_iter().map(|(_, path)| path).collect();
        let title = item
            .playlist_title
            .clone()
            .unwrap_or_else(|| "playlist".to_string());
        let name = crate::engine::playlist_sync::m3u8_stem(&title, kind);
        if let Ok(path) = crate::engine::organizer::write_m3u8(&dir, &paths, &name) {
            // Remember the managed list so a later sync can move or remove it.
            let _ =
                self.db
                    .set_sync_profile_m3u8(&playlist_id, kind, Some(&path.to_string_lossy()));
        }
    }

    fn playlist_total(&self, playlist_id: Option<&str>) -> i64 {
        let Some(id) = playlist_id else {
            return 1;
        };
        self.items
            .lock()
            .values()
            .filter(|item| item.lock().playlist_id.as_deref() == Some(id))
            .count()
            .max(1) as i64
    }

    fn playlist_max_index(&self, playlist_id: Option<&str>) -> i64 {
        let Some(id) = playlist_id else {
            return 1;
        };
        self.items
            .lock()
            .values()
            .filter_map(|item| {
                let guard = item.lock();
                if guard.playlist_id.as_deref() == Some(id) {
                    guard.playlist_index
                } else {
                    None
                }
            })
            .max()
            .unwrap_or(1)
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

/// Keep the raw log bounded so a long download cannot grow memory or the
/// database without limit. The newest lines are the ones that matter.
fn append_log(log: &mut String, line: &str) {
    const MAX: usize = 200_000;
    log.push_str(line);
    log.push('\n');
    if log.len() <= MAX {
        return;
    }
    let mut start = log.len() - MAX;
    while start < log.len() && !log.is_char_boundary(start) {
        start += 1;
    }
    if let Some(offset) = log[start..].find('\n') {
        start += offset + 1;
    }
    log.drain(..start);
}

#[cfg(test)]
mod backoff_tests {
    use std::time::{Duration, Instant};

    use super::{
        bot_check_cooldown, describe_duration, youtube_gate, YoutubeBackoff, YoutubeGate,
        PACING_RECOVERY_SUCCESSES, YOUTUBE_SESSION_RATE_LIMIT_COOLDOWN, YOUTUBE_START_GAP,
    };

    #[test]
    fn bot_check_cooldowns_grow_and_stop_at_an_hour() {
        assert_eq!(bot_check_cooldown(1), Duration::from_secs(120));
        assert_eq!(bot_check_cooldown(2), Duration::from_secs(300));
        assert_eq!(bot_check_cooldown(3), Duration::from_secs(600));
        assert_eq!(bot_check_cooldown(4), Duration::from_secs(1200));
        assert_eq!(bot_check_cooldown(5), Duration::from_secs(2400));
        assert_eq!(bot_check_cooldown(6), Duration::from_secs(3600));
        assert_eq!(bot_check_cooldown(99), Duration::from_secs(3600));
        // A missing streak is treated as the first check, never as zero wait.
        assert_eq!(bot_check_cooldown(0), Duration::from_secs(120));
    }

    #[test]
    fn cooldown_wording_reads_as_minutes() {
        assert_eq!(describe_duration(Duration::from_secs(60)), "1 minute");
        assert_eq!(describe_duration(Duration::from_secs(300)), "5 minutes");
        assert_eq!(describe_duration(Duration::from_secs(3600)), "60 minutes");
    }

    #[test]
    fn a_bot_check_holds_youtube_until_the_cooldown_ends() {
        let now = Instant::now();
        let backoff = YoutubeBackoff {
            blocked_until: Some(now + Duration::from_secs(120)),
            ..YoutubeBackoff::default()
        };
        assert_eq!(
            youtube_gate(now, &backoff, 0),
            YoutubeGate::WaitUntil(now + Duration::from_secs(120))
        );
        assert_eq!(
            youtube_gate(now + Duration::from_secs(121), &backoff, 0),
            YoutubeGate::Start
        );
    }

    #[test]
    fn session_rate_limits_wait_an_hour_before_retrying() {
        let now = Instant::now();
        let mut backoff = YoutubeBackoff::default();
        let cooldown = backoff.note_throttle(now, YOUTUBE_SESSION_RATE_LIMIT_COOLDOWN);
        assert_eq!(cooldown, Duration::from_secs(3600));
        assert_eq!(
            youtube_gate(now + Duration::from_secs(3599), &backoff, 0),
            YoutubeGate::WaitUntil(now + Duration::from_secs(3600))
        );
        assert_eq!(
            youtube_gate(now + Duration::from_secs(3601), &backoff, 0),
            YoutubeGate::Start
        );
        assert!(backoff.pacing, "a session rate limit also turns on pacing");
    }

    #[test]
    fn pacing_allows_one_youtube_download_and_spaces_starts() {
        let now = Instant::now();
        let pacing = YoutubeBackoff {
            pacing: true,
            ..YoutubeBackoff::default()
        };
        assert_eq!(youtube_gate(now, &pacing, 0), YoutubeGate::Start);
        assert_eq!(youtube_gate(now, &pacing, 1), YoutubeGate::WaitForRunning);
        assert_eq!(
            youtube_gate(now, &pacing, 0),
            YoutubeGate::Start,
            "a finished download releases the next one"
        );

        let spaced = YoutubeBackoff {
            pacing: true,
            next_start: Some(now + Duration::from_secs(10)),
            ..YoutubeBackoff::default()
        };
        assert_eq!(
            youtube_gate(now, &spaced, 0),
            YoutubeGate::WaitUntil(now + Duration::from_secs(10))
        );
    }

    #[test]
    fn downloads_before_the_first_bot_check_are_not_paced() {
        let now = Instant::now();
        assert_eq!(
            youtube_gate(now, &YoutubeBackoff::default(), 3),
            YoutubeGate::Start
        );
    }

    #[test]
    fn pacing_recovers_after_consecutive_successes() {
        let now = Instant::now();
        let mut backoff = YoutubeBackoff::default();
        backoff.note_success();
        assert!(!backoff.pacing, "successes before a bot check do not pace");

        let cooldown = backoff.note_throttle(now, Duration::ZERO);
        assert_eq!(cooldown, Duration::from_secs(120));
        assert!(backoff.pacing);
        assert_eq!(backoff.paced_successes, 0);

        for expected in 1..PACING_RECOVERY_SUCCESSES {
            backoff.note_success();
            assert_eq!(backoff.paced_successes, expected);
            assert!(backoff.pacing, "still paced after {expected} successes");
        }
        backoff.next_start = Some(now + YOUTUBE_START_GAP);
        backoff.note_success();
        assert!(!backoff.pacing, "configured concurrency returns");
        assert_eq!(backoff.paced_successes, 0);
        assert_eq!(backoff.next_start, None);
        assert_eq!(backoff.streak, 0);
        let after_cooldown = now + Duration::from_secs(121);
        assert_eq!(
            youtube_gate(after_cooldown, &backoff, 3),
            YoutubeGate::Start,
            "several YouTube downloads may run at once again"
        );
    }

    #[test]
    fn another_bot_check_restarts_pacing_recovery() {
        let now = Instant::now();
        let mut backoff = YoutubeBackoff::default();
        backoff.note_throttle(now, Duration::ZERO);
        backoff.note_success();
        backoff.note_success();
        assert_eq!(backoff.paced_successes, 2);

        // The successes reset the cool-down streak, not just the pacing count.
        let cooldown = backoff.note_throttle(now, Duration::ZERO);
        assert_eq!(cooldown, Duration::from_secs(120));
        assert!(backoff.pacing);
        assert_eq!(
            backoff.paced_successes, 0,
            "two successes before the new check do not count toward recovery"
        );

        for _ in 0..PACING_RECOVERY_SUCCESSES - 1 {
            backoff.note_success();
            assert!(backoff.pacing);
        }
        backoff.note_success();
        assert!(!backoff.pacing);
    }

    #[test]
    fn setting_cookies_or_proxy_releases_hold_and_pacing() {
        let now = Instant::now();
        let mut backoff = YoutubeBackoff::default();
        backoff.note_throttle(now, Duration::ZERO);
        backoff.note_throttle(now, Duration::ZERO);
        backoff.next_start = Some(now + YOUTUBE_START_GAP);

        backoff.release_hold();
        assert_eq!(backoff.blocked_until, None);
        assert_eq!(backoff.next_start, None);
        assert!(!backoff.pacing);
        assert_eq!(backoff.streak, 0);
        assert_eq!(backoff.paced_successes, 0);
        assert_eq!(youtube_gate(now, &backoff, 3), YoutubeGate::Start);

        // A later bot check starts the escalation from the first cooldown.
        assert_eq!(
            backoff.note_throttle(now, Duration::ZERO),
            Duration::from_secs(120)
        );
    }
}

#[cfg(test)]
mod queue_order_tests {
    use std::time::{Duration, Instant};

    use super::{choose_next, next_queue_priority, QueuedCandidate, YoutubeBackoff};

    fn candidate_at(
        id: &str,
        priority: i64,
        created_at: &str,
        youtube: bool,
        playlist_index: Option<i64>,
    ) -> QueuedCandidate {
        QueuedCandidate {
            id: id.to_string(),
            created_at: created_at.to_string(),
            queue_priority: priority,
            playlist_index,
            youtube,
        }
    }

    fn candidate(id: &str, priority: i64, created_at: &str, youtube: bool) -> QueuedCandidate {
        candidate_at(id, priority, created_at, youtube, None)
    }

    #[test]
    fn priority_beats_age_and_ties_keep_oldest_first() {
        let now = Instant::now();
        let default = YoutubeBackoff::default();
        let candidates = vec![
            candidate("older", 0, "2026-01-01T00:00:01Z", false),
            candidate("newer-high", 2, "2026-01-01T00:00:03Z", false),
            candidate("older-high", 2, "2026-01-01T00:00:02Z", false),
        ];
        let (picked, wake) = choose_next(&candidates, now, &default, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("older-high"));
        assert_eq!(wake, None);

        let ties = vec![
            candidate("newer", 0, "2026-01-01T00:00:03Z", false),
            candidate("oldest", 0, "2026-01-01T00:00:01Z", false),
        ];
        let (picked, _) = choose_next(&ties, now, &default, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("oldest"));
    }

    #[test]
    fn youtube_gates_filter_candidates_before_priority() {
        let now = Instant::now();
        let blocked = now + Duration::from_secs(120);
        let backoff = YoutubeBackoff {
            blocked_until: Some(blocked),
            ..YoutubeBackoff::default()
        };
        let candidates = vec![
            candidate("youtube-high", 9, "2026-01-01T00:00:01Z", true),
            candidate("other-site", 0, "2026-01-01T00:00:02Z", false),
        ];
        let (picked, wake) = choose_next(&candidates, now, &backoff, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("other-site"));
        assert_eq!(wake, Some(blocked));

        let (picked, wake) = choose_next(&candidates[..1], now, &backoff, 0);
        assert!(picked.is_none());
        assert_eq!(wake, Some(blocked));

        let pacing = YoutubeBackoff {
            pacing: true,
            ..YoutubeBackoff::default()
        };
        let (picked, wake) = choose_next(&candidates, now, &pacing, 1);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("other-site"));
        assert_eq!(wake, None);
    }

    #[test]
    fn equal_priorities_tie_break_by_parsed_created_at_then_playlist_order() {
        let now = Instant::now();
        let default = YoutubeBackoff::default();
        let timestamps = vec![
            candidate("later-fraction", 0, "2026-01-01T00:00:01.5Z", false),
            candidate("earlier", 0, "2026-01-01T00:00:01Z", false),
        ];
        let (picked, _) = choose_next(&timestamps, now, &default, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("earlier"));

        let playlist = vec![
            candidate_at("second", 0, "2026-01-01T00:00:01Z", false, Some(2)),
            candidate_at("missing", 0, "2026-01-01T00:00:01Z", false, None),
            candidate_at("first", 0, "2026-01-01T00:00:01Z", false, Some(1)),
        ];
        let (picked, _) = choose_next(&playlist, now, &default, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("first"));
    }

    #[test]
    fn each_download_next_ranks_above_existing_priorities() {
        assert_eq!(next_queue_priority(std::iter::empty()), 1);
        assert_eq!(next_queue_priority([0, 2, 1]), 3);
        assert_eq!(next_queue_priority([i64::MAX]), i64::MAX);
    }
}

#[cfg(test)]
mod prioritize_tests {
    use std::collections::HashMap;
    use std::sync::Arc;

    use parking_lot::Mutex;

    use super::prioritize_queued_item;
    use crate::db::Database;
    use crate::models::{DownloadItem, DownloadStatus, FormatSelection};

    fn item(id: &str, status: DownloadStatus, priority: i64) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            url: "https://example.com/video".to_string(),
            title: Some(id.to_string()),
            thumbnail: None,
            uploader: None,
            duration: None,
            status,
            progress: 0.0,
            speed: None,
            eta: None,
            total_size: None,
            downloaded_size: None,
            format: FormatSelection::default(),
            output_path: None,
            error: None,
            interrupted: false,
            queue_priority: priority,
            playlist_id: None,
            playlist_index: None,
            playlist_title: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            raw_log: String::new(),
        }
    }

    fn items_map(items: Vec<DownloadItem>) -> HashMap<String, Arc<Mutex<DownloadItem>>> {
        items
            .into_iter()
            .map(|item| (item.id.clone(), Arc::new(Mutex::new(item))))
            .collect()
    }

    #[test]
    fn prioritize_sets_the_next_priority_and_persists_it() {
        let path = std::env::temp_dir().join(format!(
            "media-downloader-prioritize-{}.db",
            uuid::Uuid::new_v4()
        ));
        let db = Database::open(&path).expect("open temp database");
        let items = items_map(vec![
            item("target", DownloadStatus::Queued, 0),
            item("waiting", DownloadStatus::Queued, 5),
            item("paused", DownloadStatus::Paused, 99),
            item("running", DownloadStatus::Downloading, 99),
        ]);

        let updated = prioritize_queued_item(&items, "target", |item| db.upsert_download(item))
            .expect("queued target is prioritized");
        assert_eq!(updated.queue_priority, 6);
        assert_ne!(updated.updated_at, "2026-01-01T00:00:00Z");

        let stored = db
            .get_downloads()
            .unwrap()
            .into_iter()
            .find(|item| item.id == "target")
            .expect("prioritized row is stored");
        assert_eq!(stored.queue_priority, 6);
        drop(db);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn prioritize_rejects_missing_and_non_queued_items_without_changing_them() {
        let items = items_map(vec![
            item("paused", DownloadStatus::Paused, 0),
            item("running", DownloadStatus::Downloading, 0),
            item("done", DownloadStatus::Completed, 0),
            item("cancelled", DownloadStatus::Cancelled, 0),
            item("failed", DownloadStatus::Failed, 0),
        ]);

        for (id, expected_error) in [
            ("paused", "only queued downloads can be moved next"),
            ("running", "only queued downloads can be moved next"),
            ("done", "only queued downloads can be moved next"),
            ("cancelled", "only queued downloads can be moved next"),
            ("failed", "only queued downloads can be moved next"),
            ("missing", "download not found"),
        ] {
            let err =
                prioritize_queued_item(&items, id, |_| panic!("must not persist rejected id"))
                    .expect_err("rejected priority action returns an error");
            assert_eq!(err.to_string(), expected_error);
        }

        for id in ["paused", "running", "done", "cancelled", "failed"] {
            let entry = items.get(id).unwrap().lock();
            assert_eq!(entry.queue_priority, 0);
            assert_eq!(entry.updated_at, "2026-01-01T00:00:00Z");
        }
    }

    #[test]
    fn prioritize_restores_the_item_when_persistence_fails() {
        let items = items_map(vec![item("target", DownloadStatus::Queued, 2)]);
        let mut attempted = None;
        let err = prioritize_queued_item(&items, "target", |snapshot| {
            attempted = Some(snapshot.queue_priority);
            Err(anyhow::anyhow!("disk full"))
        })
        .expect_err("persistence failure is returned");

        assert_eq!(attempted, Some(3));
        assert_eq!(err.to_string(), "disk full");
        let entry = items.get("target").unwrap().lock();
        assert_eq!(entry.queue_priority, 2);
        assert_eq!(entry.updated_at, "2026-01-01T00:00:00Z");
    }
}

#[cfg(test)]
mod reorder_tests {
    use std::collections::HashMap;
    use std::sync::Arc;

    use parking_lot::Mutex;

    use super::reorder_queued_items;
    use crate::db::Database;
    use crate::models::{DownloadItem, DownloadStatus, FormatSelection};

    fn item(id: &str, status: DownloadStatus, priority: i64, created_at: &str) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            url: "https://example.com/video".to_string(),
            title: Some(id.to_string()),
            thumbnail: None,
            uploader: None,
            duration: None,
            status,
            progress: 0.0,
            speed: None,
            eta: None,
            total_size: None,
            downloaded_size: None,
            format: FormatSelection::default(),
            output_path: None,
            error: None,
            interrupted: false,
            queue_priority: priority,
            playlist_id: None,
            playlist_index: None,
            playlist_title: None,
            created_at: created_at.to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            raw_log: String::new(),
        }
    }

    fn items_map(items: Vec<DownloadItem>) -> HashMap<String, Arc<Mutex<DownloadItem>>> {
        items
            .into_iter()
            .map(|item| (item.id.clone(), Arc::new(Mutex::new(item))))
            .collect()
    }

    #[test]
    fn reorder_assigns_descending_priorities_and_persists_them() {
        let path = std::env::temp_dir().join(format!(
            "media-downloader-reorder-{}.db",
            uuid::Uuid::new_v4()
        ));
        let db = Database::open(&path).expect("open temp database");
        let items = items_map(vec![
            item("a", DownloadStatus::Queued, 0, "2026-01-01T00:00:01Z"),
            item("b", DownloadStatus::Queued, 0, "2026-01-01T00:00:02Z"),
            item("c", DownloadStatus::Queued, 0, "2026-01-01T00:00:03Z"),
            item("paused", DownloadStatus::Paused, 7, "2026-01-01T00:00:04Z"),
            item(
                "running",
                DownloadStatus::Downloading,
                9,
                "2026-01-01T00:00:05Z",
            ),
        ]);

        let updated =
            reorder_queued_items(&items, &["c".to_string(), "a".to_string()], |changed| {
                db.upsert_downloads(changed)
            })
            .expect("reorder persists");
        assert_eq!(updated.len(), 3);

        // Requested rows come first in the given order; the remaining queued
        // rows follow in their previous scheduler order (oldest created_at).
        assert_eq!(items.get("c").unwrap().lock().queue_priority, 3);
        assert_eq!(items.get("a").unwrap().lock().queue_priority, 2);
        assert_eq!(items.get("b").unwrap().lock().queue_priority, 1);
        assert_eq!(items.get("paused").unwrap().lock().queue_priority, 7);
        assert_eq!(items.get("running").unwrap().lock().queue_priority, 9);
        for id in ["a", "b", "c"] {
            assert_ne!(
                items.get(id).unwrap().lock().updated_at,
                "2026-01-01T00:00:00Z"
            );
        }

        let stored: HashMap<String, i64> = db
            .get_downloads()
            .unwrap()
            .into_iter()
            .map(|item| (item.id, item.queue_priority))
            .collect();
        assert_eq!(stored.get("c"), Some(&3));
        assert_eq!(stored.get("a"), Some(&2));
        assert_eq!(stored.get("b"), Some(&1));
        drop(db);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn reorder_rejects_bad_input_without_changing_anything() {
        let items = items_map(vec![
            item("a", DownloadStatus::Queued, 4, "2026-01-01T00:00:01Z"),
            item("b", DownloadStatus::Queued, 5, "2026-01-01T00:00:02Z"),
            item("paused", DownloadStatus::Paused, 0, "2026-01-01T00:00:03Z"),
            item(
                "running",
                DownloadStatus::Downloading,
                0,
                "2026-01-01T00:00:04Z",
            ),
            item("done", DownloadStatus::Completed, 0, "2026-01-01T00:00:05Z"),
            item(
                "cancelled",
                DownloadStatus::Cancelled,
                0,
                "2026-01-01T00:00:06Z",
            ),
            item("failed", DownloadStatus::Failed, 0, "2026-01-01T00:00:07Z"),
        ]);

        let mut cases: Vec<(Vec<String>, &str)> = vec![
            (vec![], "queue order cannot be empty"),
            (
                vec!["a".to_string(), "a".to_string()],
                "duplicate download id in queue order",
            ),
            (vec!["missing".to_string()], "download not found"),
        ];
        for id in ["paused", "running", "done", "cancelled", "failed"] {
            cases.push((
                vec![id.to_string()],
                "only queued downloads can be reordered",
            ));
        }

        for (ids, expected) in cases {
            let err =
                reorder_queued_items(&items, &ids, |_| panic!("must not persist rejected order"))
                    .expect_err("invalid reorder returns an error");
            assert_eq!(err.to_string(), expected, "ids: {ids:?}");
        }
        for id in ["a", "b", "paused", "running", "done", "cancelled", "failed"] {
            assert_eq!(
                items.get(id).unwrap().lock().updated_at,
                "2026-01-01T00:00:00Z"
            );
        }
        assert_eq!(items.get("a").unwrap().lock().queue_priority, 4);
        assert_eq!(items.get("b").unwrap().lock().queue_priority, 5);
    }

    #[test]
    fn reorder_restores_every_row_when_persistence_fails() {
        let items = items_map(vec![
            item("a", DownloadStatus::Queued, 2, "2026-01-01T00:00:01Z"),
            item("b", DownloadStatus::Queued, 1, "2026-01-01T00:00:02Z"),
        ]);
        let mut attempted: Vec<(String, i64)> = Vec::new();
        let err = reorder_queued_items(&items, &["b".to_string(), "a".to_string()], |changed| {
            attempted = changed
                .iter()
                .map(|item| (item.id.clone(), item.queue_priority))
                .collect();
            Err(anyhow::anyhow!("disk full"))
        })
        .expect_err("persistence failure is returned");

        assert_eq!(err.to_string(), "disk full");
        attempted.sort();
        assert_eq!(attempted, vec![("a".to_string(), 1), ("b".to_string(), 2)]);
        for (id, priority) in [("a", 2), ("b", 1)] {
            let entry = items.get(id).unwrap().lock();
            assert_eq!(entry.queue_priority, priority);
            assert_eq!(entry.updated_at, "2026-01-01T00:00:00Z");
        }
    }

    #[test]
    fn reorder_skips_persistence_when_already_in_order() {
        let items = items_map(vec![
            item("a", DownloadStatus::Queued, 2, "2026-01-01T00:00:01Z"),
            item("b", DownloadStatus::Queued, 1, "2026-01-01T00:00:02Z"),
        ]);
        let updated = reorder_queued_items(&items, &["a".to_string(), "b".to_string()], |_| {
            panic!("unchanged priorities must not be rewritten")
        })
        .expect("already ordered queue is accepted");
        assert!(updated.is_empty());
        assert_eq!(
            items.get("a").unwrap().lock().updated_at,
            "2026-01-01T00:00:00Z"
        );
    }
}
