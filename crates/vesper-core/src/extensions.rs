//! Extensions: declarative manifests + sandboxed web content. Extensions run in isolated
//! iframes (opaque origin, no network, strict CSP) and can only reach the launcher through a
//! permission-checked message bridge. They never see credentials or arbitrary files.
use crate::Core;
use crate::error::{Error, Result};
use crate::fsutil;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const API_VERSION: u32 = 1;
pub const PERMISSIONS: &[(&str, &str)] = &[
    ("instances:read", "See your instance names, versions and playtime"),
    ("instances:launch", "Ask to launch an instance (you confirm every time)"),
    ("notifications", "Show notifications"),
    ("system:read", "Read CPU, memory and GPU usage"),
    ("content:search", "Search Modrinth through the launcher"),
    ("storage", "Store its own settings"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contribution {
    pub id: String,
    pub title: String,
    pub entry: String,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub widgets: Vec<Contribution>,
    #[serde(default)]
    pub pages: Vec<Contribution>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub manifest: Manifest,
    pub enabled: bool,
    pub size: u64,
}

fn validate(m: &Manifest) -> Result<()> {
    if m.id.len() < 3 || m.id.len() > 64 || !m.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '.') {
        return Err(Error::invalid("extension id must be 3–64 chars of a-z, 0-9, '-' or '.'"));
    }
    if m.api_version != API_VERSION {
        return Err(Error::invalid(format!("extension targets API v{}, this launcher supports v{API_VERSION}", m.api_version)));
    }
    for p in &m.permissions {
        if !PERMISSIONS.iter().any(|(k, _)| k == p) {
            return Err(Error::invalid(format!("unknown permission {p}")));
        }
    }
    for c in m.widgets.iter().chain(m.pages.iter()) {
        fsutil::sanitize_relative(&c.entry)?;
        if !c.entry.ends_with(".html") {
            return Err(Error::invalid("contribution entries must be .html files"));
        }
    }
    if m.name.trim().is_empty() || m.name.len() > 80 {
        return Err(Error::invalid("extension name must be 1–80 characters"));
    }
    Ok(())
}

fn dir(core: &Core, id: &str) -> Result<PathBuf> {
    Ok(core.paths.extensions().join(fsutil::safe_name(id)?))
}

pub fn list(core: &Core) -> Result<Vec<Installed>> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(core.paths.extensions())?.flatten() {
        let p = e.path().join("manifest.json");
        if let Ok(m) = fsutil::read_json::<Manifest>(&p)
            && validate(&m).is_ok()
        {
            let enabled = core.db.kv_get(&format!("ext-enabled:{}", m.id))?.map(|v| v == "1").unwrap_or(false);
            out.push(Installed { size: fsutil::dir_size(&e.path()), manifest: m, enabled });
        }
    }
    out.sort_by(|a, b| a.manifest.name.cmp(&b.manifest.name));
    Ok(out)
}

