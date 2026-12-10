//! Vesper core engine. UI-agnostic: the desktop shell wraps `Core` with IPC commands.
pub mod accounts;
pub mod analyzer;
pub mod automation;
pub mod content;
pub mod crash;
pub mod curseforge;
pub mod db;
pub mod download;
pub mod error;
pub mod events;
pub mod fsutil;
pub mod game;
pub mod instance;
pub mod java;
pub mod loaders;
pub mod minecraft;
pub mod modmeta;
pub mod modpack;
pub mod modrinth;
pub mod news;
pub mod notify;
pub mod paths;
pub mod perf;
pub mod secrets;
pub mod servers;
pub mod settings;
pub mod snapshot;
pub mod system;
pub mod tools;
pub mod updates;
pub mod importers;
pub mod shortcuts;
pub mod extensions;
pub mod worlds;
pub mod net;

use error::Result;
use parking_lot::RwLock;
use std::sync::Arc;

pub use error::Error;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub struct Core {
    pub paths: paths::Paths,
    pub http: reqwest::Client,
    pub db: Arc<db::Db>,
    pub downloads: Arc<download::DownloadManager>,
    pub sink: events::Sink,
    pub settings: RwLock<settings::Settings>,
    pub platform: minecraft::version::Platform,
    pub games: game::GameManager,
    pub secrets: secrets::Secrets,
    launch_tx: tokio::sync::mpsc::UnboundedSender<String>,
    launch_rx: parking_lot::Mutex<Option<tokio::sync::mpsc::UnboundedReceiver<String>>>,
}

impl Core {
    pub fn new(paths: paths::Paths, sink: events::Sink) -> Result<Arc<Self>> {
        paths.ensure()?;
        Self::apply_pending_db_restore(&paths);
        let db = Arc::new(db::Db::open(&paths.database())?);
        let settings = settings::Settings::load(&paths.settings_file());
        let http = net::client()?;
        let downloads = Arc::new(download::DownloadManager::new(
            http.clone(),
            sink.clone(),
            Some(db.clone()),
            settings.max_concurrent_downloads,
        ));
        let secrets = secrets::Secrets::new(paths.secrets_fallback());
        let (launch_tx, launch_rx) = tokio::sync::mpsc::unbounded_channel();
        let core = Arc::new(Self {
            paths,
            http,
            db,
            downloads,
            sink,
            settings: RwLock::new(settings),
            platform: minecraft::version::Platform::current(),
            games: game::GameManager::default(),
            secrets,
            launch_tx,
            launch_rx: parking_lot::Mutex::new(Some(launch_rx)),
        });
        if let Some(aside) = &core.db.recovered_from {
            notify::push(
                &core,
                "launcher",
                "warning",
                "Database recovered",
                &format!("The launcher database was damaged and has been recreated. The damaged copy was kept at {}.", aside.display()),
                None,
            );
        }
        core.daily_db_backup();
        Ok(core)
    }

    pub fn settings(&self) -> settings::Settings {
        self.settings.read().clone()
    }

    pub fn save_settings(&self, s: settings::Settings) -> Result<()> {
        s.save(&self.paths.settings_file())?;
        self.downloads.set_limit(s.max_concurrent_downloads);
        *self.settings.write() = s;
        Ok(())
    }

    /// Ask the shell to launch an instance (used by automations; avoids recursive futures).
    pub fn request_launch(&self, instance_id: &str) -> Result<()> {
        crate::fsutil::safe_name(instance_id)?;
        self.launch_tx.send(instance_id.to_string()).map_err(|_| Error::other("launch queue closed"))
    }

    /// The receiving end of launch requests; taken once by the shell.
    pub fn take_launch_requests(&self) -> Option<tokio::sync::mpsc::UnboundedReceiver<String>> {
        self.launch_rx.lock().take()
    }

    /// Daily database backups available for restore (newest first).
    pub fn db_backups(&self) -> Vec<String> {
        let dir = self.paths.backups().join("_database");
        let mut v: Vec<String> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.ends_with(".db")).collect();
        v.sort();
        v.reverse();
        v
    }

    /// Schedule a database restore; it is applied on the next start, before the DB is opened.
    pub fn schedule_db_restore(&self, file: &str) -> Result<()> {
        let name = fsutil::safe_name(file)?;
        if !self.paths.backups().join("_database").join(&name).exists() {
            return Err(Error::NotFound(name));
        }
        fsutil::atomic_write(&self.paths.root.join("restore-db.pending"), name.as_bytes())
    }

    fn apply_pending_db_restore(paths: &paths::Paths) {
        let marker = paths.root.join("restore-db.pending");
        let Ok(name) = std::fs::read_to_string(&marker) else { return };
        let _ = std::fs::remove_file(&marker);
        let Ok(name) = fsutil::safe_name(name.trim()) else { return };
        let src = paths.backups().join("_database").join(&name);
        if !src.exists() {
            return;
        }
        let db = paths.database();
        let aside = db.with_extension(format!("before-restore-{}", chrono::Utc::now().timestamp()));
        if db.exists() && std::fs::rename(&db, &aside).is_err() {
            return;
        }
        for ext in ["db-wal", "db-shm"] {
            let _ = std::fs::remove_file(db.with_extension(ext));
        }
        if std::fs::copy(&src, &db).is_err() {
            let _ = std::fs::rename(&aside, &db);
        }
        tracing::info!("database restored from {name}");
    }

    /// Keep a rolling daily copy of the database (last 3) for recovery.
    fn daily_db_backup(&self) {
        let dir = self.paths.backups().join("_database");
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let dest = dir.join(format!("vesper-{today}.db"));
        if dest.exists() {
            return;
        }
        if std::fs::create_dir_all(&dir).is_ok() && self.db.backup_to(&dest).is_ok() {
            let mut files: Vec<_> = std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
            files.sort();
            while files.len() > 3 {
                let _ = std::fs::remove_file(files.remove(0));
            }
        }
    }
}
