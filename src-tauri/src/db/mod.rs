use anyhow::{Context, Result};
use rusqlite::{params, Connection, Statement};
use std::path::Path;
use std::sync::Mutex;

mod playlist_sync;

use crate::models::{AppSettings, DownloadItem, DownloadStatus};

pub struct Database {
    conn: Mutex<Connection>,
}

const COLUMNS: &str = "id, url, title, thumbnail, uploader, duration, status, progress, speed, eta,
    total_size, downloaded_size, format_json, output_path, error, playlist_id,
    playlist_index, playlist_title, created_at, updated_at, raw_log, interrupted,
    queue_priority";

/// Counts used by the support report. Querying them directly avoids loading
/// every row's log just to count statuses.
#[derive(Debug, Default, Clone, Copy)]
pub struct DownloadStats {
    pub total: usize,
    pub queued: usize,
    pub downloading: usize,
    pub paused: usize,
    pub completed: usize,
    pub failed: usize,
    pub cancelled: usize,
    pub interrupted: usize,
}

/// The part of a failed row that belongs in a support report.
#[derive(Debug, Clone)]
pub struct FailureSummary {
    pub title: Option<String>,
    pub error: Option<String>,
    pub updated_at: String,
    pub raw_log: String,
}

const UPSERT_DOWNLOAD_SQL: &str = r#"INSERT INTO downloads (
    id, url, title, thumbnail, uploader, duration, status, progress, speed, eta,
    total_size, downloaded_size, format_json, output_path, error, playlist_id,
    playlist_index, playlist_title, created_at, updated_at, raw_log, interrupted,
    queue_priority
) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23)
ON CONFLICT(id) DO UPDATE SET
    url=excluded.url, title=excluded.title, thumbnail=excluded.thumbnail,
    uploader=excluded.uploader, duration=excluded.duration, status=excluded.status,
    progress=excluded.progress, speed=excluded.speed, eta=excluded.eta,
    total_size=excluded.total_size, downloaded_size=excluded.downloaded_size,
    format_json=excluded.format_json, output_path=excluded.output_path,
    error=excluded.error, playlist_id=excluded.playlist_id,
    playlist_index=excluded.playlist_index,
    playlist_title=excluded.playlist_title,
    updated_at=excluded.updated_at, raw_log=excluded.raw_log,
    interrupted=excluded.interrupted, queue_priority=excluded.queue_priority"#;

