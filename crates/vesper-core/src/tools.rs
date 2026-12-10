//! Built-in tools: file browser/config editor scoped to instances, UUID lookup, resource
//! pack validator & previewer, version comparison, size analyzer, screenshots.
use crate::Core;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub rel: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: i64,
}

const TEXT_EXT: &[&str] = &["txt", "json", "json5", "toml", "properties", "cfg", "conf", "yml", "yaml", "ini", "mcmeta", "snbt", "js", "zs", "log", "csv", "md", "lang"];

fn mtime(m: &std::fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn scoped(core: &Core, inst: &str, rel: &str) -> Result<PathBuf> {
    let gd = instance::game_dir(core, inst)?;
    if rel.is_empty() || rel == "." {
        return Ok(gd);
    }
    Ok(gd.join(fsutil::sanitize_relative(rel)?))
}

pub fn list_files(core: &Core, inst: &str, rel: &str) -> Result<Vec<FileEntry>> {
    let dir = scoped(core, inst, rel)?;
    let base = rel.trim_matches('/');
    let mut out: Vec<FileEntry> = std::fs::read_dir(&dir)?
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let name = e.file_name().to_string_lossy().to_string();
            Some(FileEntry { rel: if base.is_empty() { name.clone() } else { format!("{base}/{name}") }, is_dir: m.is_dir(), size: if m.is_dir() { 0 } else { m.len() }, modified: mtime(&m), name })
        })
        .collect();
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

pub fn is_text_file(rel: &str) -> bool {
    Path::new(rel).extension().and_then(|e| e.to_str()).is_some_and(|e| TEXT_EXT.contains(&e.to_ascii_lowercase().as_str()))
        || rel.ends_with("options.txt")
}

pub fn read_text(core: &Core, inst: &str, rel: &str) -> Result<String> {
    if !is_text_file(rel) {
        return Err(Error::invalid("only text configuration files can be opened here"));
    }
    let p = scoped(core, inst, rel)?;
    let m = std::fs::metadata(&p)?;
    if m.len() > 4 * 1024 * 1024 {
        return Err(Error::invalid("file is larger than 4 MB"));
    }
    let bytes = std::fs::read(&p)?;
    String::from_utf8(bytes).map_err(|_| Error::invalid("file is not UTF-8 text"))
}

pub fn write_text(core: &Core, inst: &str, rel: &str, content: &str) -> Result<()> {
    if !is_text_file(rel) || rel.ends_with(".log") {
        return Err(Error::invalid("only text configuration files can be edited"));
    }
    if content.len() > 4 * 1024 * 1024 {
        return Err(Error::invalid("content too large"));
    }
    let p = scoped(core, inst, rel)?;
    if p.exists() {
        let _ = std::fs::copy(&p, p.with_extension(format!("{}.bak", p.extension().and_then(|e| e.to_str()).unwrap_or(""))));
    }
    fsutil::atomic_write(&p, content.as_bytes())
}

// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerProfile {
    pub uuid: String,
    pub name: String,
    pub skin_url: Option<String>,
    pub cape_url: Option<String>,
    pub slim: bool,
}

/// Look up a player by name or UUID through Mojang's public APIs.
pub async fn uuid_lookup(core: &Core, query: &str) -> Result<PlayerProfile> {
    let q = query.trim();
    let id = if q.len() >= 32 && q.replace('-', "").chars().all(|c| c.is_ascii_hexdigit()) {
        q.replace('-', "")
    } else {
        if q.is_empty() || q.len() > 16 || !q.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err(Error::invalid("enter a valid Minecraft username or UUID"));
        }
        let resp = core.http.get(format!("https://api.mojang.com/users/profiles/minecraft/{q}")).send().await?;
        if resp.status().as_u16() == 404 || resp.status().as_u16() == 204 {
            return Err(Error::NotFound(format!("player {q}")));
        }
        let v: serde_json::Value = crate::net::check(resp).await?.json().await?;
        v["id"].as_str().ok_or_else(|| Error::NotFound(format!("player {q}")))?.to_string()
    };
    let resp = core.http.get(format!("https://sessionserver.mojang.com/session/minecraft/profile/{id}")).send().await?;
    if !resp.status().is_success() {
        return Err(Error::NotFound("profile".into()));
    }
    let v: serde_json::Value = resp.json().await?;
    let mut skin = None;
    let mut cape = None;
    let mut slim = false;
    if let Some(props) = v["properties"].as_array() {
        for p in props {
            if p["name"] == "textures"
                && let Some(b64) = p["value"].as_str()
            {
                use base64::Engine;
                if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64)
                    && let Ok(t) = serde_json::from_slice::<serde_json::Value>(&bytes)
                {
                    skin = t["textures"]["SKIN"]["url"].as_str().map(|s| s.replace("http://", "https://"));
                    cape = t["textures"]["CAPE"]["url"].as_str().map(|s| s.replace("http://", "https://"));
                    slim = t["textures"]["SKIN"]["metadata"]["model"] == "slim";
                }
            }
        }
    }
    let raw = id.clone();
    let uuid = if raw.len() == 32 { format!("{}-{}-{}-{}-{}", &raw[0..8], &raw[8..12], &raw[12..16], &raw[16..20], &raw[20..]) } else { raw };
    Ok(PlayerProfile { uuid, name: v["name"].as_str().unwrap_or("").into(), skin_url: skin, cape_url: cape, slim })
}

