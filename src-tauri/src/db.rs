//! SQLite 访问层。
//!
//! 表结构与迁移历史必须与 Wails 版（Go 的 db.go）完全一致：同一份 `primemark.db`
//! 会被两个版本先后打开，任何结构差异都会让用户数据读不出来。

use chrono::{DateTime, Local};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub name: String,
    pub path: String,
    pub size: i64,
    pub mod_time: String,
    #[serde(default)]
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<Document>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleItem {
    pub id: i64,
    pub original_path: String,
    pub stored_path: String,
    pub name: String,
    pub deleted_at: String,
}

pub struct Db {
    conn: Connection,
}

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.busy_timeout(std::time::Duration::from_millis(5000))?;
        let db = Self { conn };
        db.migrate()?;
        Ok(db)
    }

    /// 迁移版本与 Go 侧一一对应：1 建基础表，2 加回收站，3/4 删历史遗留表。
    fn migrate(&self) -> rusqlite::Result<()> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version    INTEGER PRIMARY KEY,
                applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );",
        )?;

        let current: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        let migrations: [(i64, &str); 4] = [
            (
                1,
                "CREATE TABLE IF NOT EXISTS app_state (
                    key   TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS settings (
                    key   TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS recent_files (
                    id        INTEGER PRIMARY KEY AUTOINCREMENT,
                    path      TEXT NOT NULL UNIQUE,
                    name      TEXT NOT NULL,
                    opened_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS idx_recent_opened ON recent_files(opened_at DESC);",
            ),
            (
                2,
                "CREATE TABLE IF NOT EXISTS recycle_bin (
                    id            INTEGER PRIMARY KEY AUTOINCREMENT,
                    original_path TEXT NOT NULL,
                    stored_path   TEXT NOT NULL UNIQUE,
                    name          TEXT NOT NULL,
                    deleted_at    DATETIME DEFAULT CURRENT_TIMESTAMP
                );",
            ),
            (
                3,
                "DROP TABLE IF EXISTS file_versions;
                 DROP TABLE IF EXISTS document_versions;",
            ),
            (
                4,
                "DROP TABLE IF EXISTS file_revisions;
                 DROP TABLE IF EXISTS documents;",
            ),
        ];

        for (version, sql) in migrations {
            if version <= current {
                continue;
            }
            self.conn.execute_batch("BEGIN")?;
            let result = self
                .conn
                .execute_batch(sql)
                .and_then(|_| {
                    self.conn.execute(
                        "INSERT INTO schema_migrations(version) VALUES(?1)",
                        params![version],
                    )
                })
                .and_then(|_| self.conn.execute_batch("COMMIT"));
            if let Err(error) = result {
                let _ = self.conn.execute_batch("ROLLBACK");
                return Err(error);
            }
        }
        Ok(())
    }

    // ---- app_state ----

    pub fn state_get(&self, key: &str) -> String {
        self.conn
            .query_row("SELECT value FROM app_state WHERE key = ?1", params![key], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .ok()
            .flatten()
            .unwrap_or_default()
    }

    pub fn state_set(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO app_state(key,value) VALUES(?1,?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    /// 按前缀列举键值，供文档历史快照这类「一类数据一堆键」的场景使用。
    pub fn state_list_prefix(&self, prefix: &str) -> rusqlite::Result<Vec<(String, String)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value FROM app_state WHERE key LIKE ?1 ORDER BY key")?;
        let pattern = format!(
            "{}%",
            prefix.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
        );
        let rows = stmt.query_map(params![pattern], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        rows.collect()
    }

    pub fn state_delete(&self, key: &str) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM app_state WHERE key = ?1", params![key])?;
        Ok(())
    }

    // ---- settings ----

    pub fn settings_all(&self) -> rusqlite::Result<Vec<(String, String)>> {
        let mut stmt = self.conn.prepare("SELECT key, value FROM settings")?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    }

    pub fn setting_set(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    // ---- recent files ----

    pub fn recent_add(&self, path: &str, name: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO recent_files(path,name,opened_at) VALUES(?1,?2,datetime('now'))
             ON CONFLICT(path) DO UPDATE SET name=excluded.name, opened_at=datetime('now')",
            params![path, name],
        )?;
        Ok(())
    }

    pub fn recent_remove(&self, path: &str) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM recent_files WHERE path = ?1", params![path])?;
        Ok(())
    }

    pub fn recent_touch(&self, path: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE recent_files SET opened_at=datetime('now') WHERE path = ?1",
            params![path],
        )?;
        Ok(())
    }

    pub fn is_recent(&self, path: &str) -> bool {
        self.conn
            .query_row(
                "SELECT COUNT(*) FROM recent_files WHERE path = ?1",
                params![path],
                |row| row.get::<_, i64>(0),
            )
            .map(|count| count > 0)
            .unwrap_or(false)
    }

    pub fn recent_rename(&self, old: &str, new: &str, name: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE recent_files SET path = ?1, name = ?2 WHERE path = ?3",
            params![new, name, old],
        )?;
        Ok(())
    }

    pub fn recent_list(&self, limit: i64) -> rusqlite::Result<Vec<Document>> {
        let limit = if limit <= 0 { 20 } else { limit };
        let mut stmt = self
            .conn
            .prepare("SELECT path, name FROM recent_files ORDER BY opened_at DESC LIMIT ?1")?;
        let rows = stmt.query_map(params![limit], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;

        let mut docs = Vec::new();
        for row in rows {
            let (path, name) = row?;
            let (size, mod_time) = stat_summary(Path::new(&path));
            docs.push(Document {
                name,
                path,
                size,
                mod_time,
                is_dir: false,
                children: None,
            });
        }
        Ok(docs)
    }

    // ---- recycle bin ----

    pub fn recycle_add_and_remove_recent(
        &self,
        original: &str,
        stored: &str,
        name: &str,
    ) -> rusqlite::Result<i64> {
        self.conn.execute_batch("BEGIN")?;
        let result = (|| -> rusqlite::Result<i64> {
            self.conn.execute(
                "INSERT INTO recycle_bin(original_path, stored_path, name) VALUES(?1,?2,?3)",
                params![original, stored, name],
            )?;
            self.conn
                .execute("DELETE FROM recent_files WHERE path = ?1", params![original])?;
            let id = self.conn.last_insert_rowid();
            self.conn.execute_batch("COMMIT")?;
            Ok(id)
        })();
        if result.is_err() {
            let _ = self.conn.execute_batch("ROLLBACK");
        }
        result
    }
}