fn write_download(stmt: &mut Statement<'_>, item: &DownloadItem) -> Result<()> {
    let format_json = serde_json::to_string(&item.format)?;
    stmt.execute(params![
        item.id,
        item.url,
        item.title,
        item.thumbnail,
        item.uploader,
        item.duration,
        item.status.as_str(),
        item.progress,
        item.speed,
        item.eta,
        item.total_size,
        item.downloaded_size,
        format_json,
        item.output_path,
        item.error,
        item.playlist_id,
        item.playlist_index,
        item.playlist_title,
        item.created_at,
        item.updated_at,
        item.raw_log,
        item.interrupted,
        item.queue_priority
    ])?;
    Ok(())
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).ok();
        }
        let conn = Connection::open(path).context("failed to open database")?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS downloads (
                id TEXT PRIMARY KEY,
                url TEXT NOT NULL,
                title TEXT,
                thumbnail TEXT,
                uploader TEXT,
                duration REAL,
                status TEXT NOT NULL,
                progress REAL NOT NULL DEFAULT 0,
                speed REAL,
                eta INTEGER,
                total_size INTEGER,
                downloaded_size INTEGER,
                format_json TEXT NOT NULL,
                output_path TEXT,
                error TEXT,
                playlist_id TEXT,
                playlist_index INTEGER,
                playlist_title TEXT,
                interrupted INTEGER NOT NULL DEFAULT 0,
                queue_priority INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                raw_log TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
            CREATE INDEX IF NOT EXISTS idx_downloads_playlist ON downloads(playlist_id);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlists (
                id TEXT PRIMARY KEY,
                url TEXT NOT NULL,
                title TEXT,
                uploader TEXT,
                item_count INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlist_sync_profiles (
                playlist_id TEXT NOT NULL,
                media_kind TEXT NOT NULL,
                source_url TEXT NOT NULL,
                playlist_title TEXT NOT NULL,
                uploader TEXT,
                format_json TEXT NOT NULL,
                m3u8_path TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (playlist_id, media_kind)
            );

            CREATE TABLE IF NOT EXISTS playlist_sync_items (
                playlist_id TEXT NOT NULL,
                media_kind TEXT NOT NULL,
                item_id TEXT NOT NULL,
                url TEXT NOT NULL,
                download_id TEXT NOT NULL UNIQUE,
                PRIMARY KEY (playlist_id, media_kind, item_id)
            );
            CREATE INDEX IF NOT EXISTS idx_playlist_sync_items_download
                ON playlist_sync_items(download_id);

            CREATE TABLE IF NOT EXISTS playlist_sync_journal (
                plan_id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                old_path TEXT NOT NULL,
                staged_path TEXT NOT NULL,
                new_path TEXT NOT NULL,
                phase TEXT NOT NULL,
                PRIMARY KEY (plan_id, seq)
            );
            "#,
        )?;
        // Databases written before 0.2.0 have no interrupted flag. CREATE
        // TABLE IF NOT EXISTS leaves them untouched, so add the column here.
        ensure_column(
            &conn,
            "downloads",
            "interrupted",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            &conn,
            "downloads",
            "queue_priority",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        Ok(())
    }

    pub fn upsert_download(&self, item: &DownloadItem) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(UPSERT_DOWNLOAD_SQL)?;
        write_download(&mut stmt, item)
    }

    /// Insert or update a batch in one transaction. Queueing a large playlist
    /// used to commit once per entry, stalling the window for seconds; one
    /// commit keeps the whole batch to a single disk sync.
    pub fn upsert_downloads(&self, items: &[DownloadItem]) -> Result<()> {
        if items.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare(UPSERT_DOWNLOAD_SQL)?;
            for item in items {
                write_download(&mut stmt, item)?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get_downloads(&self) -> Result<Vec<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(&format!(
            "SELECT {} FROM downloads ORDER BY datetime(created_at) DESC",
            COLUMNS
        ))?;
        let rows = stmt.query_map([], row_to_item)?;
        Ok(rows.filter_map(|row| row.ok()).collect())
    }

    /// Status totals for the diagnostics report, without reading raw logs.
    pub fn download_stats(&self) -> Result<DownloadStats> {
        let conn = self.conn.lock().unwrap();
        let stats = conn.query_row(
            "SELECT COUNT(*),
                COALESCE(SUM(status = 'queued'), 0),
                COALESCE(SUM(status = 'downloading'), 0),
                COALESCE(SUM(status = 'paused'), 0),
                COALESCE(SUM(status = 'completed'), 0),
                COALESCE(SUM(status = 'failed'), 0),
                COALESCE(SUM(status = 'cancelled'), 0),
                COALESCE(SUM(interrupted = 1), 0)
             FROM downloads",
            [],
            |row| {
                Ok(DownloadStats {
                    total: row.get::<_, i64>(0)? as usize,
                    queued: row.get::<_, i64>(1)? as usize,
                    downloading: row.get::<_, i64>(2)? as usize,
                    paused: row.get::<_, i64>(3)? as usize,
                    completed: row.get::<_, i64>(4)? as usize,
                    failed: row.get::<_, i64>(5)? as usize,
                    cancelled: row.get::<_, i64>(6)? as usize,
                    interrupted: row.get::<_, i64>(7)? as usize,
                })
            },
        )?;
        Ok(stats)
    }

    /// Most recent failures, newest first, for the diagnostics report.
    pub fn recent_failures(&self, limit: usize) -> Result<Vec<FailureSummary>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT title, error, updated_at, raw_log FROM downloads
             WHERE status = 'failed'
             ORDER BY datetime(updated_at) DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok(FailureSummary {
                title: row.get(0)?,
                error: row.get(1)?,
                updated_at: row.get(2)?,
                raw_log: row.get(3)?,
            })
        })?;
        Ok(rows.filter_map(|row| row.ok()).collect())
    }

    pub fn delete_download(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM downloads WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn clear_finished(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM downloads WHERE status IN ('completed','failed','cancelled')",
            [],
        )?;
        Ok(())
    }

    /// Recover rows that were still running when the app stopped.
    ///
    /// "resume" requeues them so the scheduler starts them again; otherwise
    /// they are left paused for the user to resume. Either way the flag and
    /// the last saved progress stay, so the queue can say where they stopped.
    pub fn reset_interrupted(&self, resume: bool) -> Result<usize> {
        let conn = self.conn.lock().unwrap();
        let status = if resume { "queued" } else { "paused" };
        let changed = conn.execute(
            "UPDATE downloads SET status = ?1, interrupted = 1, speed = NULL, eta = NULL
             WHERE status = 'downloading'",
            params![status],
        )?;
        Ok(changed)
    }

    /// Persist progress while a file is running, without rewriting the log or
    /// the rest of the row. Called at most a few times a minute.
    pub fn update_progress(&self, item: &DownloadItem) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads SET progress = ?1, downloaded_size = ?2, total_size = ?3,
                speed = ?4, eta = ?5 WHERE id = ?6",
            params![
                item.progress,
                item.downloaded_size,
                item.total_size,
                item.speed,
                item.eta,
                item.id
            ],
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let value: Option<String> = conn
            .query_row("SELECT value FROM settings WHERE key = 'app'", [], |row| {
                row.get(0)
            })
            .ok();
        match value {
            Some(json) => Ok(serde_json::from_str::<AppSettings>(&json)
                .unwrap_or_default()
                .migrated()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let json = serde_json::to_string(settings)?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('app', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        Ok(())
    }
}

fn row_to_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadItem> {
    let status: String = row.get(6)?;
    let format_json: String = row.get(12)?;
    Ok(DownloadItem {
        id: row.get(0)?,
        url: row.get(1)?,
        title: row.get(2)?,
        thumbnail: row.get(3)?,
        uploader: row.get(4)?,
        duration: row.get(5)?,
        status: parse_status(&status),
        progress: row.get(7)?,
        speed: row.get(8)?,
        eta: row.get(9)?,
        total_size: row.get(10)?,
        downloaded_size: row.get(11)?,
        format: serde_json::from_str(&format_json).unwrap_or_default(),
        output_path: row.get(13)?,
        error: row.get(14)?,
        playlist_id: row.get(15)?,
        playlist_index: row.get(16)?,
        playlist_title: row.get(17)?,
        created_at: row.get(18)?,
        updated_at: row.get(19)?,
        raw_log: row.get(20)?,
        interrupted: row.get(21)?,
        queue_priority: row.get(22)?,
    })
}

/// Insert a column into a table created by an earlier version. SQLite has no
/// "ADD COLUMN IF NOT EXISTS", so check the table first.
fn ensure_column(conn: &Connection, table: &str, column: &str, definition: &str) -> Result<()> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let exists = names
        .filter_map(std::result::Result::ok)
        .any(|name| name == column);
    drop(stmt);
    if !exists {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"),
            [],
        )?;
    }
    Ok(())
}