// ---------------------------------------------------------------------------
// Resource packs

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackReport {
    pub name: String,
    pub pack_format: Option<i64>,
    pub supported: Option<String>,
    pub expected_format: Option<i64>,
    pub description: String,
    pub has_icon: bool,
    pub namespaces: Vec<String>,
    pub counts: BTreeMap<String, usize>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

enum PackSrc {
    Zip(zip::ZipArchive<std::io::BufReader<std::fs::File>>),
    Dir(PathBuf),
}

impl PackSrc {
    fn open(p: &Path) -> Result<Self> {
        if p.is_dir() {
            Ok(PackSrc::Dir(p.to_path_buf()))
        } else {
            Ok(PackSrc::Zip(zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(p)?))?))
        }
    }
    fn names(&mut self) -> Vec<String> {
        match self {
            PackSrc::Zip(z) => z.file_names().map(|s| s.replace('\\', "/")).collect(),
            PackSrc::Dir(d) => walkdir::WalkDir::new(&*d)
                .into_iter()
                .flatten()
                .filter(|e| e.file_type().is_file())
                .filter_map(|e| e.path().strip_prefix(&*d).ok().map(|r| r.to_string_lossy().replace('\\', "/")))
                .collect(),
        }
    }
    fn read(&mut self, name: &str, cap: u64) -> Option<Vec<u8>> {
        match self {
            PackSrc::Zip(z) => {
                let mut e = z.by_name(name).ok()?;
                if e.size() > cap {
                    return None;
                }
                let mut b = Vec::new();
                e.read_to_end(&mut b).ok()?;
                Some(b)
            }
            PackSrc::Dir(d) => {
                let p = d.join(fsutil::sanitize_relative(name).ok()?);
                if std::fs::metadata(&p).ok()?.len() > cap {
                    return None;
                }
                std::fs::read(p).ok()
            }
        }
    }
}

/// Resource pack format of an installed client jar (from its embedded version.json).
pub fn client_pack_format(core: &Core, version_id: &str) -> Option<i64> {
    let jar = core.paths.version_jar(version_id);
    let bytes = fsutil::zip_read_entry(&jar, "version.json").ok()??;
    let v: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    v["pack_version"]["resource"].as_i64().or_else(|| v["pack_version"]["resource_major"].as_i64()).or_else(|| v["pack_version"].as_i64())
}

