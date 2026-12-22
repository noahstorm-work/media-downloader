use anyhow::Result;
use rusqlite::{params, OptionalExtension};

use super::{write_download, Database, COLUMNS, UPSERT_DOWNLOAD_SQL};
use crate::models::{
    DownloadItem, FormatSelection, MediaKind, PlaylistSyncJournalEntry, PlaylistSyncLink,
    PlaylistSyncProfile,
};

fn parse_kind(value: &str) -> MediaKind {
    match value {
        "audio" => MediaKind::Audio,
        _ => MediaKind::Video,
    }
}

impl Database {
    pub fn get_sync_profiles(&self, playlist_id: &str) -> Result<Vec<PlaylistSyncProfile>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT playlist_id, media_kind, source_url, playlist_title, uploader,
                    format_json, m3u8_path, created_at, updated_at
             FROM playlist_sync_profiles WHERE playlist_id = ?1
             ORDER BY media_kind",
        )?;
        let rows = stmt.query_map(params![playlist_id], |row| {
            let kind: String = row.get(1)?;
            let format_json: String = row.get(5)?;
            Ok(PlaylistSyncProfile {
                playlist_id: row.get(0)?,
                media_kind: parse_kind(&kind),
                source_url: row.get(2)?,
                playlist_title: row.get(3)?,
                uploader: row.get(4)?,
                format: serde_json::from_str::<FormatSelection>(&format_json).unwrap_or_default(),
                m3u8_path: row.get(6)?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })?;
        Ok(rows.filter_map(std::result::Result::ok).collect())
    }

    pub fn get_sync_links(&self, playlist_id: &str) -> Result<Vec<PlaylistSyncLink>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT playlist_id, media_kind, item_id, url, download_id
             FROM playlist_sync_items WHERE playlist_id = ?1
             ORDER BY media_kind, item_id",
        )?;
        let rows = stmt.query_map(params![playlist_id], |row| {
            let kind: String = row.get(1)?;
            Ok(PlaylistSyncLink {
                playlist_id: row.get(0)?,
                media_kind: parse_kind(&kind),
                item_id: row.get(2)?,
                url: row.get(3)?,
                download_id: row.get(4)?,
            })
        })?;
        Ok(rows.filter_map(std::result::Result::ok).collect())
    }

    /// Commit the database half of a queue or sync operation atomically.
    ///
    /// Profiles are upserted, links for each listed profile are replaced as a
    /// set, rows are deleted, and updated/new downloads are written, all in one
    /// transaction. A failure leaves the previous database state untouched.
    pub fn commit_playlist_sync(
        &self,
        profiles: &[PlaylistSyncProfile],
        replaced_links: &[(String, MediaKind, Vec<PlaylistSyncLink>)],
        delete_download_ids: &[String],
        updated_downloads: &[DownloadItem],
        new_downloads: &[DownloadItem],
        complete_journal_plan: Option<&str>,
    ) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        {
            let mut profile_stmt = tx.prepare(
                "INSERT INTO playlist_sync_profiles
                    (playlist_id, media_kind, source_url, playlist_title, uploader,
                     format_json, m3u8_path, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(playlist_id, media_kind) DO UPDATE SET
                    source_url = excluded.source_url,
                    playlist_title = excluded.playlist_title,
                    uploader = excluded.uploader,
                    format_json = excluded.format_json,
                    m3u8_path = excluded.m3u8_path,
                    updated_at = excluded.updated_at",
            )?;
            for profile in profiles {
                profile_stmt.execute(params![
                    profile.playlist_id,
                    profile.media_kind.as_str(),
                    profile.source_url,
                    profile.playlist_title,
                    profile.uploader,
                    serde_json::to_string(&profile.format)?,
                    profile.m3u8_path,
                    profile.created_at,
                    profile.updated_at,
                ])?;
            }

            for (playlist_id, kind, links) in replaced_links {
                tx.execute(
                    "DELETE FROM playlist_sync_items
                     WHERE playlist_id = ?1 AND media_kind = ?2",
                    params![playlist_id, kind.as_str()],
                )?;
                let mut link_stmt = tx.prepare(
                    "INSERT INTO playlist_sync_items
                        (playlist_id, media_kind, item_id, url, download_id)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )?;
                for link in links {
                    link_stmt.execute(params![
                        link.playlist_id,
                        link.media_kind.as_str(),
                        link.item_id,
                        link.url,
                        link.download_id,
                    ])?;
                }
            }

            for id in delete_download_ids {
                tx.execute("DELETE FROM downloads WHERE id = ?1", params![id])?;
            }

            // Clearing the rename journal in the same transaction as the row
            // updates is what makes crash recovery unambiguous: journal
            // present means roll back, journal gone means the commit landed.
            if let Some(plan_id) = complete_journal_plan {
                tx.execute(
                    "DELETE FROM playlist_sync_journal WHERE plan_id = ?1",
                    params![plan_id],
                )?;
            }

            {
                let mut stmt = tx.prepare(UPSERT_DOWNLOAD_SQL)?;
                for item in updated_downloads {
                    write_download(&mut stmt, item)?;
                }
                for item in new_downloads {
                    write_download(&mut stmt, item)?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Persist a newly queued playlist: the profile is upserted without
    /// discarding an existing managed m3u8, links are added only when their
    /// source item is not already linked, and queued rows are inserted.
    pub fn commit_queue_playlist(
        &self,
        profile: &PlaylistSyncProfile,
        links: &[PlaylistSyncLink],
        new_downloads: &[DownloadItem],
    ) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        {
            tx.execute(
                "INSERT INTO playlist_sync_profiles
                    (playlist_id, media_kind, source_url, playlist_title, uploader,
                     format_json, m3u8_path, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(playlist_id, media_kind) DO UPDATE SET
                    source_url = CASE WHEN excluded.source_url <> '' THEN excluded.source_url
                                      ELSE playlist_sync_profiles.source_url END,
                    playlist_title = excluded.playlist_title,
                    uploader = COALESCE(excluded.uploader, playlist_sync_profiles.uploader),
                    format_json = excluded.format_json,
                    updated_at = excluded.updated_at",
                params![
                    profile.playlist_id,
                    profile.media_kind.as_str(),
                    profile.source_url,
                    profile.playlist_title,
                    profile.uploader,
                    serde_json::to_string(&profile.format)?,
                    profile.m3u8_path,
                    profile.created_at,
                    profile.updated_at,
                ],
            )?;
            {
                let mut link_stmt = tx.prepare(
                    "INSERT OR IGNORE INTO playlist_sync_items
                        (playlist_id, media_kind, item_id, url, download_id)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )?;
                for link in links {
                    link_stmt.execute(params![
                        link.playlist_id,
                        link.media_kind.as_str(),
                        link.item_id,
                        link.url,
                        link.download_id,
                    ])?;
                }
            }
            let mut stmt = tx.prepare(UPSERT_DOWNLOAD_SQL)?;
            for item in new_downloads {
                write_download(&mut stmt, item)?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn set_sync_profile_m3u8(
        &self,
        playlist_id: &str,
        kind: MediaKind,
        path: Option<&str>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE playlist_sync_profiles SET m3u8_path = ?3
             WHERE playlist_id = ?1 AND media_kind = ?2",
            params![playlist_id, kind.as_str(), path],
        )?;
        Ok(())
    }

    pub fn insert_sync_journal(&self, entries: &[PlaylistSyncJournalEntry]) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO playlist_sync_journal
                    (plan_id, seq, old_path, staged_path, new_path, phase)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            for entry in entries {
                stmt.execute(params![
                    entry.plan_id,
                    entry.seq,
                    entry.old_path,
                    entry.staged_path,
                    entry.new_path,
                    entry.phase,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn set_sync_journal_phase(&self, plan_id: &str, seq: i64, phase: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE playlist_sync_journal SET phase = ?3
             WHERE plan_id = ?1 AND seq = ?2",
            params![plan_id, seq, phase],
        )?;
        Ok(())
    }

    /// Record the phase reached by a whole pass in one update. A crash before
    /// this lands is still recoverable because `locate_journal_file` also
    /// checks which side of the rename the staged file is on.
    pub fn set_sync_journal_plan_phase(&self, plan_id: &str, phase: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE playlist_sync_journal SET phase = ?2 WHERE plan_id = ?1",
            params![plan_id, phase],
        )?;
        Ok(())
    }

    pub fn list_sync_journal(&self) -> Result<Vec<PlaylistSyncJournalEntry>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT plan_id, seq, old_path, staged_path, new_path, phase
             FROM playlist_sync_journal ORDER BY plan_id, seq",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PlaylistSyncJournalEntry {
                plan_id: row.get(0)?,
                seq: row.get(1)?,
                old_path: row.get(2)?,
                staged_path: row.get(3)?,
                new_path: row.get(4)?,
                phase: row.get(5)?,
            })
        })?;
        Ok(rows.filter_map(std::result::Result::ok).collect())
    }

    pub fn delete_sync_journal(&self, plan_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM playlist_sync_journal WHERE plan_id = ?1",
            params![plan_id],
        )?;
        Ok(())
    }

    /// Only used by tests and the self-check path.
    #[allow(dead_code)]
    pub fn get_download(&self, id: &str) -> Result<Option<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(&format!("SELECT {} FROM downloads WHERE id = ?1", COLUMNS))?;
        let item = stmt.query_row(params![id], super::row_to_item).optional()?;
        Ok(item)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::DownloadStatus;
    use std::path::PathBuf;

    fn temp_db(name: &str) -> (Database, PathBuf) {
        let path =
            std::env::temp_dir().join(format!("md-sync-db-{name}-{}.db", uuid::Uuid::new_v4()));
        let db = Database::open(&path).expect("open temp database");
        (db, path)
    }

    fn sample(id: &str) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            url: "https://www.youtube.com/watch?v=item".to_string(),
            title: Some("Video".to_string()),
            thumbnail: None,
            uploader: Some("Channel".to_string()),
            duration: None,
            status: DownloadStatus::Completed,
            progress: 1.0,
            speed: None,
            eta: None,
            total_size: None,
            downloaded_size: None,
            format: FormatSelection::default(),
            output_path: Some(format!("C:/Downloads/{id}.mp4")),
            error: None,
            interrupted: false,
            queue_priority: 0,
            playlist_id: Some("pl-test".to_string()),
            playlist_index: Some(1),
            playlist_title: Some("Playlist".to_string()),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            raw_log: String::new(),
        }
    }

    fn profile(source: &str, title: &str, m3u8: Option<&str>) -> PlaylistSyncProfile {
        PlaylistSyncProfile {
            playlist_id: "pl-test".to_string(),
            media_kind: MediaKind::Video,
            source_url: source.to_string(),
            playlist_title: title.to_string(),
            uploader: Some("Channel".to_string()),
            format: FormatSelection::default(),
            m3u8_path: m3u8.map(str::to_string),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    fn link(item_id: &str, download_id: &str) -> PlaylistSyncLink {
        PlaylistSyncLink {
            playlist_id: "pl-test".to_string(),
            media_kind: MediaKind::Video,
            item_id: item_id.to_string(),
            url: "https://www.youtube.com/watch?v=item".to_string(),
            download_id: download_id.to_string(),
        }
    }

    #[test]
    fn queue_upsert_keeps_the_managed_list_and_known_source() {
        let (db, path) = temp_db("queue-upsert");
        db.commit_queue_playlist(
            &profile("https://example.com/list", "Old Title", Some("old.m3u8")),
            &[link("item", "row-1")],
            &[sample("row-1")],
        )
        .unwrap();

        db.commit_queue_playlist(
            &profile("", "New Title", None),
            &[link("item-2", "row-2")],
            &[sample("row-2")],
        )
        .unwrap();

        let stored = db.get_sync_profiles("pl-test").unwrap();
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].source_url, "https://example.com/list");
        assert_eq!(stored[0].playlist_title, "New Title");
        assert_eq!(stored[0].m3u8_path.as_deref(), Some("old.m3u8"));
        assert_eq!(db.get_sync_links("pl-test").unwrap().len(), 2);
        assert!(db.get_download("row-1").unwrap().is_some());
        assert!(db.get_download("row-2").unwrap().is_some());

        std::fs::remove_file(path).ok();
    }

    #[test]
    fn failed_sync_commit_rolls_back_rows_links_and_journal() {
        let (db, path) = temp_db("commit-rollback");
        db.upsert_download(&sample("row-1")).unwrap();
        db.commit_playlist_sync(
            &[profile("https://example.com/list", "Old Title", None)],
            &[(
                "pl-test".to_string(),
                MediaKind::Video,
                vec![link("old-item", "row-1")],
            )],
            &[],
            &[],
            &[],
            None,
        )
        .unwrap();
        let journal = PlaylistSyncJournalEntry {
            plan_id: "plan-1".to_string(),
            seq: 0,
            old_path: "C:/Downloads/old.mp4".to_string(),
            staged_path: "C:/Downloads/old.tmp".to_string(),
            new_path: "C:/Downloads/new.mp4".to_string(),
            phase: "pending".to_string(),
        };
        db.insert_sync_journal(&[journal]).unwrap();

        // A duplicate source item violates the link primary key after the
        // transaction has already deleted links, rows and the journal.
        let result = db.commit_playlist_sync(
            &[profile("https://example.com/list", "New Title", None)],
            &[(
                "pl-test".to_string(),
                MediaKind::Video,
                vec![link("dup", "row-1"), link("dup", "row-2")],
            )],
            &["row-1".to_string()],
            &[],
            &[],
            Some("plan-1"),
        );
        assert!(result.is_err());

        let stored = db.get_sync_profiles("pl-test").unwrap();
        assert_eq!(stored[0].playlist_title, "Old Title");
        let links = db.get_sync_links("pl-test").unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].download_id, "row-1");
        assert!(db.get_download("row-1").unwrap().is_some());
        assert_eq!(db.list_sync_journal().unwrap().len(), 1);

        std::fs::remove_file(path).ok();
    }
}