fn parse_status(value: &str) -> DownloadStatus {
    match value {
        "downloading" => DownloadStatus::Downloading,
        "paused" => DownloadStatus::Paused,
        "completed" => DownloadStatus::Completed,
        "failed" => DownloadStatus::Failed,
        "cancelled" => DownloadStatus::Cancelled,
        _ => DownloadStatus::Queued,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::FormatSelection;
    use std::path::PathBuf;

    fn temp_db(name: &str) -> (Database, PathBuf) {
        let path = std::env::temp_dir().join(format!(
            "media-downloader-{name}-{}.db",
            uuid::Uuid::new_v4()
        ));
        let db = Database::open(&path).expect("open temp database");
        (db, path)
    }

    fn sample(id: &str, status: DownloadStatus) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            url: "https://www.youtube.com/watch?v=test".to_string(),
            title: Some("Test".to_string()),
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
            queue_priority: 0,
            playlist_id: None,
            playlist_index: None,
            playlist_title: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            raw_log: String::new(),
        }
    }

    #[test]
    fn adds_the_interrupted_column_to_older_databases() {
        let (db, path) = temp_db("migrate");
        db.conn
            .lock()
            .unwrap()
            .execute("ALTER TABLE downloads DROP COLUMN interrupted", [])
            .unwrap();
        drop(db);

        let db = Database::open(&path).expect("reopen older database");
        let mut item = sample("migrated", DownloadStatus::Queued);
        db.upsert_download(&item).unwrap();
        assert!(!db.get_downloads().unwrap()[0].interrupted);

        item.interrupted = true;
        db.upsert_download(&item).unwrap();
        assert!(db.get_downloads().unwrap()[0].interrupted);

        std::fs::remove_file(path).ok();
    }

    #[test]
    fn running_rows_requeue_with_their_last_position() {
        let (db, path) = temp_db("requeue");
        let mut running = sample("run", DownloadStatus::Downloading);
        running.progress = 63.5;
        running.speed = Some(2048.0);
        running.eta = Some(30);
        db.upsert_download(&running).unwrap();

        assert_eq!(db.reset_interrupted(true).unwrap(), 1);
        let stored = db.get_downloads().unwrap().remove(0);
        assert_eq!(stored.status, DownloadStatus::Queued);
        assert!(stored.interrupted);
        assert_eq!(stored.progress, 63.5);
        assert!(stored.speed.is_none());
        assert!(stored.eta.is_none());

        std::fs::remove_file(path).ok();
    }

    #[test]
    fn disabled_resume_leaves_interrupted_rows_paused() {
        let (db, path) = temp_db("pause");
        db.upsert_download(&sample("run", DownloadStatus::Downloading))
            .unwrap();

        assert_eq!(db.reset_interrupted(false).unwrap(), 1);
        let stored = db.get_downloads().unwrap().remove(0);
        assert_eq!(stored.status, DownloadStatus::Paused);
        assert!(stored.interrupted);

        std::fs::remove_file(path).ok();
    }

    #[test]
    fn progress_writes_leave_the_log_alone() {
        let (db, path) = temp_db("progress");
        let mut item = sample("live", DownloadStatus::Downloading);
        item.raw_log = "line one".to_string();
        db.upsert_download(&item).unwrap();

        item.progress = 40.0;
        item.downloaded_size = Some(400);
        item.raw_log = "line two".to_string();
        db.update_progress(&item).unwrap();

        let stored = db.get_downloads().unwrap().remove(0);
        assert_eq!(stored.progress, 40.0);
        assert_eq!(stored.downloaded_size, Some(400));
        // The throttled write only touches numbers; the log keeps the value
        // from the last full save.
        assert_eq!(stored.raw_log, "line one");

        std::fs::remove_file(path).ok();
    }
    #[test]
    fn diagnostics_queries_only_what_the_report_needs() {
        let (db, path) = temp_db("diagnostics");
        db.upsert_download(&sample("ok", DownloadStatus::Completed))
            .unwrap();
        let mut failed = sample("bad", DownloadStatus::Failed);
        failed.title = Some("Broken".to_string());
        failed.error = Some("403".to_string());
        failed.raw_log = "log line".to_string();
        failed.updated_at = "2026-02-01T00:00:00Z".to_string();
        db.upsert_download(&failed).unwrap();
        let mut interrupted = sample("cut", DownloadStatus::Paused);
        interrupted.interrupted = true;
        db.upsert_download(&interrupted).unwrap();

        let stats = db.download_stats().unwrap();
        assert_eq!(stats.total, 3);
        assert_eq!(stats.completed, 1);
        assert_eq!(stats.failed, 1);
        assert_eq!(stats.paused, 1);
        assert_eq!(stats.interrupted, 1);

        let failures = db.recent_failures(5).unwrap();
        assert_eq!(failures.len(), 1);
        assert_eq!(failures[0].title.as_deref(), Some("Broken"));
        assert_eq!(failures[0].error.as_deref(), Some("403"));
        assert_eq!(failures[0].raw_log, "log line");

        std::fs::remove_file(path).ok();
    }

    #[test]
    fn batch_upsert_commits_every_entry() {
        let (db, path) = temp_db("batch");
        let items: Vec<DownloadItem> = (0..500)
            .map(|index| sample(&format!("item-{index}"), DownloadStatus::Queued))
            .collect();
        db.upsert_downloads(&items).unwrap();
        assert_eq!(db.get_downloads().unwrap().len(), 500);

        // Re-upserting a changed row updates it in place rather than failing.
        let mut changed = items[0].clone();
        changed.status = DownloadStatus::Completed;
        db.upsert_downloads(std::slice::from_ref(&changed)).unwrap();
        let stored = db
            .get_downloads()
            .unwrap()
            .into_iter()
            .find(|item| item.id == changed.id)
            .expect("updated row is stored");
        assert_eq!(stored.status, DownloadStatus::Completed);
        assert_eq!(db.get_downloads().unwrap().len(), 500);

        std::fs::remove_file(path).ok();
    }
    #[test]
    fn adds_queue_priority_to_older_databases_and_round_trips_it() {
        let (db, path) = temp_db("priority-migrate");
        db.conn
            .lock()
            .unwrap()
            .execute("ALTER TABLE downloads DROP COLUMN queue_priority", [])
            .unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO downloads (id, url, status, progress, format_json, created_at, updated_at, raw_log)
                 VALUES ('old', 'https://example.com/old', 'queued', 0, ?1,
                         '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '')",
                params![serde_json::to_string(&FormatSelection::default()).unwrap()],
            )
            .unwrap();
        drop(db);

        let db = Database::open(&path).expect("reopen older database");
        let rows = db.get_downloads().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "old");
        assert_eq!(rows[0].queue_priority, 0);

        let mut prioritized = sample("next", DownloadStatus::Queued);
        prioritized.queue_priority = 4;
        db.upsert_download(&prioritized).unwrap();
        let stored = db
            .get_downloads()
            .unwrap()
            .into_iter()
            .find(|item| item.id == "next")
            .unwrap();
        assert_eq!(stored.queue_priority, 4);

        std::fs::remove_file(path).ok();
    }
}