pub fn validate_pack(core: &Core, path: &Path, instance_id: Option<&str>) -> Result<PackReport> {
    let mut src = PackSrc::open(path)?;
    let names = src.names();
    let mut r = PackReport {
        name: path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
        pack_format: None,
        supported: None,
        expected_format: None,
        description: String::new(),
        has_icon: names.iter().any(|n| n == "pack.png"),
        namespaces: vec![],
        counts: BTreeMap::new(),
        errors: vec![],
        warnings: vec![],
    };
    match src.read("pack.mcmeta", 1024 * 1024) {
        None => r.errors.push("pack.mcmeta is missing at the root — Minecraft will not recognize this pack. If the pack is nested in a folder inside the zip, re-zip its contents.".into()),
        Some(b) => match serde_json::from_slice::<serde_json::Value>(&b) {
            Err(e) => r.errors.push(format!("pack.mcmeta is not valid JSON: {e}")),
            Ok(v) => {
                r.pack_format = v["pack"]["pack_format"].as_i64().or_else(|| v["pack"]["min_format"].as_i64());
                if r.pack_format.is_none() {
                    r.errors.push("pack.mcmeta has no pack.pack_format".into());
                }
                r.description = crate::content::text_component_plain(&v["pack"]["description"]);
                if !v["pack"]["supported_formats"].is_null() {
                    r.supported = Some(v["pack"]["supported_formats"].to_string());
                }
            }
        },
    }
    if !r.has_icon {
        r.warnings.push("No pack.png icon".into());
    }
    let mut ns: HashSet<String> = HashSet::new();
    for n in &names {
        let parts: Vec<&str> = n.split('/').collect();
        if parts.len() >= 3 && parts[0] == "assets" {
            ns.insert(parts[1].to_string());
            let kind = match parts.get(2).copied() {
                Some("textures") => "textures",
                Some("models") => "models",
                Some("blockstates") => "blockstates",
                Some("sounds") => "sounds",
                Some("lang") => "lang",
                Some("shaders") => "shaders",
                Some("font") => "fonts",
                _ => "other",
            };
            *r.counts.entry(kind.into()).or_default() += 1;
            if n.chars().any(|c| c.is_ascii_uppercase()) {
                if r.warnings.len() < 40 {
                    r.warnings.push(format!("Uppercase characters are not allowed in resource paths: {n}"));
                }
            }
        } else if parts.first() == Some(&"data") && parts.len() >= 3 {
            *r.counts.entry("data".into()).or_default() += 1;
        }
    }
    r.namespaces = ns.into_iter().collect();
    r.namespaces.sort();
    let jsons: Vec<String> = names.iter().filter(|n| n.ends_with(".json") || n.ends_with(".mcmeta")).take(3000).cloned().collect();
    for n in jsons {
        if let Some(b) = src.read(&n, 4 * 1024 * 1024)
            && serde_json::from_slice::<serde_json::Value>(&b).is_err()
            && r.errors.len() < 40
        {
            r.errors.push(format!("Invalid JSON: {n}"));
        }
    }
    if r.namespaces.is_empty() && !r.counts.contains_key("data") {
        r.warnings.push("The pack contains no assets/ folder".into());
    }
    if let Some(inst) = instance_id
        && let Ok(i) = instance::load(core, inst)
    {
        r.expected_format = client_pack_format(core, &i.minecraft);
        if let (Some(e), Some(f)) = (r.expected_format, r.pack_format)
            && e != f
            && r.supported.is_none()
        {
            r.warnings.push(format!("pack_format {f} differs from {e} used by Minecraft {}; the game will mark it incompatible (it may still work)", i.minecraft));
        }
    }
    Ok(r)
}

pub fn pack_textures(path: &Path, filter: &str) -> Result<Vec<String>> {
    let mut src = PackSrc::open(path)?;
    let f = filter.to_lowercase();
    let mut out: Vec<String> = src.names().into_iter().filter(|n| n.starts_with("assets/") && n.ends_with(".png") && (f.is_empty() || n.to_lowercase().contains(&f))).collect();
    out.sort();
    out.truncate(2000);
    Ok(out)
}

pub fn pack_image(path: &Path, entry: &str) -> Result<String> {
    use base64::Engine;
    if !entry.ends_with(".png") {
        return Err(Error::invalid("not an image"));
    }
    fsutil::sanitize_relative(entry)?;
    let mut src = PackSrc::open(path)?;
    let b = src.read(entry, 2 * 1024 * 1024).ok_or_else(|| Error::NotFound(entry.into()))?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
}

// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionComparison {
    pub a: String,
    pub b: String,
    pub fields: Vec<(String, String, String)>,
    pub libraries_added: Vec<String>,
    pub libraries_removed: Vec<String>,
    pub libraries_changed: Vec<(String, String, String)>,
}