impl Db {
    pub fn recycle_list(&self, limit: i64) -> rusqlite::Result<Vec<RecycleItem>> {
        let limit = if limit <= 0 { 100 } else { limit };
        let mut stmt = self.conn.prepare(
            "SELECT id, original_path, stored_path, name, deleted_at
             FROM recycle_bin ORDER BY deleted_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit], |row| {
            Ok(RecycleItem {
                id: row.get(0)?,
                original_path: row.get(1)?,
                stored_path: row.get(2)?,
                name: row.get(3)?,
                deleted_at: row.get(4)?,
            })
        })?;
        rows.collect()
    }

    pub fn recycle_get(&self, id: i64) -> rusqlite::Result<Option<RecycleItem>> {
        self.conn
            .query_row(
                "SELECT id, original_path, stored_path, name, deleted_at
                 FROM recycle_bin WHERE id = ?1",
                params![id],
                |row| {
                    Ok(RecycleItem {
                        id: row.get(0)?,
                        original_path: row.get(1)?,
                        stored_path: row.get(2)?,
                        name: row.get(3)?,
                        deleted_at: row.get(4)?,
                    })
                },
            )
            .optional()
    }

    pub fn recycle_remove(&self, id: i64) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM recycle_bin WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// 恢复：把记录重新写回最近列表，并删除回收站行（同一事务）。
    pub fn recycle_restore(&self, id: i64, original: &str, name: &str) -> rusqlite::Result<()> {
        self.conn.execute_batch("BEGIN")?;
        let result = (|| -> rusqlite::Result<()> {
            self.conn.execute(
                "INSERT INTO recent_files(path,name,opened_at) VALUES(?1,?2,datetime('now'))
                 ON CONFLICT(path) DO UPDATE SET name=excluded.name, opened_at=datetime('now')",
                params![original, name],
            )?;
            let affected = self
                .conn
                .execute("DELETE FROM recycle_bin WHERE id = ?1", params![id])?;
            if affected != 1 {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
            self.conn.execute_batch("COMMIT")?;
            Ok(())
        })();
        if result.is_err() {
            let _ = self.conn.execute_batch("ROLLBACK");
        }
        result
    }
}

fn stat_summary(path: &Path) -> (i64, String) {
    match std::fs::metadata(path) {
        Ok(meta) => {
            let modified = meta
                .modified()
                .ok()
                .map(|time| {
                    let datetime: DateTime<Local> = time.into();
                    datetime.format("%Y-%m-%d %H:%M").to_string()
                })
                .unwrap_or_default();
            (meta.len() as i64, modified)
        }
        Err(_) => (0, String::new()),
    }
}

/// 把路径规范化成绝对、去符号链接的路径；与 Go 侧 canonicalPath 行为一致。
pub fn canonical_path(raw: &str) -> std::io::Result<PathBuf> {
    let path = PathBuf::from(raw);
    let absolute = if path.is_absolute() {
        path
    } else {
        std::env::current_dir()?.join(path)
    };
    absolute.canonicalize()
}