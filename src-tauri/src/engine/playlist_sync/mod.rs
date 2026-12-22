use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::Database;
use crate::engine::manager::DownloadManager;
use crate::engine::organizer::{build_output_path, format_index, sanitize_component};
use crate::engine::ytdlp::YtDlp;
use crate::models::{
    AppSettings, DownloadItem, DownloadStatus, FormatSelection, MediaKind, MetadataResult,
    PlaylistInfo, PlaylistItem, PlaylistSyncJournalEntry, PlaylistSyncLink, PlaylistSyncProfile,
};

const PLAN_TTL: Duration = Duration::from_secs(10 * 60);

fn now() -> String {
    Utc::now().to_rfc3339()
}

/// The .m3u8 base name for one profile. Audio gets a suffix so an audio and a
/// video copy of the same playlist can live in one folder without overwriting
/// each other's list.
pub fn m3u8_stem(playlist_title: &str, kind: MediaKind) -> String {
    let base = sanitize_component(if playlist_title.trim().is_empty() {
        "playlist"
    } else {
        playlist_title.trim()
    });
    match kind {
        MediaKind::Audio => format!("{base} (Audio)"),
        MediaKind::Video => base,
    }
}

pub fn predicted_ext(format: &FormatSelection) -> String {
    match format.kind {
        MediaKind::Audio => match format.audio_format.as_deref() {
            Some("aac") | Some("alac") | Some("best") => "m4a".to_string(),
            Some("vorbis") => "ogg".to_string(),
            Some(other) => other.to_string(),
            None => "mp3".to_string(),
        },
        MediaKind::Video => format
            .container
            .clone()
            .unwrap_or_else(|| "mp4".to_string()),
    }
}

fn strip_index_token(pattern: &str) -> String {
    pattern
        .replace("{index} - ", "")
        .replace("{index}-", "")
        .replace("{index} ", "")
        .replace("{index}", "")
}

/// The one path calculation used by both real downloads and playlist sync.
/// Keeping this shared is what makes a preview's rename list match disk.
pub fn render_download_path(
    settings: &AppSettings,
    format: &FormatSelection,
    title: Option<&str>,
    uploader: Option<&str>,
    playlist_title: Option<&str>,
    playlist_index: Option<i64>,
    max_index: i64,
) -> PathBuf {
    let mut vars: HashMap<String, String> = HashMap::new();
    vars.insert("title".to_string(), title.unwrap_or("media").to_string());
    vars.insert(
        "uploader".to_string(),
        uploader.unwrap_or("Unknown").to_string(),
    );
    vars.insert(
        "kind".to_string(),
        match format.kind {
            MediaKind::Audio => "Audio",
            MediaKind::Video => "Video",
        }
        .to_string(),
    );
    vars.insert(
        "collection".to_string(),
        if playlist_index.is_some() {
            "Playlist"
        } else {
            "Single"
        }
        .to_string(),
    );
    let pattern = if playlist_index.is_some() {
        vars.insert(
            "index".to_string(),
            playlist_index
                .map(|index| format_index(index, max_index))
                .unwrap_or_default(),
        );
        vars.insert(
            "playlist".to_string(),
            playlist_title.unwrap_or_default().to_string(),
        );
        if settings.playlist_index_prefix {
            settings.playlist_filename_pattern.clone()
        } else {
            strip_index_token(&settings.playlist_filename_pattern)
        }
    } else {
        settings.filename_pattern.clone()
    };
    let base = build_output_path(Path::new(&settings.download_dir), &pattern, &vars);
    let mut os = base.into_os_string();
    let ext = predicted_ext(format);
    if !ext.is_empty() {
        os.push(".");
        os.push(ext);
    }
    PathBuf::from(os)
}

fn is_busy(status: DownloadStatus) -> bool {
    matches!(
        status,
        DownloadStatus::Queued | DownloadStatus::Downloading | DownloadStatus::Paused
    )
}

fn path_key(path: &Path) -> String {
    let value = path.to_string_lossy().to_string();
    if cfg!(windows) {
        value.to_lowercase()
    } else {
        value
    }
}

/// Canonical key used only for the URL fallback. Source IDs win whenever known.
pub fn canonical_url(raw: &str) -> String {
    let Ok(url) = url::Url::parse(raw.trim()) else {
        return raw.trim().trim_end_matches('/').to_lowercase();
    };
    let host = url.host_str().unwrap_or_default().to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host).to_string();
    let mut path = url.path().trim_end_matches('/').to_string();
    let mut pairs: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(key, _)| {
            !key.starts_with("utm_")
                && !matches!(key.as_ref(), "si" | "feature" | "pp" | "fbclid" | "gclid")
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();

    // YouTube has several URL spellings for the same video.
    if host == "youtu.be" {
        let id = path.trim_start_matches('/').split('/').next().unwrap_or("");
        if !id.is_empty() {
            return format!("youtube.com/watch?v={id}");
        }
    }
    if host.ends_with("youtube.com") {
        let video = if path == "/watch" {
            pairs.iter().find(|(k, _)| k == "v").map(|(_, v)| v.clone())
        } else if let Some(rest) = path.strip_prefix("/shorts/") {
            rest.split('/').next().map(String::from)
        } else if let Some(rest) = path.strip_prefix("/embed/") {
            rest.split('/').next().map(String::from)
        } else {
            None
        };
        if let Some(id) = video {
            return format!("youtube.com/watch?v={id}");
        }
    }

    pairs.sort();
    let query = if pairs.is_empty() {
        String::new()
    } else {
        format!(
            "?{}",
            pairs
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("&")
        )
    };
    if path.is_empty() {
        path.push('/');
    }
    format!("{host}{path}{query}")
}

fn unique_target(
    base: &Path,
    old: &Path,
    vacating: &HashSet<String>,
    reserved: &HashSet<String>,
) -> PathBuf {
    let old_key = path_key(old);
    // A case-only rename on a case-insensitive volume resolves to the same
    // file even though the strings differ, so it must not look like a
    // collision with an untracked file.
    let same_as_old = |candidate: &Path| {
        if path_key(candidate) == old_key {
            return true;
        }
        if !candidate.exists() {
            return false;
        }
        match (fs::canonicalize(candidate), fs::canonicalize(old)) {
            (Ok(candidate), Ok(old)) => candidate == old,
            _ => false,
        }
    };
    let occupied = |candidate: &Path| {
        let key = path_key(candidate);
        if reserved.contains(&key) {
            return true;
        }
        // Moving to a different spelling of its own current path (a case-only
        // rename) is allowed; the file is staged before anything is placed.
        candidate.exists() && !same_as_old(candidate) && !vacating.contains(&key)
    };
    if !occupied(base) {
        return base.to_path_buf();
    }
    let parent = base.parent().unwrap_or_else(|| Path::new(""));
    let stem = base
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = base
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    for counter in 1..10_000 {
        let name = if ext.is_empty() {
            format!("{stem} ({counter})")
        } else {
            format!("{stem} ({counter}).{ext}")
        };
        let candidate = parent.join(name);
        let key = path_key(&candidate);
        if !reserved.contains(&key)
            && !(candidate.exists() && !same_as_old(&candidate) && !vacating.contains(&key))
        {
            return candidate;
        }
    }
    base.to_path_buf()
}

