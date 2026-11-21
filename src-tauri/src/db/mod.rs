use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use std::path::Path;
use std::sync::Mutex;

use crate::models::{AppSettings, DownloadItem, DownloadStatus};

pub struct Database {
    conn: Mutex<Connection>,
}

const COLUMNS: &str = "id, url, title, thumbnail, uploader, duration, status, progress, speed, eta,
    total_size, downloaded_size, format_json, output_path, error, playlist_id,
    playlist_index, playlist_title, created_at, updated_at, raw_log";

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
            "#,
        )?;
        Ok(())
    }

    pub fn upsert_download(&self, item: &DownloadItem) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let format_json = serde_json::to_string(&item.format)?;
        conn.execute(
            r#"INSERT INTO downloads (
                id, url, title, thumbnail, uploader, duration, status, progress, speed, eta,
                total_size, downloaded_size, format_json, output_path, error, playlist_id,
                playlist_index, playlist_title, created_at, updated_at, raw_log
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)
            ON CONFLICT(id) DO UPDATE SET
                url=excluded.url, title=excluded.title, thumbnail=excluded.thumbnail,
                uploader=excluded.uploader, duration=excluded.duration, status=excluded.status,
                progress=excluded.progress, speed=excluded.speed, eta=excluded.eta,
                total_size=excluded.total_size, downloaded_size=excluded.downloaded_size,
                format_json=excluded.format_json, output_path=excluded.output_path,
                error=excluded.error, playlist_id=excluded.playlist_id,
                playlist_index=excluded.playlist_index,
                playlist_title=excluded.playlist_title,
                updated_at=excluded.updated_at, raw_log=excluded.raw_log"#,
            params![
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
                item.raw_log
            ],
        )?;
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

    pub fn get_download(&self, id: &str) -> Result<Option<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(&format!(
            "SELECT {} FROM downloads WHERE id = ?1",
            COLUMNS
        ))?;
        let mut rows = stmt.query_map(params![id], row_to_item)?;
        Ok(rows.next().transpose()?)
    }

    pub fn search_downloads(&self, query: &str) -> Result<Vec<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let pattern = format!("%{}%", query);
        let mut stmt = conn.prepare(&format!(
            "SELECT {} FROM downloads WHERE title LIKE ?1 OR uploader LIKE ?1
             ORDER BY datetime(created_at) DESC",
            COLUMNS
        ))?;
        let rows = stmt.query_map(params![pattern], row_to_item)?;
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

    pub fn reset_interrupted(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads SET status = 'queued' WHERE status = 'downloading'",
            [],
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'app'",
                [],
                |row| row.get(0),
            )
            .ok();
        match value {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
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
    })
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
