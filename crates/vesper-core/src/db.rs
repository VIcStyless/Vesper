//! SQLite persistence with versioned migrations, corruption detection and backups.
use crate::error::{Error, Result};
use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension, params};
use std::path::{Path, PathBuf};

const MIGRATIONS: &[&str] = &[
    // v1
    r#"
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        instance_id TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        exit_code INTEGER,
        crashed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX sessions_instance ON sessions(instance_id);
    CREATE TABLE crashes (
        id TEXT PRIMARY KEY,
        instance_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        exit_code INTEGER,
        summary TEXT NOT NULL,
        confidence TEXT NOT NULL,
        report_json TEXT NOT NULL
    );
    CREATE INDEX crashes_instance ON crashes(instance_id, created_at);
    CREATE TABLE notifications (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        level TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        read INTEGER NOT NULL DEFAULT 0,
        link TEXT
    );
    CREATE TABLE download_history (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source TEXT NOT NULL,
        state TEXT NOT NULL,
        files_total INTEGER NOT NULL,
        bytes_total INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        error TEXT
    );
    CREATE TABLE accounts (
        uuid TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        skin_url TEXT,
        cape_url TEXT,
        owns_game INTEGER NOT NULL,
        added_at INTEGER NOT NULL,
        last_used INTEGER,
        active INTEGER NOT NULL DEFAULT 0,
        access_expires_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        collection TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        favorite INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_joined INTEGER,
        last_status TEXT,
        icon TEXT
    );
    CREATE TABLE server_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        online INTEGER NOT NULL,
        players INTEGER,
        latency_ms INTEGER
    );
    CREATE INDEX server_history_idx ON server_history(server_id, checked_at);
    CREATE TABLE automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        definition TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_run_at INTEGER
    );
    CREATE TABLE automation_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        automation_id TEXT NOT NULL,
        ran_at INTEGER NOT NULL,
        trigger TEXT NOT NULL,
        ok INTEGER NOT NULL,
        message TEXT NOT NULL
    );
    CREATE TABLE mod_meta_cache (sha1 TEXT PRIMARY KEY, json TEXT NOT NULL);
    "#,
    // v2: offline profiles next to Microsoft accounts.
    r#"
    ALTER TABLE accounts ADD COLUMN kind TEXT NOT NULL DEFAULT 'msa';
    "#,
];

pub struct Db {
    conn: Mutex<Connection>,
    pub path: PathBuf,
    /// Set when the database was found corrupt at startup and recreated.
    pub recovered_from: Option<PathBuf>,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let mut recovered_from = None;
        let conn = match Self::open_checked(path) {
            Ok(c) => c,
            Err(e) => {
                tracing::error!("database unusable ({e}); moving aside and recreating");
                let aside = path.with_extension(format!("corrupt-{}", chrono::Utc::now().timestamp()));
                std::fs::rename(path, &aside)?;
                for ext in ["db-wal", "db-shm"] {
                    let _ = std::fs::remove_file(path.with_extension(ext));
                }
                recovered_from = Some(aside);
                Self::open_checked(path)?
            }
        };
        let db = Self { conn: Mutex::new(conn), path: path.to_path_buf(), recovered_from };
        db.migrate()?;
        Ok(db)
    }

    pub fn open_in_memory() -> Result<Self> {
        let db = Self { conn: Mutex::new(Connection::open_in_memory()?), path: PathBuf::new(), recovered_from: None };
        db.migrate()?;
        Ok(db)
    }

    fn open_checked(path: &Path) -> Result<Connection> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let check: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
        if check != "ok" {
            return Err(Error::other(format!("integrity check: {check}")));
        }
        Ok(conn)
    }

    fn migrate(&self) -> Result<()> {
        let mut conn = self.conn.lock();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", (i + 1) as i64)?;
            tx.commit()?;
            tracing::info!("database migrated to v{}", i + 1);
        }
        Ok(())
    }

    pub fn schema_version(&self) -> Result<i64> {
        Ok(self.conn.lock().query_row("PRAGMA user_version", [], |r| r.get(0))?)
    }

    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T> {
        let conn = self.conn.lock();
        Ok(f(&conn)?)
    }

    pub fn with_tx<T>(&self, f: impl FnOnce(&rusqlite::Transaction) -> rusqlite::Result<T>) -> Result<T> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    /// Consistent online backup of the whole database.
    pub fn backup_to(&self, dest: &Path) -> Result<()> {
        if dest.exists() {
            std::fs::remove_file(dest)?;
        }
        let conn = self.conn.lock();
        conn.execute("VACUUM INTO ?1", params![dest.to_string_lossy()])?;
        Ok(())
    }

    pub fn kv_get(&self, key: &str) -> Result<Option<String>> {
        self.with(|c| c.query_row("SELECT value FROM kv WHERE key=?1", [key], |r| r.get(0)).optional())
    }
    pub fn kv_set(&self, key: &str, value: &str) -> Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO kv(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key, value],
            )
        })?;
        Ok(())
    }
    pub fn kv_delete(&self, key: &str) -> Result<()> {
        self.with(|c| c.execute("DELETE FROM kv WHERE key=?1", [key]))?;
        Ok(())
    }
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migrates_and_kv() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("v.db");
        let db = Db::open(&p).unwrap();
        assert_eq!(db.schema_version().unwrap() as usize, MIGRATIONS.len());
        db.kv_set("a", "1").unwrap();
        db.kv_set("a", "2").unwrap();
        assert_eq!(db.kv_get("a").unwrap().as_deref(), Some("2"));
        drop(db);
        let db = Db::open(&p).unwrap();
        assert_eq!(db.kv_get("a").unwrap().as_deref(), Some("2"));
        db.backup_to(&t.path().join("b.db")).unwrap();
        assert!(t.path().join("b.db").exists());
    }
    #[test]
    fn recovers_from_garbage() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("v.db");
        std::fs::write(&p, b"this is definitely not a sqlite database, just garbage bytes......").unwrap();
        let db = Db::open(&p).unwrap();
        assert!(db.recovered_from.is_some());
        db.kv_set("x", "y").unwrap();
    }
}
