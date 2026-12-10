//! Layout of the Vesper data directory. User data lives apart from binaries.
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Paths {
    pub root: PathBuf,
}

impl Paths {
    /// Resolve the data root: `VESPER_HOME` if set, else the OS data dir.
    pub fn resolve() -> Self {
        let root = std::env::var_os("VESPER_HOME")
            .map(PathBuf::from)
            .or_else(|| dirs::data_dir().map(|d| d.join("Vesper")))
            .unwrap_or_else(|| PathBuf::from(".vesper"));
        Self { root }
    }
    pub fn at(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }
    pub fn ensure(&self) -> std::io::Result<()> {
        for d in [
            self.meta(),
            self.versions(),
            self.libraries(),
            self.assets(),
            self.java(),
            self.instances(),
            self.backups(),
            self.cache(),
            self.themes(),
            self.extensions(),
            self.logs(),
            self.trash(),
            self.natives_root(),
        ] {
            std::fs::create_dir_all(d)?;
        }
        Ok(())
    }
    pub fn meta(&self) -> PathBuf { self.root.join("meta") }
    pub fn versions(&self) -> PathBuf { self.meta().join("versions") }
    pub fn version_dir(&self, id: &str) -> PathBuf { self.versions().join(id) }
    pub fn version_json(&self, id: &str) -> PathBuf { self.version_dir(id).join(format!("{id}.json")) }
    pub fn version_jar(&self, id: &str) -> PathBuf { self.version_dir(id).join(format!("{id}.jar")) }
    pub fn libraries(&self) -> PathBuf { self.meta().join("libraries") }
    pub fn assets(&self) -> PathBuf { self.meta().join("assets") }
    pub fn asset_indexes(&self) -> PathBuf { self.assets().join("indexes") }
    pub fn asset_objects(&self) -> PathBuf { self.assets().join("objects") }
    pub fn log_configs(&self) -> PathBuf { self.assets().join("log_configs") }
    pub fn natives_root(&self) -> PathBuf { self.meta().join("natives") }
    pub fn java(&self) -> PathBuf { self.root.join("java") }
    pub fn instances(&self) -> PathBuf { self.root.join("instances") }
    pub fn instance(&self, id: &str) -> PathBuf { self.instances().join(id) }
    pub fn backups(&self) -> PathBuf { self.root.join("backups") }
    pub fn cache(&self) -> PathBuf { self.root.join("cache") }
    pub fn themes(&self) -> PathBuf { self.root.join("themes") }
    pub fn extensions(&self) -> PathBuf { self.root.join("extensions") }
    pub fn logs(&self) -> PathBuf { self.root.join("logs") }
    pub fn trash(&self) -> PathBuf { self.root.join("trash") }
    pub fn database(&self) -> PathBuf { self.root.join("vesper.db") }
    pub fn settings_file(&self) -> PathBuf { self.root.join("settings.json") }
    pub fn secrets_fallback(&self) -> PathBuf { self.root.join(".secrets.json") }
    pub fn rel<'a>(&self, p: &'a Path) -> &'a Path { p.strip_prefix(&self.root).unwrap_or(p) }
}
