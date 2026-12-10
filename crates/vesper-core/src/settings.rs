//! Launcher settings (non-secret), persisted atomically as JSON with validation.
use crate::error::{Error, Result};
use crate::fsutil;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub language: String,
    /// Azure application (client) ID approved for Minecraft services.
    pub msa_client_id: String,
    pub max_concurrent_downloads: u32,
    pub default_memory_mb: u32,
    pub default_jvm_args: String,
    pub java_auto_download: bool,
    pub show_snapshots: bool,
    pub show_historical: bool,
    pub after_launch: String, // keep|minimize|close
    pub backup_before_updates: bool,
    pub backup_retention: u32,
    pub notifications: BTreeMap<String, bool>,
    pub launch_with_gamemode: bool,
    pub community_index_url: String,
    pub default_width: u32,
    pub default_height: u32,
    pub check_launcher_updates: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            language: "en".into(),
            msa_client_id: option_env!("VESPER_MSA_CLIENT_ID").unwrap_or("").to_string(),
            max_concurrent_downloads: 8,
            default_memory_mb: 4096,
            default_jvm_args: String::new(),
            java_auto_download: true,
            show_snapshots: false,
            show_historical: false,
            after_launch: "keep".into(),
            backup_before_updates: true,
            backup_retention: 10,
            notifications: BTreeMap::new(),
            launch_with_gamemode: false,
            community_index_url: String::new(),
            default_width: 1280,
            default_height: 720,
            check_launcher_updates: true,
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Self {
        match fsutil::read_json::<Settings>(path) {
            Ok(s) => s.sanitized(),
            Err(e) => {
                if path.exists() {
                    tracing::warn!("settings unreadable ({e}); keeping a copy and using defaults");
                    let _ = std::fs::copy(path, path.with_extension("json.bad"));
                }
                Settings::default()
            }
        }
    }
    pub fn save(&self, path: &Path) -> Result<()> {
        self.validate()?;
        fsutil::write_json(path, self)
    }
    pub fn validate(&self) -> Result<()> {
        if !(1..=32).contains(&self.max_concurrent_downloads) {
            return Err(Error::invalid("concurrent downloads must be between 1 and 32"));
        }
        if !(512..=262_144).contains(&self.default_memory_mb) {
            return Err(Error::invalid("memory must be between 512 MB and 256 GB"));
        }
        if !["keep", "minimize", "close"].contains(&self.after_launch.as_str()) {
            return Err(Error::invalid("invalid after-launch behaviour"));
        }
        if !self.msa_client_id.is_empty() && uuid::Uuid::parse_str(&self.msa_client_id).is_err() {
            return Err(Error::invalid("the Microsoft client ID must be a GUID"));
        }
        if !self.community_index_url.is_empty() && !self.community_index_url.starts_with("https://") {
            return Err(Error::invalid("the community index URL must use https"));
        }
        Ok(())
    }
    fn sanitized(mut self) -> Self {
        let d = Settings::default();
        if !(1..=32).contains(&self.max_concurrent_downloads) {
            self.max_concurrent_downloads = d.max_concurrent_downloads;
        }
        if !(512..=262_144).contains(&self.default_memory_mb) {
            self.default_memory_mb = d.default_memory_mb;
        }
        if self.msa_client_id.is_empty() {
            self.msa_client_id = d.msa_client_id;
        }
        self
    }
    pub fn notification_enabled(&self, kind: &str) -> bool {
        self.notifications.get(kind).copied().unwrap_or(true)
    }
}