fn remote_keys(items: &[PlaylistItem]) -> Vec<String> {
    let mut seen: HashMap<String, i64> = HashMap::new();
    items
        .iter()
        .map(|item| {
            let base = if item.id.trim().is_empty() {
                canonical_url(&item.webpage_url)
            } else {
                item.id.clone()
            };
            let count = seen.entry(base.clone()).or_insert(0);
            *count += 1;
            if *count == 1 {
                base
            } else {
                format!("{base}#{}", *count)
            }
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAdditionPreview {
    pub item_id: String,
    pub title: String,
    pub index: i64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRenamePreview {
    pub download_id: String,
    pub title: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRemovalPreview {
    pub download_id: String,
    pub title: String,
    pub path: Option<String>,
    pub file_exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSyncPreview {
    pub media_kind: MediaKind,
    pub additions: Vec<SyncAdditionPreview>,
    pub restorations: Vec<SyncAdditionPreview>,
    pub renames: Vec<SyncRenamePreview>,
    pub removals: Vec<SyncRemovalPreview>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncCounts {
    pub additions: usize,
    pub restorations: usize,
    pub renames: usize,
    pub removals: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSyncPreview {
    pub token: String,
    pub playlist_id: String,
    pub playlist_title: String,
    pub profiles: Vec<ProfileSyncPreview>,
    pub counts: SyncCounts,
    pub up_to_date: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSyncReport {
    pub playlist_title: String,
    pub moved: usize,
    pub trashed: usize,
    pub queued: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PreviewOutcome {
    NeedsSourceUrl {
        playlist_id: String,
        suggested_url: Option<String>,
    },
    Ready {
        preview: PlaylistSyncPreview,
    },
}

#[derive(Debug, Clone)]
pub struct FileMove {
    pub old: PathBuf,
    pub new: PathBuf,
}

#[derive(Debug, Clone)]
pub struct RemovalPlan {
    pub download_id: String,
    pub title: String,
    pub main: Option<PathBuf>,
    pub sidecars: Vec<PathBuf>,
    pub original_link: Option<PlaylistSyncLink>,
}

#[derive(Debug, Clone)]
pub struct M3u8Plan {
    pub path: Option<PathBuf>,
    pub content: Option<String>,
    pub old_path: Option<PathBuf>,
}

#[derive(Debug, Clone)]
pub struct ProfilePlan {
    pub profile: PlaylistSyncProfile,
    pub preview: ProfileSyncPreview,
    pub moves: Vec<FileMove>,
    pub removals: Vec<RemovalPlan>,
    pub updated_rows: Vec<DownloadItem>,
    pub new_downloads: Vec<DownloadItem>,
    pub links: Vec<PlaylistSyncLink>,
    pub replacement_delete_ids: Vec<String>,
    pub m3u8: Option<M3u8Plan>,
}

#[derive(Debug, Clone)]
pub struct SyncPlan {
    pub playlist_id: String,
    pub playlist_title: String,
    pub profiles: Vec<ProfilePlan>,
    pub fingerprint_paths: Vec<PathBuf>,
    pub profile_kinds: Vec<MediaKind>,
}

#[derive(Clone)]
pub struct CachedPlan {
    pub fingerprint: String,
    pub plan: SyncPlan,
    pub created: Instant,
}

#[derive(Default)]
pub struct PlaylistSyncState {
    pub plans: Mutex<HashMap<String, CachedPlan>>,
    pub apply_lock: tokio::sync::Mutex<()>,
}

/// Only files yt-dlp actually writes as sidecars are eligible; any other
/// file that merely shares the title prefix is untracked and left alone.
fn is_sidecar_extension(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase);
    matches!(
        ext.as_deref(),
        Some(
            "vtt"
                | "srt"
                | "ass"
                | "lrc"
                | "webp"
                | "jpg"
                | "jpeg"
                | "png"
                | "json"
                | "description"
        )
    )
}

/// One directory listing is reused for every stem in that directory: a large
/// playlist can rename thousands of files that all live side by side.
fn read_dir_sidecars(
    dir: &Path,
    stem: &str,
    excluded: &HashSet<String>,
    cache: &mut HashMap<PathBuf, Vec<PathBuf>>,
) -> Vec<PathBuf> {
    let files = cache.entry(dir.to_path_buf()).or_insert_with(|| {
        let mut found: Vec<PathBuf> = Vec::new();
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.filter_map(|entry| entry.ok()) {
                let path = entry.path();
                if is_sidecar_extension(&path) && path.is_file() {
                    found.push(path);
                }
            }
        }
        found.sort();
        found
    });
    let prefix = format!("{stem}.");
    files
        .iter()
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with(&prefix))
                .unwrap_or(false)
                && !excluded.contains(&path_key(path))
        })
        .cloned()
        .collect()
}

/// Advance a queue of links for one lookup key past links already matched via
/// the other lookup key, returning the earliest remaining link index.
fn next_unused_link(
    queue: Option<&mut VecDeque<usize>>,
    links: &[PlaylistSyncLink],
    used: &HashSet<String>,
) -> Option<usize> {
    let queue = queue?;
    while let Some(&index) = queue.front() {
        if used.contains(&links[index].download_id) {
            queue.pop_front();
        } else {
            return Some(index);
        }
    }
    None
}

fn title_of(item: &PlaylistItem) -> String {
    if item.title.trim().is_empty() {
        format!("Video {}", item.index)
    } else {
        item.title.clone()
    }
}

fn new_queued_item(
    id: String,
    item: &PlaylistItem,
    profile: &PlaylistSyncProfile,
    playlist_title: &str,
    now: &str,
) -> DownloadItem {
    DownloadItem {
        id,
        url: item.webpage_url.clone(),
        title: Some(title_of(item)),
        thumbnail: item.thumbnail.clone(),
        uploader: item.uploader.clone(),
        duration: item.duration,
        status: DownloadStatus::Queued,
        progress: 0.0,
        speed: None,
        eta: None,
        total_size: None,
        downloaded_size: None,
        format: profile.format.clone(),
        output_path: None,
        error: None,
        interrupted: false,
        queue_priority: 0,
        playlist_id: Some(profile.playlist_id.clone()),
        playlist_index: Some(item.index),
        playlist_title: Some(playlist_title.to_string()),
        created_at: now.to_string(),
        updated_at: now.to_string(),
        raw_log: String::new(),
    }
}

struct Candidate {
    key: String,
    item: PlaylistItem,
    row: DownloadItem,
}

struct PendingNew {
    key: String,
    item: PlaylistItem,
    restore: bool,
    id: String,
}

fn plan_profile(
    remote: &PlaylistInfo,
    mut profile: PlaylistSyncProfile,
    all_rows: &[DownloadItem],
    all_links: &[PlaylistSyncLink],
    settings: &AppSettings,
    now: &str,
) -> Result<ProfilePlan> {
    let kind = profile.media_kind;
    let playlist_id = profile.playlist_id.clone();
    let max_index = remote
        .items
        .iter()
        .map(|item| item.index)
        .max()
        .unwrap_or(remote.items.len() as i64)
        .max(1);
    let rows: Vec<DownloadItem> = all_rows
        .iter()
        .filter(|row| {
            row.playlist_id.as_deref() == Some(playlist_id.as_str()) && row.format.kind == kind
        })
        .cloned()
        .collect();
    let links: Vec<PlaylistSyncLink> = all_links
        .iter()
        .filter(|link| link.playlist_id == playlist_id && link.media_kind == kind)
        .cloned()
        .collect();
    let keys = remote_keys(&remote.items);
    let mut used_row_ids: HashSet<String> = HashSet::new();
    let mut used_link_ids: HashSet<String> = HashSet::new();
    let tracked_ids: HashSet<String> = links.iter().map(|l| l.download_id.clone()).collect();
    let mut links_by_item: HashMap<&str, VecDeque<usize>> = HashMap::new();
    let mut links_by_url: HashMap<String, VecDeque<usize>> = HashMap::new();
    for (index, link) in links.iter().enumerate() {
        links_by_item
            .entry(link.item_id.as_str())
            .or_default()
            .push_back(index);
        links_by_url
            .entry(canonical_url(&link.url))
            .or_default()
            .push_back(index);
    }
    let rows_by_id: HashMap<&str, &DownloadItem> =
        rows.iter().map(|row| (row.id.as_str(), row)).collect();

    let mut candidates: Vec<Candidate> = Vec::new();
    let mut pending: Vec<PendingNew> = Vec::new();
    let mut replacement_delete_ids: Vec<String> = Vec::new();

    for (remote_pos, item) in remote.items.iter().enumerate() {
        let key = keys[remote_pos].clone();
        let canon = canonical_url(&item.webpage_url);
        let by_item = next_unused_link(links_by_item.get_mut(key.as_str()), &links, &used_link_ids);
        let by_url = next_unused_link(links_by_url.get_mut(canon.as_str()), &links, &used_link_ids);
        let link_index = match (by_item, by_url) {
            (Some(item), Some(url)) => Some(item.min(url)),
            (item, url) => item.or(url),
        };
        let link = link_index.map(|index| &links[index]);
        let linked_row = link.and_then(|link| {
            rows_by_id
                .get(link.download_id.as_str())
                .map(|row| (*row).clone())
        });
        if let Some(link) = link {
            used_link_ids.insert(link.download_id.clone());
        }
        if let Some(row) = linked_row {
            used_row_ids.insert(row.id.clone());
            if row.status == DownloadStatus::Completed {
                let exists = row
                    .output_path
                    .as_deref()
                    .map(|path| Path::new(path).is_file())
                    .unwrap_or(false);
                if exists {
                    candidates.push(Candidate {
                        key,
                        item: item.clone(),
                        row,
                    });
                } else {
                    replacement_delete_ids.push(row.id.clone());
                    pending.push(PendingNew {
                        key,
                        item: item.clone(),
                        restore: true,
                        id: Uuid::new_v4().to_string(),
                    });
                }
            } else if matches!(
                row.status,
                DownloadStatus::Failed | DownloadStatus::Cancelled
            ) {
                replacement_delete_ids.push(row.id.clone());
                pending.push(PendingNew {
                    key,
                    item: item.clone(),
                    restore: false,
                    id: Uuid::new_v4().to_string(),
                });
            } else if is_busy(row.status) {
                bail!(
                    "This playlist is busy. Wait for its current downloads to finish or cancel them, then try again."
                );
            }
            continue;
        }

        // Adopt an existing completed file with the same URL instead of
        // downloading the video again. Older duplicate copies stay untouched.
        let adopted = rows
            .iter()
            .filter(|row| {
                !used_row_ids.contains(&row.id)
                    && !tracked_ids.contains(&row.id)
                    && row.status == DownloadStatus::Completed
                    && canonical_url(&row.url) == canon
                    && row
                        .output_path
                        .as_deref()
                        .map(|path| Path::new(path).is_file())
                        .unwrap_or(false)
            })
            .max_by(|a, b| {
                a.updated_at
                    .cmp(&b.updated_at)
                    .then_with(|| a.created_at.cmp(&b.created_at))
            })
            .cloned();
        if let Some(row) = adopted {
            used_row_ids.insert(row.id.clone());
            candidates.push(Candidate {
                key,
                item: item.clone(),
                row,
            });
            continue;
        }

        pending.push(PendingNew {
            key,
            item: item.clone(),
            restore: false,
            id: Uuid::new_v4().to_string(),
        });
    }

    // Every tracked completed file absent from the playlist is a removal.
    // Failed/cancelled legacy rows simply lose their link.
    let mut removals: Vec<RemovalPlan> = Vec::new();
    let mut removal_previews: Vec<SyncRemovalPreview> = Vec::new();
    for link in links
        .iter()
        .filter(|l| !used_link_ids.contains(&l.download_id))
    {
        let Some(row) = rows_by_id.get(link.download_id.as_str()).copied() else {
            continue;
        };
        match row.status {
            DownloadStatus::Completed => {
                let main = row.output_path.as_ref().map(PathBuf::from);
                let exists = main.as_deref().map(Path::is_file).unwrap_or(false);
                removal_previews.push(SyncRemovalPreview {
                    download_id: row.id.clone(),
                    title: row.title.clone().unwrap_or_else(|| "Video".to_string()),
                    path: row.output_path.clone(),
                    file_exists: exists,
                });
                removals.push(RemovalPlan {
                    download_id: row.id.clone(),
                    title: row.title.clone().unwrap_or_else(|| "Video".to_string()),
                    // Keep the recorded path even when the main file is gone:
                    // its sidecars may still need to go to the Trash, and a
                    // file that reappears before apply is a fingerprint change.
                    main,
                    sidecars: Vec::new(),
                    original_link: Some(link.clone()),
                });
            }
            DownloadStatus::Failed | DownloadStatus::Cancelled => {
                replacement_delete_ids.push(row.id.clone());
            }
            status if is_busy(status) => {
                bail!(
                    "This playlist is busy. Wait for its current downloads to finish or cancel them, then try again."
                );
            }
            _ => {}
        }
    }

    // Resolve main-file destinations together so swaps, padding changes and
    // untracked-file collisions are all handled before anything moves.
    let raw_targets: Vec<PathBuf> = candidates
        .iter()
        .map(|candidate| {
            render_download_path(
                settings,
                &candidate.row.format,
                Some(&title_of(&candidate.item)),
                candidate
                    .item
                    .uploader
                    .as_deref()
                    .or(candidate.row.uploader.as_deref()),
                Some(&remote.title),
                Some(candidate.item.index),
                max_index,
            )
        })
        .collect();
    let mut vacating: HashSet<String> = HashSet::new();
    for (candidate, raw) in candidates.iter().zip(raw_targets.iter()) {
        if let Some(old) = &candidate.row.output_path {
            if Path::new(old) != raw.as_path() {
                vacating.insert(path_key(Path::new(old)));
            }
        }
    }
    let mut reserved: HashSet<String> = HashSet::new();
    let mut targets: Vec<PathBuf> = Vec::new();
    for (candidate, raw) in candidates.iter().zip(raw_targets.iter()) {
        let old = candidate
            .row
            .output_path
            .clone()
            .map(PathBuf::from)
            .unwrap_or_else(|| raw.clone());
        let target = unique_target(raw, &old, &vacating, &reserved);
        reserved.insert(path_key(&target));
        targets.push(target);
    }

    let mut moves: Vec<FileMove> = Vec::new();
    let mut renames: Vec<SyncRenamePreview> = Vec::new();
    let mut updated_rows: Vec<DownloadItem> = Vec::new();
    let mut final_links: Vec<PlaylistSyncLink> = Vec::new();
    let mut final_files: Vec<(i64, PathBuf)> = Vec::new();
    let mut linked_keys: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut all_output_keys: HashSet<String> = all_rows
        .iter()
        .filter_map(|row| row.output_path.as_deref())
        .map(|path| path_key(Path::new(path)))
        .collect();

    for (position, candidate) in candidates.iter().enumerate() {
        let target = &targets[position];
        let old = candidate.row.output_path.as_ref().map(PathBuf::from);
        let moved = old.as_ref().map(|old| old != target).unwrap_or(true);
        let mut row = candidate.row.clone();
        row.title = Some(title_of(&candidate.item));
        row.playlist_index = Some(candidate.item.index);
        row.playlist_title = Some(remote.title.clone());
        if let Some(uploader) = &candidate.item.uploader {
            row.uploader = Some(uploader.clone());
        }
        if let Some(thumbnail) = &candidate.item.thumbnail {
            row.thumbnail = Some(thumbnail.clone());
        }
        if let Some(duration) = candidate.item.duration {
            row.duration = Some(duration);
        }
        row.output_path = Some(target.to_string_lossy().to_string());
        row.updated_at = now.to_string();
        if let Some(old_path) = &old {
            if moved {
                renames.push(SyncRenamePreview {
                    download_id: row.id.clone(),
                    title: title_of(&candidate.item),
                    from: old_path.to_string_lossy().to_string(),
                    to: target.to_string_lossy().to_string(),
                });
                moves.push(FileMove {
                    old: old_path.clone(),
                    new: target.clone(),
                });
                linked_keys.push((old_path.clone(), target.clone()));
            }
            all_output_keys.insert(path_key(old_path));
        }
        all_output_keys.insert(path_key(target));
        final_files.push((candidate.item.index, target.clone()));
        final_links.push(PlaylistSyncLink {
            playlist_id: playlist_id.clone(),
            media_kind: kind,
            item_id: candidate.key.clone(),
            url: candidate.item.webpage_url.clone(),
            download_id: row.id.clone(),
        });
        updated_rows.push(row);
    }

    // Additions and restorations are queued with the profile's remembered
    // format. Restoring a missing file is the only reason to download an
    // already-known video again.
    let mut additions: Vec<SyncAdditionPreview> = Vec::new();
    let mut restorations: Vec<SyncAdditionPreview> = Vec::new();
    let mut new_downloads: Vec<DownloadItem> = Vec::new();
    for entry in pending {
        let preview = SyncAdditionPreview {
            item_id: entry.key.clone(),
            title: title_of(&entry.item),
            index: entry.item.index,
            url: entry.item.webpage_url.clone(),
        };
        if entry.restore {
            restorations.push(preview);
        } else {
            additions.push(preview);
        }
        new_downloads.push(new_queued_item(
            entry.id.clone(),
            &entry.item,
            &profile,
            &remote.title,
            now,
        ));
        final_links.push(PlaylistSyncLink {
            playlist_id: playlist_id.clone(),
            media_kind: kind,
            item_id: entry.key,
            url: entry.item.webpage_url,
            download_id: entry.id,
        });
    }

    // Sidecars follow the main file. Tracked media files and generated m3u8
    // lists are excluded so an unrelated title that starts with this stem is
    // never swept up.
    let mut sidecar_sources: Vec<PathBuf> = Vec::new();
    let mut sidecar_cache: HashMap<PathBuf, Vec<PathBuf>> = HashMap::new();
    let mut main_moves = moves.clone();
    for (old, _new) in &linked_keys {
        let Some(stem) = old.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        sidecar_sources.extend(read_dir_sidecars(
            old.parent().unwrap_or_else(|| Path::new("")),
            stem,
            &all_output_keys,
            &mut sidecar_cache,
        ));
    }
    let mut sidecar_vacating: HashSet<String> = vacating.clone();
    for path in &sidecar_sources {
        sidecar_vacating.insert(path_key(path));
    }
    let mut sidecar_reserved = reserved.clone();
    for (old, new) in &linked_keys {
        let Some(old_stem) = old.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(new_stem) = new.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let prefix = format!("{old_stem}.");
        for sidecar in sidecar_sources.iter().filter(|path| {
            path.parent() == old.parent()
                && path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|name| name.starts_with(&prefix))
                    .unwrap_or(false)
        }) {
            let Some(name) = sidecar.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let raw = new
                .parent()
                .unwrap_or_else(|| Path::new(""))
                .join(format!("{new_stem}{}", &name[old_stem.len()..]));
            let target = unique_target(&raw, sidecar, &sidecar_vacating, &sidecar_reserved);
            sidecar_reserved.insert(path_key(&target));
            if target != *sidecar {
                main_moves.push(FileMove {
                    old: sidecar.clone(),
                    new: target,
                });
            }
        }
    }
    moves = main_moves;

    // Removal sidecars are everything sharing the tracked file's stem.
    for removal in &mut removals {
        if let Some(main) = &removal.main {
            let stem = main
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            removal.sidecars = read_dir_sidecars(
                main.parent().unwrap_or_else(|| Path::new("")),
                stem,
                &all_output_keys,
                &mut sidecar_cache,
            )
            .into_iter()
            .filter(|path| path != main)
            .collect();
        }
    }

    // Update the profile's metadata and plan the managed .m3u8.
    profile.playlist_title = remote.title.clone();
    profile.uploader = remote.uploader.clone();
    if !remote.source_url.trim().is_empty() {
        profile.source_url = remote.source_url.clone();
    }
    profile.updated_at = now.to_string();
    let mut m3u8_plan: Option<M3u8Plan> = None;
    if settings.create_m3u8 {
        final_files.sort_by_key(|(index, _)| *index);
        let old_path = profile.m3u8_path.clone().map(PathBuf::from);
        if final_files.is_empty() {
            if old_path.as_deref().map(Path::exists).unwrap_or(false) {
                m3u8_plan = Some(M3u8Plan {
                    path: None,
                    content: None,
                    old_path,
                });
            }
            profile.m3u8_path = None;
        } else if let Some((_, first)) = final_files.first() {
            let dir = first.parent().unwrap_or_else(|| Path::new(""));
            let name = m3u8_stem(&remote.title, kind);
            let path = dir.join(format!("{name}.m3u8"));
            let mut content = String::from("#EXTM3U\n");
            for (_, file) in &final_files {
                if let Some(name) = file.file_name() {
                    let name = name.to_string_lossy();
                    content.push_str("#EXTINF:-1,");
                    content.push_str(&name);
                    content.push('\n');
                    content.push_str(&name);
                    content.push('\n');
                }
            }
            m3u8_plan = Some(M3u8Plan {
                path: Some(path.clone()),
                content: Some(content),
                old_path: old_path.filter(|old| *old != path),
            });
            profile.m3u8_path = Some(path.to_string_lossy().to_string());
        }
    }

    let preview = ProfileSyncPreview {
        media_kind: kind,
        additions,
        restorations,
        renames,
        removals: removal_previews,
    };
    Ok(ProfilePlan {
        profile,
        preview,
        moves,
        removals,
        updated_rows,
        new_downloads,
        links: final_links,
        replacement_delete_ids,
        m3u8: m3u8_plan,
    })
}

pub fn build_plan(
    remote: &PlaylistInfo,
    profiles: Vec<PlaylistSyncProfile>,
    rows: &[DownloadItem],
    links: &[PlaylistSyncLink],
    settings: &AppSettings,
) -> Result<SyncPlan> {
    let date = now();
    let mut planned = Vec::new();
    for profile in profiles {
        planned.push(plan_profile(remote, profile, rows, links, settings, &date)?);
    }
    let mut paths: Vec<PathBuf> = Vec::new();
    for profile in &planned {
        for file_move in &profile.moves {
            paths.push(file_move.old.clone());
            paths.push(file_move.new.clone());
        }
        // Unchanged completed files are not in `moves`, but the plan still
        // depends on them: deleting or editing one before apply must make the
        // preview stale instead of silently keeping a row pointing at nothing.
        for row in &profile.updated_rows {
            if let Some(path) = &row.output_path {
                paths.push(PathBuf::from(path));
            }
        }
        for removal in &profile.removals {
            if let Some(main) = &removal.main {
                paths.push(main.clone());
            }
            paths.extend(removal.sidecars.iter().cloned());
        }
        if let Some(m3u8) = &profile.m3u8 {
            if let Some(path) = &m3u8.path {
                paths.push(path.clone());
            }
            if let Some(path) = &m3u8.old_path {
                paths.push(path.clone());
            }
        }
    }
    paths.sort();
    paths.dedup();
    let profile_kinds = planned.iter().map(|p| p.profile.media_kind).collect();
    Ok(SyncPlan {
        playlist_id: remote.id.clone(),
        playlist_title: remote.title.clone(),
        profiles: planned,
        fingerprint_paths: paths,
        profile_kinds,
    })
}

use std::time::UNIX_EPOCH;

fn suggest_source_url(playlist_id: &str, rows: &[DownloadItem]) -> Option<String> {
    let youtube = rows.iter().any(|row| {
        let url = row.url.to_lowercase();
        url.contains("youtube.com") || url.contains("youtu.be")
    });
    if youtube && !playlist_id.trim().is_empty() {
        Some(format!(
            "https://www.youtube.com/playlist?list={}",
            playlist_id.trim()
        ))
    } else {
        None
    }
}

fn infer_legacy(
    playlist_id: &str,
    rows: &[DownloadItem],
    source_url: &str,
    date: &str,
) -> Result<(Vec<PlaylistSyncProfile>, Vec<PlaylistSyncLink>)> {
    let mut completed_by_kind: HashMap<MediaKind, Vec<&DownloadItem>> = HashMap::new();
    let mut link_rows_by_kind: HashMap<MediaKind, Vec<&DownloadItem>> = HashMap::new();
    for row in rows
        .iter()
        .filter(|row| row.playlist_id.as_deref() == Some(playlist_id))
    {
        link_rows_by_kind
            .entry(row.format.kind)
            .or_default()
            .push(row);
        if row.status == DownloadStatus::Completed {
            completed_by_kind
                .entry(row.format.kind)
                .or_default()
                .push(row);
        }
    }
    if completed_by_kind.is_empty() {
        bail!("No downloaded videos were found for this playlist.");
    }
    let mut kinds: Vec<MediaKind> = completed_by_kind.keys().copied().collect();
    kinds.sort_by_key(|kind| kind.as_str());
    let mut profiles = Vec::new();
    let mut links = Vec::new();
    for kind in kinds {
        let group = completed_by_kind.remove(&kind).unwrap();
        let newest = group
            .iter()
            .max_by(|a, b| a.updated_at.cmp(&b.updated_at))
            .unwrap();
        profiles.push(PlaylistSyncProfile {
            playlist_id: playlist_id.to_string(),
            media_kind: kind,
            source_url: source_url.to_string(),
            playlist_title: newest
                .playlist_title
                .clone()
                .unwrap_or_else(|| "Playlist".to_string()),
            uploader: newest.uploader.clone(),
            format: newest.format.clone(),
            m3u8_path: None,
            created_at: group
                .iter()
                .map(|row| row.created_at.clone())
                .min()
                .unwrap_or_else(|| date.to_string()),
            updated_at: date.to_string(),
        });
        let mut seen: HashSet<String> = HashSet::new();
        let mut sorted: Vec<&DownloadItem> = link_rows_by_kind.remove(&kind).unwrap_or_default();
        // Completed rows win over a newer failed retry for the same URL, so a
        // legacy playlist keeps pointing at its playable file.
        sorted.sort_by(|a, b| {
            let a_done = a.status == DownloadStatus::Completed;
            let b_done = b.status == DownloadStatus::Completed;
            b_done
                .cmp(&a_done)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });
        for row in sorted {
            let key = canonical_url(&row.url);
            if !seen.insert(key.clone()) {
                continue;
            }
            links.push(PlaylistSyncLink {
                playlist_id: playlist_id.to_string(),
                media_kind: kind,
                item_id: key,
                url: row.url.clone(),
                download_id: row.id.clone(),
            });
        }
    }
    Ok((profiles, links))
}

fn file_signature(path: &Path) -> (bool, u64, u64) {
    match fs::metadata(path) {
        Ok(meta) => {
            let modified = meta
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|d| (d.as_secs(), d.subsec_nanos() as u64))
                .unwrap_or((0, 0));
            (true, meta.len(), modified.0 ^ (modified.1 << 16))
        }
        Err(_) => (false, 0, 0),
    }
}

fn fingerprint(plan: &SyncPlan, rows: &[DownloadItem], settings: &AppSettings) -> String {
    let mut relevant: Vec<&DownloadItem> = rows
        .iter()
        .filter(|row| {
            row.playlist_id.as_deref() == Some(plan.playlist_id.as_str())
                && plan.profile_kinds.contains(&row.format.kind)
        })
        .collect();
    relevant.sort_by(|a, b| a.id.cmp(&b.id));
    let files: Vec<(String, bool, u64, u64)> = plan
        .fingerprint_paths
        .iter()
        .map(|path| {
            let (exists, len, modified) = file_signature(path);
            (path.to_string_lossy().to_string(), exists, len, modified)
        })
        .collect();
    let input = serde_json::json!({
        "rows": relevant,
        "files": files,
        "downloadDir": settings.download_dir,
        "filenamePattern": settings.filename_pattern,
        "playlistPattern": settings.playlist_filename_pattern,
        "prefix": settings.playlist_index_prefix,
        "m3u8": settings.create_m3u8,
    });
    let mut hasher = Sha256::new();
    hasher.update(serde_json::to_vec(&input).unwrap_or_default());
    format!("{:x}", hasher.finalize())
}

fn ensure_not_busy(rows: &[DownloadItem], playlist_id: &str) -> Result<()> {
    if rows
        .iter()
        .any(|row| row.playlist_id.as_deref() == Some(playlist_id) && is_busy(row.status))
    {
        bail!("This playlist is busy. Wait for its current downloads to finish or cancel them, then try again.");
    }
    Ok(())
}

fn summarize(plan: &SyncPlan, token: String) -> PlaylistSyncPreview {
    let mut counts = SyncCounts::default();
    let mut profiles = Vec::new();
    for profile in &plan.profiles {
        counts.additions += profile.preview.additions.len();
        counts.restorations += profile.preview.restorations.len();
        counts.renames += profile.preview.renames.len();
        counts.removals += profile.preview.removals.len();
        profiles.push(profile.preview.clone());
    }
    let up_to_date = counts.additions == 0
        && counts.restorations == 0
        && counts.renames == 0
        && counts.removals == 0;
    PlaylistSyncPreview {
        token,
        playlist_id: plan.playlist_id.clone(),
        playlist_title: plan.playlist_title.clone(),
        profiles,
        counts,
        up_to_date,
    }
}

/// Persist what makes the one-time legacy source prompt unnecessary after a
/// successful preview. Fully inferred profiles also keep their inferred links
/// (so a previewed removal stays visible if the preview is discarded). An
/// existing profile with an empty source URL only needs its source remembered.
fn remember_preview_source(
    db: &Database,
    plan: &SyncPlan,
    inferred_links: Option<&[PlaylistSyncLink]>,
    empty_source_kinds: &[MediaKind],
) -> Result<()> {
    if let Some(links) = inferred_links {
        for profile_plan in &plan.profiles {
            let kind_links: Vec<PlaylistSyncLink> = links
                .iter()
                .filter(|link| link.media_kind == profile_plan.profile.media_kind)
                .cloned()
                .collect();
            db.commit_queue_playlist(&profile_plan.profile, &kind_links, &[])?;
        }
    } else if !empty_source_kinds.is_empty() {
        for profile_plan in &plan.profiles {
            if empty_source_kinds.contains(&profile_plan.profile.media_kind) {
                db.commit_queue_playlist(&profile_plan.profile, &[], &[])?;
            }
        }
    }
    Ok(())
}

/// Fetch the live playlist once and build a read-only plan. Files and download
/// rows do not change until `apply_playlist_sync` is called. The one exception
/// is a legacy playlist that had no remembered source URL: once the supplied
/// URL is validated against it, that URL (and inferred links) is saved so the
/// prompt is shown only once, even when the preview has nothing to apply.
pub async fn preview_playlist_sync(
    manager: &Arc<DownloadManager>,
    db: &Arc<Database>,
    ytdlp: &Arc<YtDlp>,
    settings: &Arc<parking_lot::RwLock<AppSettings>>,
    state: &PlaylistSyncState,
    playlist_id: String,
    source_url: Option<String>,
) -> Result<PreviewOutcome> {
    let date = now();
    {
        let mut plans = state.plans.lock();
        plans.retain(|_, cached| cached.created.elapsed() < PLAN_TTL);
    }
    let rows = manager.list();
    let mut profiles = db.get_sync_profiles(&playlist_id)?;
    let mut links = db.get_sync_links(&playlist_id)?;
    let supplied = source_url
        .as_deref()
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .map(str::to_string);
    // Legacy rows without a remembered source URL get one remembered after a
    // successful preview. For fully inferred profiles keep the inferred links
    // too, so a removal that is previewed but not applied is not forgotten.
    let mut inferred_links: Option<Vec<PlaylistSyncLink>> = None;
    let mut remember_source_kinds: Vec<MediaKind> = Vec::new();

    if profiles.is_empty() {
        let Some(url) = supplied.clone() else {
            return Ok(PreviewOutcome::NeedsSourceUrl {
                suggested_url: suggest_source_url(&playlist_id, &rows),
                playlist_id,
            });
        };
        let inferred = infer_legacy(&playlist_id, &rows, &url, &date)?;
        profiles = inferred.0;
        links = inferred.1;
        inferred_links = Some(links.clone());
    } else if profiles.iter().any(|p| p.source_url.trim().is_empty()) {
        let Some(url) = supplied.clone() else {
            return Ok(PreviewOutcome::NeedsSourceUrl {
                suggested_url: suggest_source_url(&playlist_id, &rows),
                playlist_id,
            });
        };
        remember_source_kinds = profiles
            .iter()
            .filter(|profile| profile.source_url.trim().is_empty())
            .map(|profile| profile.media_kind)
            .collect();
        for profile in &mut profiles {
            profile.source_url = url.clone();
        }
    } else if let Some(url) = supplied {
        for profile in &mut profiles {
            profile.source_url = url.clone();
        }
    }
    if profiles.is_empty() {
        bail!("No downloaded videos were found for this playlist.");
    }
    ensure_not_busy(&rows, &playlist_id)?;

    let fetch_url = profiles[0].source_url.clone();
    let remote = match ytdlp.fetch_metadata(&fetch_url).await {
        Ok(MetadataResult::Playlist(playlist)) => playlist,
        Ok(MetadataResult::Video(_)) => {
            bail!("That link points to one video, not a playlist. Paste the playlist's URL.")
        }
        Err(error) => bail!("Could not load the playlist: {error}"),
    };
    if remote.id != playlist_id {
        bail!("That link belongs to a different playlist.");
    }
    if remote.items.len() < 2 {
        bail!("The playlist is empty or only one video was found. Nothing was changed.");
    }

    let current_settings = settings.read().clone();
    let rows_for_plan = rows.clone();
    let plan = tauri::async_runtime::spawn_blocking(move || {
        build_plan(&remote, profiles, &rows_for_plan, &links, &current_settings)
    })
    .await
    .map_err(|error| anyhow::anyhow!("playlist preview failed: {error}"))??;

    remember_preview_source(db, &plan, inferred_links.as_deref(), &remember_source_kinds)?;

    let print = fingerprint(&plan, &rows, &settings.read());
    let token = Uuid::new_v4().to_string();
    let preview = summarize(&plan, token.clone());
    state.plans.lock().insert(
        token,
        CachedPlan {
            fingerprint: print,
            plan,
            created: Instant::now(),
        },
    );
    Ok(PreviewOutcome::Ready { preview })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FileLocation {
    New,
    Staged,
    Old,
    Missing,
}

fn locate_journal_file(entry: &PlaylistSyncJournalEntry) -> FileLocation {
    let new = Path::new(&entry.new_path);
    let staged = Path::new(&entry.staged_path);
    let old = Path::new(&entry.old_path);
    match entry.phase.as_str() {
        "placed" => {
            if new.exists() {
                FileLocation::New
            } else if staged.exists() {
                FileLocation::Staged
            } else if old.exists() {
                FileLocation::Old
            } else {
                FileLocation::Missing
            }
        }
        "staged" => {
            if staged.exists() {
                FileLocation::Staged
            } else if new.exists() {
                FileLocation::New
            } else if old.exists() {
                FileLocation::Old
            } else {
                FileLocation::Missing
            }
        }
        // A resumed rollback must never treat a fully restored file as placed
        // just because some other move now occupies its old destination.
        "restored" => {
            if old.exists() {
                FileLocation::Old
            } else {
                FileLocation::Missing
            }
        }
        _ => {
            if staged.exists() {
                FileLocation::Staged
            } else if old.exists() {
                FileLocation::Old
            } else {
                FileLocation::Missing
            }
        }
    }
}

/// Roll a journal back to the old paths. Placement is undone in two passes so
/// swaps and cycles never collide: every file sitting at a new path is first
/// moved back to its unique staging path, then every staged file returns to
/// its old path. The journal is deleted only after both passes succeed, so an
/// interrupted rollback can resume on the next startup.
fn rollback_journal(
    db: &Database,
    entries: &[PlaylistSyncJournalEntry],
    plan_id: &str,
) -> Result<()> {
    let mut errors: Vec<String> = Vec::new();
    for entry in entries {
        if locate_journal_file(entry) == FileLocation::New {
            let new = Path::new(&entry.new_path);
            let staged = Path::new(&entry.staged_path);
            if staged.exists() {
                errors.push(format!("staging path {} is occupied", staged.display()));
                continue;
            }
            if let Some(parent) = staged.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Err(err) = fs::rename(new, staged) {
                errors.push(format!(
                    "could not stage {} for rollback: {err}",
                    new.display()
                ));
            }
        }
    }
    if !errors.is_empty() {
        bail!("could not roll back sync files: {}", errors.join("; "));
    }
    // Every file that was placed has now been moved to its staging path, so
    // restore based on the staging files themselves. Checking "new exists"
    // here would mistake a path restored moments ago for a placed file,
    // leaving another swap entry behind.
    for entry in entries {
        let staged = Path::new(&entry.staged_path);
        if !staged.exists() {
            continue;
        }
        let old = Path::new(&entry.old_path);
        if old.exists() {
            errors.push(format!(
                "cannot restore {} because it already exists",
                old.display()
            ));
            continue;
        }
        if let Some(parent) = old.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Err(err) = fs::rename(staged, old) {
            errors.push(format!("could not restore {}: {err}", old.display()));
        } else {
            let _ = db.set_sync_journal_phase(plan_id, entry.seq, "restored");
        }
    }
    if !errors.is_empty() {
        bail!("could not roll back sync files: {}", errors.join("; "));
    }
    db.delete_sync_journal(plan_id)?;
    Ok(())
}

/// Called once at startup before downloads are loaded. A journal left in the
/// database means a previous sync never committed its rows, so the files are
/// put back where the old rows expect them.
pub fn recover_sync_journal(db: &Database) {
    let entries = match db.list_sync_journal() {
        Ok(entries) => entries,
        Err(err) => {
            eprintln!("could not read the playlist sync journal: {err}");
            return;
        }
    };
    let mut plans: Vec<(String, Vec<PlaylistSyncJournalEntry>)> = Vec::new();
    for entry in entries {
        match plans.iter_mut().find(|(id, _)| *id == entry.plan_id) {
            Some((_, list)) => list.push(entry),
            None => plans.push((entry.plan_id.clone(), vec![entry])),
        }
    }
    for (plan_id, entries) in plans {
        if let Err(err) = rollback_journal(db, &entries, &plan_id) {
            eprintln!("could not recover an interrupted playlist sync: {err}");
        }
    }
}

fn journal_entries(plan_id: &str, moves: &[FileMove]) -> Result<Vec<PlaylistSyncJournalEntry>> {
    let short = &plan_id[..plan_id.len().min(8)];
    let mut blocked: HashSet<String> = HashSet::new();
    for file_move in moves {
        blocked.insert(path_key(&file_move.old));
        blocked.insert(path_key(&file_move.new));
    }
    let mut entries = Vec::with_capacity(moves.len());
    for (seq, file_move) in moves.iter().enumerate() {
        let parent = file_move.old.parent().unwrap_or_else(|| Path::new(""));
        let mut counter = 0u64;
        let staged = loop {
            let candidate = parent.join(format!(".md-sync-{short}-{seq}-{counter}.tmp"));
            let key = path_key(&candidate);
            if !candidate.exists() && !blocked.contains(&key) {
                break candidate;
            }
            counter += 1;
            if counter > 10_000 {
                bail!(
                    "could not reserve a staging file for {}",
                    file_move.old.display()
                );
            }
        };
        blocked.insert(path_key(&staged));
        entries.push(PlaylistSyncJournalEntry {
            plan_id: plan_id.to_string(),
            seq: seq as i64,
            old_path: file_move.old.to_string_lossy().to_string(),
            staged_path: staged.to_string_lossy().to_string(),
            new_path: file_move.new.to_string_lossy().to_string(),
            phase: "pending".to_string(),
        });
    }
    Ok(entries)
}

fn stage_moves(
    db: &Database,
    entries: &mut [PlaylistSyncJournalEntry],
    plan_id: &str,
) -> Result<()> {
    for entry in entries.iter_mut() {
        let old = Path::new(&entry.old_path);
        if !old.is_file() {
            bail!("A file planned for sync is missing: {}", old.display());
        }
        let staged = Path::new(&entry.staged_path);
        if staged.exists() {
            bail!("Staging path is occupied: {}", staged.display());
        }
        fs::rename(old, staged)
            .with_context(|| format!("could not move {} out of the way", old.display()))?;
        entry.phase = "staged".to_string();
    }
    if !entries.is_empty() {
        db.set_sync_journal_plan_phase(plan_id, "staged")?;
    }
    Ok(())
}

fn place_moves(
    db: &Database,
    entries: &mut [PlaylistSyncJournalEntry],
    plan_id: &str,
) -> Result<()> {
    for entry in entries.iter_mut() {
        let staged = Path::new(&entry.staged_path);
        if !staged.is_file() {
            bail!("A staged sync file disappeared: {}", staged.display());
        }
        let new = Path::new(&entry.new_path);
        if new.exists() {
            bail!("A destination file appeared during sync: {}", new.display());
        }
        if let Some(parent) = new.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(staged, new)
            .with_context(|| format!("could not rename to {}", new.display()))?;
        entry.phase = "placed".to_string();
    }
    if !entries.is_empty() {
        db.set_sync_journal_plan_phase(plan_id, "placed")?;
    }
    Ok(())
}

/// The database/manager half of apply, behind a small seam so tests can run
/// the full file + journal + commit flow without a Tauri app handle.
trait SyncCommitter {
    fn commit_sync(
        &self,
        profiles: &[PlaylistSyncProfile],
        replaced_links: &[(String, MediaKind, Vec<PlaylistSyncLink>)],
        delete_ids: &[String],
        updated: &[DownloadItem],
        new_items: &[DownloadItem],
        journal_plan: &str,
    ) -> Result<()>;
}

impl SyncCommitter for Arc<DownloadManager> {
    fn commit_sync(
        &self,
        profiles: &[PlaylistSyncProfile],
        replaced_links: &[(String, MediaKind, Vec<PlaylistSyncLink>)],
        delete_ids: &[String],
        updated: &[DownloadItem],
        new_items: &[DownloadItem],
        journal_plan: &str,
    ) -> Result<()> {
        self.commit_sync_apply(
            profiles,
            replaced_links,
            delete_ids,
            updated,
            new_items,
            journal_plan,
        )
    }
}

impl SyncCommitter for Database {
    fn commit_sync(
        &self,
        profiles: &[PlaylistSyncProfile],
        replaced_links: &[(String, MediaKind, Vec<PlaylistSyncLink>)],
        delete_ids: &[String],
        updated: &[DownloadItem],
        new_items: &[DownloadItem],
        journal_plan: &str,
    ) -> Result<()> {
        self.commit_playlist_sync(
            profiles,
            replaced_links,
            delete_ids,
            updated,
            new_items,
            Some(journal_plan),
        )
    }
}

fn apply_plan(
    manager: &Arc<DownloadManager>,
    db: &Arc<Database>,
    plan: SyncPlan,
) -> Result<PlaylistSyncReport> {
    apply_plan_with(db, plan, manager)
}

fn apply_plan_with(
    db: &Arc<Database>,
    plan: SyncPlan,
    committer: &dyn SyncCommitter,
) -> Result<PlaylistSyncReport> {
    let plan_id = Uuid::new_v4().to_string();
    let moves: Vec<FileMove> = plan
        .profiles
        .iter()
        .flat_map(|profile| profile.moves.iter().cloned())
        .collect();
    let moved = moves.len();
    for file_move in &moves {
        if !file_move.old.is_file() {
            bail!(
                "A file planned for sync is missing: {}",
                file_move.old.display()
            );
        }
    }
    let mut entries = journal_entries(&plan_id, &moves)?;
    let journaled = !entries.is_empty();
    if journaled {
        db.insert_sync_journal(&entries)?;
    }

    let mut trashed = 0usize;
    let file_result: Result<()> = (|| {
        stage_moves(db, &mut entries, &plan_id)?;
        place_moves(db, &mut entries, &plan_id)?;
        for profile in &plan.profiles {
            for removal in &profile.removals {
                if let Some(main) = &removal.main {
                    if main.is_file() {
                        trash::delete(main).with_context(|| {
                            format!("could not move {} to Trash", main.display())
                        })?;
                        trashed += 1;
                    }
                }
                for sidecar in &removal.sidecars {
                    if sidecar.is_file() {
                        trash::delete(sidecar).with_context(|| {
                            format!("could not move {} to Trash", sidecar.display())
                        })?;
                        trashed += 1;
                    }
                }
            }
        }
        Ok(())
    })();
    if let Err(err) = file_result {
        if journaled {
            if let Err(rollback) = rollback_journal(db, &entries, &plan_id) {
                return Err(anyhow!(
                    "{err}; rolling back the renames also failed: {rollback}"
                ));
            }
        }
        return Err(err);
    }

    let profiles: Vec<PlaylistSyncProfile> = plan
        .profiles
        .iter()
        .map(|profile| profile.profile.clone())
        .collect();
    let replaced_links: Vec<(String, MediaKind, Vec<PlaylistSyncLink>)> = plan
        .profiles
        .iter()
        .map(|profile| {
            (
                profile.profile.playlist_id.clone(),
                profile.profile.media_kind,
                profile.links.clone(),
            )
        })
        .collect();
    let mut delete_ids: Vec<String> = Vec::new();
    for profile in &plan.profiles {
        delete_ids.extend(profile.replacement_delete_ids.iter().cloned());
        delete_ids.extend(
            profile
                .removals
                .iter()
                .map(|removal| removal.download_id.clone()),
        );
    }
    delete_ids.sort();
    delete_ids.dedup();
    let updated: Vec<DownloadItem> = plan
        .profiles
        .iter()
        .flat_map(|profile| profile.updated_rows.iter().cloned())
        .collect();
    let new_items: Vec<DownloadItem> = plan
        .profiles
        .iter()
        .flat_map(|profile| profile.new_downloads.iter().cloned())
        .collect();
    let queued = new_items.len();

    if let Err(err) = committer.commit_sync(
        &profiles,
        &replaced_links,
        &delete_ids,
        &updated,
        &new_items,
        &plan_id,
    ) {
        if journaled {
            if let Err(rollback) = rollback_journal(db, &entries, &plan_id) {
                return Err(anyhow!(
                    "{err}; rolling back the renames also failed: {rollback}"
                ));
            }
        }
        return Err(err);
    }

    let mut warnings: Vec<String> = Vec::new();
    for profile in &plan.profiles {
        let Some(list) = &profile.m3u8 else {
            continue;
        };
        let mut wrote_new = true;
        if let (Some(path), Some(content)) = (&list.path, &list.content) {
            if let Some(parent) = path.parent() {
                if let Err(err) = fs::create_dir_all(parent) {
                    warnings.push(format!("Could not create {}: {err}", parent.display()));
                    wrote_new = false;
                }
            }
            if wrote_new {
                if let Err(err) = fs::write(path, content) {
                    warnings.push(format!("Could not write {}: {err}", path.display()));
                    wrote_new = false;
                }
            }
        }
        // Never remove the old list if its replacement could not be written.
        if wrote_new {
            if let Some(old) = &list.old_path {
                if old.exists() {
                    if let Err(err) = fs::remove_file(old) {
                        warnings.push(format!(
                            "Could not remove the old playlist file {}: {err}",
                            old.display()
                        ));
                    }
                }
            }
        }
    }

    Ok(PlaylistSyncReport {
        playlist_title: plan.playlist_title,
        moved,
        trashed,
        queued,
        warnings,
    })
}

/// Apply a previously previewed sync. The token is single-use and in memory;
/// the plan is revalidated against the current rows, statuses and files
/// before anything moves.
pub async fn apply_playlist_sync(
    manager: &Arc<DownloadManager>,
    db: &Arc<Database>,
    settings: &Arc<parking_lot::RwLock<AppSettings>>,
    state: &PlaylistSyncState,
    token: String,
) -> Result<PlaylistSyncReport> {
    let cached = {
        let mut plans = state.plans.lock();
        plans.retain(|_, cached| cached.created.elapsed() < PLAN_TTL);
        plans.remove(&token)
    };
    let Some(cached) = cached else {
        bail!("This preview is no longer valid. Run Sync again.");
    };
    if cached.created.elapsed() >= PLAN_TTL {
        bail!("This preview has expired. Run Sync again.");
    }
    let _lock = state.apply_lock.lock().await;
    let rows = manager.list();
    let current_settings = settings.read().clone();
    if fingerprint(&cached.plan, &rows, &current_settings) != cached.fingerprint {
        bail!("The library or settings changed since this preview. Run Sync again.");
    }
    ensure_not_busy(&rows, &cached.plan.playlist_id)?;
    let plan = cached.plan;
    let manager = manager.clone();
    let db = db.clone();
    tauri::async_runtime::spawn_blocking(move || apply_plan(&manager, &db, plan))
        .await
        .map_err(|err| anyhow!("playlist sync failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-sync-{name}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn temp_db(name: &str) -> (Database, PathBuf) {
        let path = std::env::temp_dir().join(format!("md-sync-{name}-{}.db", Uuid::new_v4()));
        let db = Database::open(&path).expect("open temp database");
        (db, path)
    }

    fn row(
        id: &str,
        kind: MediaKind,
        url: &str,
        title: &str,
        path: &Path,
        index: i64,
    ) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            url: url.to_string(),
            title: Some(title.to_string()),
            thumbnail: None,
            uploader: Some("Channel".to_string()),
            duration: None,
            status: DownloadStatus::Completed,
            progress: 1.0,
            speed: None,
            eta: None,
            total_size: None,
            downloaded_size: None,
            format: FormatSelection {
                kind,
                ..FormatSelection::default()
            },
            output_path: Some(path.to_string_lossy().to_string()),
            error: None,
            interrupted: false,
            queue_priority: 0,
            playlist_id: Some("pl-test".to_string()),
            playlist_index: Some(index),
            playlist_title: Some("Test Playlist".to_string()),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            raw_log: String::new(),
        }
    }

    fn item(id: &str, title: &str, index: i64) -> PlaylistItem {
        PlaylistItem {
            id: id.to_string(),
            title: title.to_string(),
            webpage_url: format!("https://www.youtube.com/watch?v={id}"),
            duration: None,
            thumbnail: None,
            uploader: Some("Channel".to_string()),
            index,
        }
    }

    #[test]
    fn audio_and_video_lists_get_distinct_names() {
        assert_eq!(m3u8_stem("My Playlist", MediaKind::Video), "My Playlist");
        assert_eq!(
            m3u8_stem("My Playlist", MediaKind::Audio),
            "My Playlist (Audio)"
        );
        assert_eq!(m3u8_stem("   ", MediaKind::Video), "playlist");
    }

    #[test]
    fn canonical_url_unifies_youtube_spellings() {
        assert_eq!(
            canonical_url("https://youtu.be/abc123?si=tracking"),
            "youtube.com/watch?v=abc123"
        );
        assert_eq!(
            canonical_url("https://www.youtube.com/shorts/abc123/"),
            "youtube.com/watch?v=abc123"
        );
        assert_eq!(
            canonical_url("https://www.youtube.com/watch?v=abc123&utm_source=x"),
            "youtube.com/watch?v=abc123"
        );
    }

    #[test]
    fn preview_remembers_a_legacy_source_url_and_its_links() {
        let dir = temp_dir("legacy-source");
        let base = dir.join("Playlist");
        fs::create_dir_all(&base).unwrap();
        let file_one = base.join("01 - New One.mp4");
        let file_two = base.join("02 - Gone.mp4");
        fs::write(&file_one, b"one").unwrap();
        fs::write(&file_two, b"two").unwrap();
        let settings = AppSettings {
            download_dir: dir.to_string_lossy().to_string(),
            ..AppSettings::default()
        };
        let rows = vec![
            row(
                "row-1",
                MediaKind::Video,
                "https://www.youtube.com/watch?v=item1",
                "Old One",
                &file_one,
                1,
            ),
            row(
                "row-2",
                MediaKind::Video,
                "https://www.youtube.com/watch?v=item2",
                "Gone",
                &file_two,
                2,
            ),
        ];
        let source = "https://www.youtube.com/playlist?list=pl-test";
        let inferred = infer_legacy("pl-test", &rows, source, "2026-01-02T00:00:00Z").unwrap();
        let remote = PlaylistInfo {
            id: "pl-test".to_string(),
            title: "Test Playlist".to_string(),
            uploader: Some("Channel".to_string()),
            item_count: 2,
            items: vec![item("item1", "New One", 1), item("item3", "Added", 2)],
            source_url: source.to_string(),
        };
        let plan = build_plan(&remote, inferred.0, &rows, &inferred.1, &settings).unwrap();
        assert_eq!(plan.profiles[0].preview.removals.len(), 1);
        let (db, db_path) = temp_db("legacy-source");
        remember_preview_source(&db, &plan, Some(&inferred.1), &[]).unwrap();

        let profiles = db.get_sync_profiles("pl-test").unwrap();
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].source_url, source);
        let links = db.get_sync_links("pl-test").unwrap();
        assert_eq!(links.len(), 2);
        assert!(links.iter().any(|link| link.download_id == "row-2"));

        // A second preview finds the remembered URL and still sees the removal.
        let again = build_plan(&remote, profiles, &rows, &links, &settings).unwrap();
        assert_eq!(again.profiles[0].preview.additions.len(), 1);
        assert_eq!(again.profiles[0].preview.removals.len(), 1);
        assert_eq!(again.profiles[0].profile.source_url, source);

        fs::remove_dir_all(dir).unwrap();
        let _ = fs::remove_file(db_path);
    }

    #[test]
    fn legacy_failed_row_is_linked_so_sync_replaces_it() {
        let dir = temp_dir("legacy-failed");
        let base = dir.join("Playlist");
        fs::create_dir_all(&base).unwrap();
        let kept = base.join("01 - Kept.mp4");
        fs::write(&kept, b"kept").unwrap();
        let settings = AppSettings {
            download_dir: dir.to_string_lossy().to_string(),
            ..AppSettings::default()
        };
        let mut failed = row(
            "row-failed",
            MediaKind::Video,
            "https://www.youtube.com/watch?v=item2",
            "Failed",
            &base.join("missing.mp4"),
            2,
        );
        failed.status = DownloadStatus::Failed;
        failed.output_path = None;
        failed.error = Some("Video unavailable".to_string());
        let mut newer_failed_retry = failed.clone();
        newer_failed_retry.id = "row-failed-retry".to_string();
        newer_failed_retry.updated_at = "2026-01-03T00:00:00Z".to_string();
        let rows = vec![
            row(
                "row-kept",
                MediaKind::Video,
                "https://www.youtube.com/watch?v=item1",
                "Kept",
                &kept,
                1,
            ),
            failed,
            newer_failed_retry,
        ];
        let source = "https://www.youtube.com/playlist?list=pl-test";
        let inferred = infer_legacy("pl-test", &rows, source, "2026-01-02T00:00:00Z").unwrap();
        assert_eq!(inferred.1.len(), 2);
        let linked: Vec<&str> = inferred
            .1
            .iter()
            .map(|link| link.download_id.as_str())
            .collect();
        assert!(linked.contains(&"row-kept"));
        assert!(linked.contains(&"row-failed-retry"));
        assert!(!linked.contains(&"row-failed"));

        let remote = PlaylistInfo {
            id: "pl-test".to_string(),
            title: "Test Playlist".to_string(),
            uploader: Some("Channel".to_string()),
            item_count: 2,
            items: vec![item("item1", "Kept", 1), item("item2", "Retry", 2)],
            source_url: source.to_string(),
        };
        let plan = build_plan(&remote, inferred.0, &rows, &inferred.1, &settings).unwrap();
        let profile = &plan.profiles[0];
        assert_eq!(profile.preview.additions.len(), 1);
        assert_eq!(profile.preview.additions[0].title, "Retry");
        assert_eq!(profile.replacement_delete_ids, vec!["row-failed-retry"]);
        assert!(profile
            .links
            .iter()
            .all(|link| link.download_id != "row-failed-retry"));

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unique_target_avoids_untracked_files_and_reserved_names() {
        let dir = temp_dir("collision");
        let base = dir.join("Track.mp4");
        fs::write(&base, b"untracked").unwrap();
        let mut vacating = HashSet::new();
        let mut reserved = HashSet::new();
        let target = unique_target(&base, Path::new("other"), &vacating, &reserved);
        assert_eq!(target, dir.join("Track (1).mp4"));
        reserved.insert(path_key(&target));
        let next = unique_target(&base, Path::new("other"), &vacating, &reserved);
        assert_eq!(next, dir.join("Track (2).mp4"));
        vacating.insert(path_key(&base));
        assert_eq!(
            unique_target(&base, Path::new("other"), &vacating, &reserved),
            base
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn journal_rollback_restores_a_swap() {
        let dir = temp_dir("swap");
        let old_a = dir.join("a.mp4");
        let old_b = dir.join("b.mp4");
        let staged_a = dir.join(".stage-a");
        let staged_b = dir.join(".stage-b");
        // Both files have been placed at each other's old paths.
        fs::write(&old_a, b"B").unwrap();
        fs::write(&old_b, b"A").unwrap();
        let (db, db_path) = temp_db("swap");
        let plan_id = "swap-plan";
        let entries = vec![
            PlaylistSyncJournalEntry {
                plan_id: plan_id.to_string(),
                seq: 0,
                old_path: old_a.to_string_lossy().to_string(),
                staged_path: staged_a.to_string_lossy().to_string(),
                new_path: old_b.to_string_lossy().to_string(),
                phase: "placed".to_string(),
            },
            PlaylistSyncJournalEntry {
                plan_id: plan_id.to_string(),
                seq: 1,
                old_path: old_b.to_string_lossy().to_string(),
                staged_path: staged_b.to_string_lossy().to_string(),
                new_path: old_a.to_string_lossy().to_string(),
                phase: "placed".to_string(),
            },
        ];
        db.insert_sync_journal(&entries).unwrap();
        rollback_journal(&db, &entries, plan_id).unwrap();
        assert_eq!(fs::read(&old_a).unwrap(), b"A");
        assert_eq!(fs::read(&old_b).unwrap(), b"B");
        assert!(!staged_a.exists());
        assert!(!staged_b.exists());
        assert!(db.list_sync_journal().unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
        let _ = fs::remove_file(db_path);
    }

    #[test]
    fn planner_renames_adds_removes_and_keeps_untracked_files() {
        let dir = temp_dir("plan");
        let settings = AppSettings {
            download_dir: dir.to_string_lossy().to_string(),
            filename_pattern: "{title}".to_string(),
            playlist_filename_pattern: "Media Downloader/{kind}/{collection}/{index} - {title}"
                .to_string(),
            ..AppSettings::default()
        };
        let kind = MediaKind::Video;
        let base = dir.join("Media Downloader").join("Video").join("Playlist");
        fs::create_dir_all(&base).unwrap();
        let old_one = base.join("01 - Old One.mp4");
        let old_two = base.join("02 - Gone.mp4");
        let untracked = base.join("01 - New One.mp4");
        fs::write(&old_one, b"one").unwrap();
        fs::write(&old_two, b"two").unwrap();
        fs::write(&untracked, b"untracked").unwrap();
        fs::write(base.join("01 - Old One.en.vtt"), b"sub").unwrap();

        let rows = vec![
            row(
                "row-1",
                kind,
                "https://www.youtube.com/watch?v=item1",
                "Old One",
                &old_one,
                1,
            ),
            row(
                "row-2",
                kind,
                "https://www.youtube.com/watch?v=item2",
                "Gone",
                &old_two,
                2,
            ),
        ];
        let links = vec![
            PlaylistSyncLink {
                playlist_id: "pl-test".to_string(),
                media_kind: kind,
                item_id: "item1".to_string(),
                url: "https://www.youtube.com/watch?v=item1".to_string(),
                download_id: "row-1".to_string(),
            },
            PlaylistSyncLink {
                playlist_id: "pl-test".to_string(),
                media_kind: kind,
                item_id: "item2".to_string(),
                url: "https://www.youtube.com/watch?v=item2".to_string(),
                download_id: "row-2".to_string(),
            },
        ];
        let profile = PlaylistSyncProfile {
            playlist_id: "pl-test".to_string(),
            media_kind: kind,
            source_url: "https://www.youtube.com/playlist?list=pl-test".to_string(),
            playlist_title: "Test Playlist".to_string(),
            uploader: Some("Channel".to_string()),
            format: FormatSelection {
                kind,
                ..FormatSelection::default()
            },
            m3u8_path: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        };
        let remote = PlaylistInfo {
            id: "pl-test".to_string(),
            title: "Test Playlist".to_string(),
            uploader: Some("Channel".to_string()),
            item_count: 3,
            items: vec![
                item("item1", "New One", 1),
                item("item3", "Added", 2),
                item("item4", "Also Added", 3),
            ],
            source_url: "https://www.youtube.com/playlist?list=pl-test".to_string(),
        };

        let plan = build_plan(&remote, vec![profile], &rows, &links, &settings).unwrap();
        let profile = &plan.profiles[0];
        assert_eq!(profile.preview.additions.len(), 2);
        assert_eq!(profile.preview.removals.len(), 1);
        assert_eq!(profile.preview.removals[0].download_id, "row-2");
        assert_eq!(profile.preview.renames.len(), 1);
        // The untracked file already owns the desired name, so the tracked
        // rename is padded instead of overwriting it.
        let moved = profile
            .moves
            .iter()
            .find(|m| m.old == old_one)
            .expect("main rename");
        assert_eq!(moved.new, base.join("01 - New One (1).mp4"));
        // Sidecars follow the renamed media file.
        assert!(profile
            .moves
            .iter()
            .any(|m| m.old == base.join("01 - Old One.en.vtt")
                && m.new == base.join("01 - New One (1).en.vtt")));
        assert!(untracked.is_file());
        assert_eq!(profile.removals[0].main.as_deref(), Some(old_two.as_path()));
        assert!(profile
            .new_downloads
            .iter()
            .all(|row| row.status == DownloadStatus::Queued));
        assert_eq!(profile.updated_rows.len(), 1);
        assert_eq!(profile.updated_rows[0].id, "row-1");
        let list = profile.m3u8.as_ref().unwrap();
        assert!(list.path.as_ref().unwrap().ends_with("Test Playlist.m3u8"));
        let content = list.content.as_ref().unwrap();
        assert!(content.contains("01 - New One (1).mp4"));
        // Newly queued additions join the list once they finish downloading.
        assert!(!content.contains("Gone"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn removal_keeps_missing_main_for_sidecar_trash_and_fingerprint() {
        let dir = temp_dir("missing-removal");
        let settings = AppSettings {
            download_dir: dir.to_string_lossy().to_string(),
            playlist_filename_pattern: "{index} - {title}".to_string(),
            ..AppSettings::default()
        };
        let kind = MediaKind::Video;
        let kept = dir.join("01 - Keep.mp4");
        let gone = dir.join("02 - Gone.mp4");
        let sidecar = dir.join("02 - Gone.en.vtt");
        fs::create_dir_all(&dir).unwrap();
        fs::write(&kept, b"keep").unwrap();
        fs::write(&sidecar, b"sub").unwrap();

        let rows = vec![
            row(
                "row-1",
                kind,
                "https://www.youtube.com/watch?v=item1",
                "Keep",
                &kept,
                1,
            ),
            row(
                "row-2",
                kind,
                "https://www.youtube.com/watch?v=item2",
                "Gone",
                &gone,
                2,
            ),
        ];
        let links = vec![
            PlaylistSyncLink {
                playlist_id: "pl-test".to_string(),
                media_kind: kind,
                item_id: "item1".to_string(),
                url: "https://www.youtube.com/watch?v=item1".to_string(),
                download_id: "row-1".to_string(),
            },
            PlaylistSyncLink {
                playlist_id: "pl-test".to_string(),
                media_kind: kind,
                item_id: "item2".to_string(),
                url: "https://www.youtube.com/watch?v=item2".to_string(),
                download_id: "row-2".to_string(),
            },
        ];
        let profile = PlaylistSyncProfile {
            playlist_id: "pl-test".to_string(),
            media_kind: kind,
            source_url: "https://www.youtube.com/playlist?list=pl-test".to_string(),
            playlist_title: "Test Playlist".to_string(),
            uploader: Some("Channel".to_string()),
            format: FormatSelection {
                kind,
                ..FormatSelection::default()
            },
            m3u8_path: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        };
        let remote = PlaylistInfo {
            id: "pl-test".to_string(),
            title: "Test Playlist".to_string(),
            uploader: Some("Channel".to_string()),
            item_count: 1,
            items: vec![item("item1", "Keep", 1)],
            source_url: "https://www.youtube.com/playlist?list=pl-test".to_string(),
        };

        let plan = build_plan(&remote, vec![profile], &rows, &links, &settings).unwrap();
        let profile = &plan.profiles[0];
        assert_eq!(profile.preview.removals.len(), 1);
        assert!(!profile.preview.removals[0].file_exists);
        assert_eq!(profile.removals[0].main.as_deref(), Some(gone.as_path()));
        assert_eq!(profile.removals[0].sidecars, vec![sidecar.clone()]);
        assert!(plan.fingerprint_paths.contains(&gone));
        assert!(plan.fingerprint_paths.contains(&sidecar));
        // The unchanged completed file is part of the fingerprint too, so
        // deleting it after preview invalidates the plan.
        assert!(plan.fingerprint_paths.contains(&kept));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn swap_is_staged_and_placed_without_overwriting() {
        let dir = temp_dir("swap-apply");
        let a = dir.join("a.mp4");
        let b = dir.join("b.mp4");
        fs::write(&a, b"A").unwrap();
        fs::write(&b, b"B").unwrap();
        let (db, db_path) = temp_db("swap-apply");
        let plan_id = "swap-apply-plan";
        let moves = vec![
            FileMove {
                old: a.clone(),
                new: b.clone(),
            },
            FileMove {
                old: b.clone(),
                new: a.clone(),
            },
        ];
        let mut entries = journal_entries(plan_id, &moves).unwrap();
        db.insert_sync_journal(&entries).unwrap();
        stage_moves(&db, &mut entries, plan_id).unwrap();
        assert!(!a.exists());
        assert!(!b.exists());
        place_moves(&db, &mut entries, plan_id).unwrap();
        assert_eq!(fs::read(&a).unwrap(), b"B");
        assert_eq!(fs::read(&b).unwrap(), b"A");
        assert_eq!(db.list_sync_journal().unwrap().len(), 2);
        db.delete_sync_journal(plan_id).unwrap();
        assert!(db.list_sync_journal().unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
        let _ = fs::remove_file(db_path);
    }

    #[test]
    fn place_failure_rolls_back_without_overwriting_new_file() {
        let dir = temp_dir("place-fail");
        let old = dir.join("old.mp4");
        let new = dir.join("new.mp4");
        fs::write(&old, b"payload").unwrap();
        let (db, db_path) = temp_db("place-fail");
        let plan_id = "place-fail-plan";
        let moves = vec![FileMove {
            old: old.clone(),
            new: new.clone(),
        }];
        let mut entries = journal_entries(plan_id, &moves).unwrap();
        db.insert_sync_journal(&entries).unwrap();
        stage_moves(&db, &mut entries, plan_id).unwrap();
        assert!(!old.exists());
        fs::write(&new, b"appeared").unwrap();
        let err = place_moves(&db, &mut entries, plan_id).unwrap_err();
        assert!(err.to_string().contains("appeared"));
        rollback_journal(&db, &entries, plan_id).unwrap();
        assert_eq!(fs::read(&old).unwrap(), b"payload");
        assert_eq!(fs::read(&new).unwrap(), b"appeared");
        assert!(db.list_sync_journal().unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
        let _ = fs::remove_file(db_path);
    }

    fn move_plan(
        old: &Path,
        new: &Path,
        old_list: Option<&Path>,
        new_list: Option<&Path>,
        list_content: &str,
    ) -> SyncPlan {
        let kind = MediaKind::Video;
        let mut updated = row(
            "row-1",
            kind,
            "https://www.youtube.com/watch?v=item1",
            "New Title",
            old,
            1,
        );
        updated.output_path = Some(new.to_string_lossy().to_string());
        let m3u8 = new_list.map(|path| M3u8Plan {
            path: Some(path.to_path_buf()),
            content: Some(list_content.to_string()),
            old_path: old_list.map(Path::to_path_buf),
        });
        SyncPlan {
            playlist_id: "pl-test".to_string(),
            playlist_title: "Test Playlist".to_string(),
            profiles: vec![ProfilePlan {
                profile: PlaylistSyncProfile {
                    playlist_id: "pl-test".to_string(),
                    media_kind: kind,
                    source_url: "https://www.youtube.com/playlist?list=pl-test".to_string(),
                    playlist_title: "Test Playlist".to_string(),
                    uploader: Some("Channel".to_string()),
                    format: FormatSelection {
                        kind,
                        ..FormatSelection::default()
                    },
                    m3u8_path: new_list.map(|path| path.to_string_lossy().to_string()),
                    created_at: "2026-01-01T00:00:00Z".to_string(),
                    updated_at: "2026-01-01T00:00:00Z".to_string(),
                },
                preview: ProfileSyncPreview {
                    media_kind: kind,
                    additions: Vec::new(),
                    restorations: Vec::new(),
                    renames: Vec::new(),
                    removals: Vec::new(),
                },
                moves: vec![FileMove {
                    old: old.to_path_buf(),
                    new: new.to_path_buf(),
                }],
                removals: Vec::new(),
                updated_rows: vec![updated],
                new_downloads: Vec::new(),
                links: vec![PlaylistSyncLink {
                    playlist_id: "pl-test".to_string(),
                    media_kind: kind,
                    item_id: "item1".to_string(),
                    url: "https://www.youtube.com/watch?v=item1".to_string(),
                    download_id: "row-1".to_string(),
                }],
                replacement_delete_ids: Vec::new(),
                m3u8,
            }],
            fingerprint_paths: Vec::new(),
            profile_kinds: vec![kind],
        }
    }

    #[test]
    fn apply_moves_files_commits_rows_and_swaps_the_managed_list() {
        let dir = temp_dir("apply-integration");
        let old = dir.join("old.mp4");
        let new = dir.join("new.mp4");
        let old_list = dir.join("Test Playlist.m3u8");
        let new_list = dir.join("New Playlist.m3u8");
        fs::write(&old, b"payload").unwrap();
        fs::write(&old_list, b"old list").unwrap();
        let (database, db_path) = temp_db("apply-integration");
        let db = Arc::new(database);
        let plan = move_plan(
            &old,
            &new,
            Some(&old_list),
            Some(&new_list),
            "#EXTM3U\nnew.mp4\n",
        );

        let report = apply_plan_with(&db, plan, db.as_ref()).unwrap();

        assert_eq!(report.moved, 1);
        assert_eq!(report.trashed, 0);
        assert_eq!(report.queued, 0);
        assert!(report.warnings.is_empty());
        assert!(!old.exists());
        assert_eq!(fs::read(&new).unwrap(), b"payload");
        assert!(!old_list.exists());
        assert_eq!(fs::read(&new_list).unwrap(), b"#EXTM3U\nnew.mp4\n");
        assert!(db.list_sync_journal().unwrap().is_empty());
        let stored = db.get_download("row-1").unwrap().unwrap();
        assert_eq!(
            stored.output_path.as_deref(),
            Some(new.to_string_lossy().as_ref())
        );
        let profile = db.get_sync_profiles("pl-test").unwrap().remove(0);
        assert_eq!(
            profile.m3u8_path.as_deref(),
            Some(new_list.to_string_lossy().as_ref())
        );

        fs::remove_dir_all(dir).unwrap();
        let _ = fs::remove_file(db_path);
    }

    struct FailingCommit;

    impl SyncCommitter for FailingCommit {
        fn commit_sync(
            &self,
            _profiles: &[PlaylistSyncProfile],
            _replaced_links: &[(String, MediaKind, Vec<PlaylistSyncLink>)],
            _delete_ids: &[String],
            _updated: &[DownloadItem],
            _new_items: &[DownloadItem],
            _journal_plan: &str,
        ) -> Result<()> {
            bail!("database commit failed")
        }
    }

    #[test]
    fn failed_database_commit_rolls_the_moved_file_back() {
        let dir = temp_dir("apply-commit-fail");
        let old = dir.join("old.mp4");
        let new = dir.join("new.mp4");
        fs::write(&old, b"payload").unwrap();
        let (database, db_path) = temp_db("apply-commit-fail");
        let db = Arc::new(database);
        let plan = move_plan(&old, &new, None, None, "");

        let err = apply_plan_with(&db, plan, &FailingCommit).unwrap_err();

        assert!(err.to_string().contains("database commit failed"));
        assert_eq!(fs::read(&old).unwrap(), b"payload");
        assert!(!new.exists());
        assert!(db.list_sync_journal().unwrap().is_empty());
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().starts_with(".md-sync-"))
            .collect();
        assert!(leftovers.is_empty());

        fs::remove_dir_all(dir).unwrap();
        let _ = fs::remove_file(db_path);
    }
}