pub async fn compare_versions(core: &Core, a: &str, b: &str) -> Result<VersionComparison> {
    let va = crate::minecraft::install::ensure_vanilla_json(core, a).await?;
    let vb = crate::minecraft::install::ensure_vanilla_json(core, b).await?;
    let mut fields = Vec::new();
    let mut f = |n: &str, x: String, y: String| fields.push((n.to_string(), x, y));
    f("Type", va.kind.clone(), vb.kind.clone());
    f("Released", va.release_time.chars().take(10).collect(), vb.release_time.chars().take(10).collect());
    f("Java", crate::minecraft::version::required_java(&va).0.to_string(), crate::minecraft::version::required_java(&vb).0.to_string());
    f("Java runtime", crate::minecraft::version::required_java(&va).1, crate::minecraft::version::required_java(&vb).1);
    f("Main class", va.main_class.clone(), vb.main_class.clone());
    f("Asset index", va.asset_index.as_ref().map(|x| x.id.clone()).unwrap_or_default(), vb.asset_index.as_ref().map(|x| x.id.clone()).unwrap_or_default());
    f(
        "Client size",
        va.downloads.as_ref().and_then(|d| d.get("client")).and_then(|c| c.size).map(|s| format!("{:.1} MB", s as f64 / 1_048_576.0)).unwrap_or_default(),
        vb.downloads.as_ref().and_then(|d| d.get("client")).and_then(|c| c.size).map(|s| format!("{:.1} MB", s as f64 / 1_048_576.0)).unwrap_or_default(),
    );
    f("Libraries", va.libraries.len().to_string(), vb.libraries.len().to_string());
    f("Argument style", if va.arguments.is_some() { "modern".into() } else { "legacy".into() }, if vb.arguments.is_some() { "modern".into() } else { "legacy".into() });
    let lib_map = |v: &crate::minecraft::version::VersionJson| -> HashMap<String, String> {
        v.libraries
            .iter()
            .filter_map(|l| crate::minecraft::version::Maven::parse(&l.name).ok())
            .map(|m| (format!("{}:{}{}", m.group, m.artifact, m.classifier.map(|c| format!(":{c}")).unwrap_or_default()), m.version))
            .collect()
    };
    let (la, lb) = (lib_map(&va), lib_map(&vb));
    let mut added: Vec<String> = lb.keys().filter(|k| !la.contains_key(*k)).map(|k| format!("{k}:{}", lb[k])).collect();
    let mut removed: Vec<String> = la.keys().filter(|k| !lb.contains_key(*k)).map(|k| format!("{k}:{}", la[k])).collect();
    let mut changed: Vec<(String, String, String)> = la.iter().filter_map(|(k, v)| lb.get(k).filter(|w| *w != v).map(|w| (k.clone(), v.clone(), w.clone()))).collect();
    added.sort();
    removed.sort();
    changed.sort();
    Ok(VersionComparison { a: a.into(), b: b.into(), fields, libraries_added: added, libraries_removed: removed, libraries_changed: changed })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SizeReport {
    pub total: u64,
    pub folders: Vec<(String, u64)>,
    pub largest: Vec<(String, u64)>,
}

pub fn size_report(core: &Core, inst: &str) -> Result<SizeReport> {
    let gd = instance::game_dir(core, inst)?;
    let mut folders = Vec::new();
    let mut largest: Vec<(String, u64)> = Vec::new();
    let mut total = 0;
    for e in std::fs::read_dir(&gd)?.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let size = if e.path().is_dir() { fsutil::dir_size(&e.path()) } else { e.metadata().map(|m| m.len()).unwrap_or(0) };
        total += size;
        folders.push((name, size));
    }
    for sub in ["mods", "resourcepacks", "shaderpacks"] {
        for e in std::fs::read_dir(gd.join(sub)).into_iter().flatten().flatten() {
            if let Ok(m) = e.metadata()
                && m.is_file()
            {
                largest.push((format!("{sub}/{}", e.file_name().to_string_lossy()), m.len()));
            }
        }
    }
    folders.sort_by(|a, b| b.1.cmp(&a.1));
    largest.sort_by(|a, b| b.1.cmp(&a.1));
    largest.truncate(25);
    Ok(SizeReport { total, folders, largest })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    pub rel: String,
    pub path: String,
    pub size: u64,
    pub modified: i64,
}

pub fn screenshots(core: &Core, inst: &str) -> Result<Vec<Screenshot>> {
    let dir = instance::game_dir(core, inst)?.join("screenshots");
    let mut out: Vec<Screenshot> = walkdir::WalkDir::new(&dir)
        .max_depth(3)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|x| x == "png" || x == "jpg"))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            Some(Screenshot {
                rel: e.path().strip_prefix(&dir).ok()?.to_string_lossy().replace('\\', "/"),
                path: e.path().to_string_lossy().to_string(),
                size: m.len(),
                modified: mtime(&m),
            })
        })
        .collect();
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(out)
}

pub fn delete_screenshot(core: &Core, inst: &str, rel: &str) -> Result<()> {
    let dir = instance::game_dir(core, inst)?.join("screenshots");
    let p = dir.join(fsutil::sanitize_relative(rel)?);
    let dest = core.paths.trash().join(format!("screenshot-{inst}-{}-{}", crate::db::now(), p.file_name().unwrap_or_default().to_string_lossy()));
    std::fs::rename(&p, dest)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_detection() {
        assert!(is_text_file("config/sodium-options.json"));
        assert!(is_text_file("options.txt"));
        assert!(!is_text_file("mods/sodium.jar"));
    }
}
