use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Video,
    Audio,
}

impl MediaKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            MediaKind::Video => "video",
            MediaKind::Audio => "audio",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

impl DownloadStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            DownloadStatus::Queued => "queued",
            DownloadStatus::Downloading => "downloading",
            DownloadStatus::Paused => "paused",
            DownloadStatus::Completed => "completed",
            DownloadStatus::Failed => "failed",
            DownloadStatus::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FormatKind {
    Video,
    Audio,
    VideoAudio,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatInfo {
    pub format_id: String,
    pub ext: String,
    pub resolution: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub fps: Option<f64>,
    pub vcodec: Option<String>,
    pub acodec: Option<String>,
    pub abr: Option<f64>,
    pub filesize: Option<i64>,
    pub filesize_approx: Option<i64>,
    pub quality: String,
    pub kind: FormatKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrack {
    pub lang: String,
    pub name: Option<String>,
    pub ext: String,
    pub auto_generated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub id: String,
    pub title: String,
    pub webpage_url: String,
    pub uploader: Option<String>,
    pub channel: Option<String>,
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
    pub upload_date: Option<String>,
    pub view_count: Option<i64>,
    pub description: Option<String>,
    pub is_live: bool,
    pub availability: Option<String>,
    pub formats: Vec<FormatInfo>,
    pub subtitles: Vec<SubtitleTrack>,
    pub playlist_title: Option<String>,
    pub playlist_index: Option<i64>,
    pub playlist_count: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistItem {
    pub id: String,
    pub title: String,
    pub webpage_url: String,
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
    pub index: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistInfo {
    pub id: String,
    pub title: String,
    pub uploader: Option<String>,
    pub item_count: i64,
    pub items: Vec<PlaylistItem>,
    /// The page that lists this playlist, used for later syncs.
    pub source_url: String,
}

/// One synced playlist copy: a playlist in either video or audio form.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSyncProfile {
    pub playlist_id: String,
    pub media_kind: MediaKind,
    pub source_url: String,
    pub playlist_title: String,
    pub uploader: Option<String>,
    pub format: FormatSelection,
    pub m3u8_path: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// One source video linked to its downloaded row in a sync profile.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSyncLink {
    pub playlist_id: String,
    pub media_kind: MediaKind,
    pub item_id: String,
    pub url: String,
    pub download_id: String,
}

/// A rename recorded before any file moves, so an interrupted sync can roll back.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSyncJournalEntry {
    pub plan_id: String,
    pub seq: i64,
    pub old_path: String,
    pub staged_path: String,
    pub new_path: String,
    pub phase: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MetadataResult {
    Video(Box<MediaInfo>),
    Playlist(PlaylistInfo),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatSelection {
    pub kind: MediaKind,
    pub quality: String,
    pub container: Option<String>,
    pub audio_format: Option<String>,
    pub audio_quality: Option<String>,
    /// Preferred video codec: auto, h264, h265, vp9 or av1.
    #[serde(default)]
    pub video_codec: Option<String>,
    /// Maximum frame rate: auto, 60, 30 or 24.
    #[serde(default)]
    pub video_fps: Option<String>,
    /// Audio sample rate in Hz, or auto.
    #[serde(default)]
    pub audio_sample_rate: Option<String>,
    /// Audio channels: auto, stereo or mono.
    #[serde(default)]
    pub audio_channels: Option<String>,
    /// Subtitle sidecar format when subtitles are written.
    #[serde(default)]
    pub subtitle_format: Option<String>,
    /// Mux subtitles into the video container.
    #[serde(default)]
    pub embed_subtitles: Option<bool>,
    /// Embed cover art in the media file.
    #[serde(default)]
    pub embed_thumbnail: Option<bool>,
    /// Embed chapter markers in the media file.
    #[serde(default)]
    pub embed_chapters: Option<bool>,
    /// SponsorBlock categories to remove when sponsorblock is on.
    #[serde(default)]
    pub sponsorblock_categories: Option<Vec<String>>,
    pub custom_format: Option<String>,
    pub write_subtitles: bool,
    pub subtitle_langs: Vec<String>,
    pub write_thumbnail: bool,
    pub embed_metadata: bool,
    pub sponsorblock: bool,
    pub clip_start: Option<String>,
    pub clip_end: Option<String>,
}

impl Default for FormatSelection {
    fn default() -> Self {
        Self {
            kind: MediaKind::Video,
            quality: "best".to_string(),
            container: Some("mp4".to_string()),
            audio_format: Some("mp3".to_string()),
            audio_quality: Some("best".to_string()),
            video_codec: Some("auto".to_string()),
            video_fps: Some("auto".to_string()),
            audio_sample_rate: Some("auto".to_string()),
            audio_channels: Some("auto".to_string()),
            subtitle_format: Some("srt".to_string()),
            embed_subtitles: Some(false),
            embed_thumbnail: Some(true),
            embed_chapters: Some(true),
            sponsorblock_categories: Some(vec!["sponsor".to_string()]),
            custom_format: None,
            write_subtitles: false,
            subtitle_langs: Vec::new(),
            write_thumbnail: false,
            embed_metadata: true,
            sponsorblock: false,
            clip_start: None,
            clip_end: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub id: String,
    pub url: String,
    pub title: Option<String>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
    pub duration: Option<f64>,
    pub status: DownloadStatus,
    pub progress: f64,
    pub speed: Option<f64>,
    pub eta: Option<i64>,
    pub total_size: Option<i64>,
    pub downloaded_size: Option<i64>,
    pub format: FormatSelection,
    pub output_path: Option<String>,
    pub error: Option<String>,
    /// Set when the app was closed or crashed while this item was running, so
    /// the queue can say it continues from its saved position. Cleared once the
    /// item finishes, fails or is cancelled.
    #[serde(default)]
    pub interrupted: bool,
    #[serde(default)]
    pub queue_priority: i64,
    pub playlist_id: Option<String>,
    pub playlist_index: Option<i64>,
    pub playlist_title: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub raw_log: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "type",
    content = "data"
)]
pub enum DownloadEvent {
    Started {
        id: String,
        total_size: Option<i64>,
    },
    Progress {
        id: String,
        fraction: f64,
        speed: Option<f64>,
        eta: Option<i64>,
        downloaded: Option<i64>,
        total: Option<i64>,
    },
    Status {
        id: String,
        status: DownloadStatus,
    },
    Completed {
        id: String,
        output_path: String,
    },
    Failed {
        id: String,
        error: String,
        raw_log: String,
    },
    Log {
        id: String,
        line: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub download_dir: String,
    pub filename_pattern: String,
    pub playlist_filename_pattern: String,
    pub playlist_index_prefix: bool,
    pub concurrency: i64,
    pub bandwidth_limit: Option<String>,
    pub proxy: Option<String>,
    /// Optional Netscape-format cookies.txt exported from a browser. This
    /// unlocks private/members-only videos and reduces 403s.
    pub cookies_file: Option<String>,
    /// Read cookies straight from an installed browser ("chrome", "firefox",
    /// ...). Used only when cookies_file is empty, so an explicit export
    /// always wins.
    #[serde(default)]
    pub cookies_browser: Option<String>,
    pub default_format: FormatSelection,
    pub create_m3u8: bool,
    pub theme: String,
    pub language: String,
    /// Hide the window instead of quitting when it is closed. The tray icon
    /// stays available so the app can be reopened or quit from there.
    #[serde(default)]
    pub close_to_tray: bool,
    /// Pick up downloads that were running when the app last closed. When
    /// false they are left paused until the user resumes them.
    #[serde(default = "default_true")]
    pub resume_on_launch: bool,
    /// Check GitHub for a newer release once at launch. Manual checks in
    /// Settings always work, even when this is off.
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    /// Send a desktop notification when a download finishes.
    #[serde(default = "default_true")]
    pub notify_on_complete: bool,
    /// Send a desktop notification when a download fails.
    #[serde(default = "default_true")]
    pub notify_on_failed: bool,
}

fn default_true() -> bool {
    true
}

/// Every download lives under one app-owned folder, split by media kind and
/// then by single video or playlist. The {kind} and {collection} tokens are
/// injected by the download manager when the pattern is rendered.
pub const DEFAULT_FILENAME_PATTERN: &str =
    "Media Downloader/{kind}/{collection}/{uploader}/{title}";
pub const DEFAULT_PLAYLIST_FILENAME_PATTERN: &str =
    "Media Downloader/{kind}/{collection}/{playlist}/{index} - {title}";
/// Patterns written by earlier versions. They are upgraded only when a user
/// still has the untouched default, so custom layouts are never rewritten.
const LEGACY_FILENAME_PATTERN: &str = "{uploader}/{title}";
const LEGACY_PLAYLIST_FILENAME_PATTERN: &str = "{uploader}/{playlist}/{index} - {title}";

impl AppSettings {
    /// Upgrade the built-in folder layout from an earlier version. Custom
    /// patterns are left exactly as the user typed them.
    pub fn migrated(mut self) -> Self {
        if self.filename_pattern == LEGACY_FILENAME_PATTERN {
            self.filename_pattern = DEFAULT_FILENAME_PATTERN.to_string();
        }
        if self.playlist_filename_pattern == LEGACY_PLAYLIST_FILENAME_PATTERN {
            self.playlist_filename_pattern = DEFAULT_PLAYLIST_FILENAME_PATTERN.to_string();
        }
        self
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            download_dir: dirs::download_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| ".".to_string()),
            filename_pattern: DEFAULT_FILENAME_PATTERN.to_string(),
            playlist_filename_pattern: DEFAULT_PLAYLIST_FILENAME_PATTERN.to_string(),
            playlist_index_prefix: true,
            concurrency: 3,
            bandwidth_limit: None,
            proxy: None,
            cookies_file: None,
            cookies_browser: None,
            default_format: FormatSelection::default(),
            create_m3u8: true,
            theme: "system".to_string(),
            language: "en".to_string(),
            close_to_tray: false,
            resume_on_launch: true,
            auto_check_updates: true,
            notify_on_complete: true,
            notify_on_failed: true,
        }
    }
}

#[cfg(test)]
mod event_tests {
    use super::*;

    #[test]
    fn default_patterns_sort_by_kind_and_collection() {
        let settings = AppSettings::default();
        assert!(settings.filename_pattern.contains("{kind}"));
        assert!(settings.filename_pattern.contains("{collection}"));
        assert!(settings.playlist_filename_pattern.contains("{kind}"));
        assert!(settings.playlist_filename_pattern.contains("{collection}"));
        assert!(settings.filename_pattern.starts_with("Media Downloader/"));
    }

    #[test]
    fn migrates_only_untouched_default_patterns() {
        let old = AppSettings {
            filename_pattern: LEGACY_FILENAME_PATTERN.to_string(),
            playlist_filename_pattern: LEGACY_PLAYLIST_FILENAME_PATTERN.to_string(),
            ..AppSettings::default()
        };
        let migrated = old.migrated();
        assert_eq!(migrated.filename_pattern, DEFAULT_FILENAME_PATTERN);
        assert_eq!(
            migrated.playlist_filename_pattern,
            DEFAULT_PLAYLIST_FILENAME_PATTERN
        );

        let custom = AppSettings {
            filename_pattern: "{uploader}/Custom/{title}".to_string(),
            ..AppSettings::default()
        };
        let migrated = custom.migrated();
        assert_eq!(migrated.filename_pattern, "{uploader}/Custom/{title}");
    }

    #[test]
    fn settings_saved_before_tray_support_still_load() {
        // Older databases have no closeToTray key; they must keep working
        // instead of falling back to a blank settings object.
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("closeToTray");
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(!settings.close_to_tray);
    }

    #[test]
    fn settings_saved_before_browser_cookies_still_load() {
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("cookiesBrowser");
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(settings.cookies_browser.is_none());
        assert!(settings.cookies_file.is_none());
    }

    #[test]
    fn settings_saved_before_resume_support_still_load() {
        // 0.1.x databases have no resumeOnLaunch key. Resuming is the safe
        // default: an item that was running when the app closed picks up again.
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("resumeOnLaunch");
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(settings.resume_on_launch);
    }

    #[test]
    fn settings_saved_before_updates_still_load() {
        // 0.2.x databases have no autoCheckUpdates key. Checking once at
        // launch is the behaviour those users already expect from a desktop
        // app, and manual checks are always available.
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("autoCheckUpdates");
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(settings.auto_check_updates);
    }

    #[test]
    fn settings_saved_before_notifications_still_load() {
        // Notification toggles arrived after the 0.20 settings shape. Both
        // notifications default to on, which is what earlier versions did.
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        value.as_object_mut().unwrap().remove("notifyOnComplete");
        value.as_object_mut().unwrap().remove("notifyOnFailed");
        let settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(settings.notify_on_complete);
        assert!(settings.notify_on_failed);
    }

    #[test]
    fn download_event_uses_camel_case_fields() {
        let event = DownloadEvent::Completed {
            id: "a".into(),
            output_path: "b".into(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert!(json.contains("\"type\":\"completed\""));
        assert!(json.contains("\"outputPath\""));
        assert!(!json.contains("output_path"));
    }
}