/// Install from a folder or a .zip containing manifest.json at its root. Starts disabled so
/// the user reviews permissions before enabling.
pub fn install(core: &Core, src: &Path) -> Result<Manifest> {
    let tmp = core.paths.extensions().join(format!(".install-{}", uuid::Uuid::new_v4().simple()));
    if src.is_dir() {
        fsutil::copy_dir(src, &tmp)?;
    } else {
        fsutil::unzip_safe(src, &tmp, "")?;
    }
    let res = (|| {
        let m: Manifest = fsutil::read_json(&tmp.join("manifest.json")).map_err(|_| Error::invalid("manifest.json missing or invalid"))?;
        validate(&m)?;
        if fsutil::dir_size(&tmp) > 20 * 1024 * 1024 {
            return Err(Error::invalid("extensions are limited to 20 MB"));
        }
        // Executable/native payloads are never needed by a web extension.
        for e in walkdir::WalkDir::new(&tmp).into_iter().flatten() {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if [".exe", ".dll", ".so", ".dylib", ".jar", ".sh", ".bat", ".cmd", ".ps1"].iter().any(|x| n.ends_with(x)) {
                return Err(Error::invalid(format!("extensions may not contain executable files ({n})")));
            }
        }
        let dest = dir(core, &m.id)?;
        if dest.exists() {
            std::fs::remove_dir_all(&dest)?;
        }
        std::fs::rename(&tmp, &dest)?;
        core.db.kv_set(&format!("ext-enabled:{}", m.id), "0")?;
        Ok(m)
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    res
}

pub fn remove(core: &Core, id: &str) -> Result<()> {
    let d = dir(core, id)?;
    if d.exists() {
        std::fs::remove_dir_all(d)?;
    }
    core.db.kv_delete(&format!("ext-enabled:{id}"))?;
    core.db.with(|c| c.execute("DELETE FROM kv WHERE key LIKE ?1", [format!("ext:{id}:%")]))?;
    Ok(())
}

pub fn set_enabled(core: &Core, id: &str, enabled: bool) -> Result<()> {
    dir(core, id)?;
    core.db.kv_set(&format!("ext-enabled:{id}"), if enabled { "1" } else { "0" })
}

pub fn storage_get(core: &Core, id: &str, key: &str) -> Result<Option<String>> {
    fsutil::safe_name(id)?;
    if key.len() > 128 {
        return Err(Error::invalid("key too long"));
    }
    core.db.kv_get(&format!("ext:{id}:{key}"))
}

pub fn storage_set(core: &Core, id: &str, key: &str, value: &str) -> Result<()> {
    fsutil::safe_name(id)?;
    if key.len() > 128 || value.len() > 64 * 1024 {
        return Err(Error::invalid("value too large"));
    }
    core.db.kv_set(&format!("ext:{id}:{key}"), value)
}

/// Resolve a file of an enabled extension for the sandboxed protocol handler.
pub fn resolve(core: &Core, id: &str, rel: &str) -> Result<PathBuf> {
    if core.db.kv_get(&format!("ext-enabled:{id}"))?.as_deref() != Some("1") {
        return Err(Error::invalid("extension disabled"));
    }
    let p = dir(core, id)?.join(fsutil::sanitize_relative(rel)?);
    let canon = p.canonicalize()?;
    if !canon.starts_with(dir(core, id)?.canonicalize()?) {
        return Err(Error::invalid("path escapes extension"));
    }
    Ok(canon)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn core() -> (tempfile::TempDir, Arc<Core>) {
        let t = tempfile::tempdir().unwrap();
        let c = Core::new(crate::paths::Paths::at(t.path()), Arc::new(crate::events::NullSink)).unwrap();
        (t, c)
    }

    fn write_ext(dir: &Path, manifest: &str, extra: &[(&str, &str)]) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join("manifest.json"), manifest).unwrap();
        for (n, c) in extra {
            std::fs::write(dir.join(n), c).unwrap();
        }
    }

    #[test]
    fn install_enable_resolve() {
        let (t, c) = core();
        let src = t.path().join("src-ext");
        write_ext(&src, r#"{"id":"demo-ext","name":"Demo","version":"1.0.0","apiVersion":1,"permissions":["storage"],"widgets":[{"id":"w","title":"W","entry":"w.html"}]}"#, &[("w.html", "<p>hi</p>")]);
        let m = install(&c, &src).unwrap();
        assert_eq!(m.id, "demo-ext");
        // Installed extensions start disabled and their files are not served.
        assert!(resolve(&c, "demo-ext", "w.html").is_err());
        set_enabled(&c, "demo-ext", true).unwrap();
        assert!(resolve(&c, "demo-ext", "w.html").is_ok());
        assert!(resolve(&c, "demo-ext", "../../vesper.db").is_err());
        storage_set(&c, "demo-ext", "k", "v").unwrap();
        assert_eq!(storage_get(&c, "demo-ext", "k").unwrap().as_deref(), Some("v"));
        remove(&c, "demo-ext").unwrap();
        assert!(list(&c).unwrap().is_empty());
        assert_eq!(storage_get(&c, "demo-ext", "k").unwrap(), None);
    }

    #[test]
    fn rejects_bad_extensions() {
        let (t, c) = core();
        let bad_perm = t.path().join("a");
        write_ext(&bad_perm, r#"{"id":"bad-perm","name":"X","version":"1","apiVersion":1,"permissions":["accounts:tokens"]}"#, &[]);
        assert!(install(&c, &bad_perm).is_err());
        let exe = t.path().join("b");
        write_ext(&exe, r#"{"id":"has-exe","name":"X","version":"1","apiVersion":1}"#, &[("payload.exe", "MZ")]);
        assert!(install(&c, &exe).is_err());
        let traversal = t.path().join("c");
        write_ext(&traversal, r#"{"id":"trav","name":"X","version":"1","apiVersion":1,"pages":[{"id":"p","title":"P","entry":"../../x.html"}]}"#, &[]);
        assert!(install(&c, &traversal).is_err());
        assert!(list(&c).unwrap().is_empty());
    }
}
