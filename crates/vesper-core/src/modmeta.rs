//! Reading mod metadata from jars (Fabric, Quilt, Forge, NeoForge, legacy mcmod.info),
//! with a cache keyed by file name/size/mtime so rescans are cheap.
use crate::Core;
use crate::error::Result;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Dep {
    pub id: String,
    pub range: String,
    pub kind: String, // required|optional|incompatible|recommended
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ModMeta {
    pub id: String,
    pub name: String,
    pub version: String,
    pub loader: String,
    pub description: String,
    pub authors: Vec<String>,
    pub deps: Vec<Dep>,
    pub provides: Vec<String>,
    pub icon: Option<String>,
    pub mixins: Vec<String>,
    pub environment: String,
    pub extra_mods: Vec<ModMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModFile {
    pub file_name: String,
    pub size: u64,
    pub enabled: bool,
    pub sha1: String,
    pub modified: i64,
    pub meta: Option<ModMeta>,
}

fn lenient_json(bytes: &[u8]) -> Option<serde_json::Value> {
    if let Ok(v) = serde_json::from_slice(bytes) {
        return Some(v);
    }
    // Many mods ship raw newlines/tabs inside strings; outside strings they are whitespace.
    let cleaned: Vec<u8> = bytes.iter().map(|b| if matches!(b, b'\n' | b'\r' | b'\t') { b' ' } else { *b }).collect();
    let s = String::from_utf8_lossy(&cleaned);
    let s = s.trim_start_matches('\u{feff}');
    serde_json::from_str(s).ok()
}

fn str_list(v: &serde_json::Value) -> Vec<String> {
    match v {
        serde_json::Value::String(s) => vec![s.clone()],
        serde_json::Value::Array(a) => a
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.to_string()).or_else(|| x["name"].as_str().map(|s| s.to_string())).or_else(|| x["config"].as_str().map(|s| s.to_string())))
            .collect(),
        _ => vec![],
    }
}

fn range_str(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Array(a) => a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(" || "),
        _ => "*".into(),
    }
}

pub fn parse_fabric(bytes: &[u8]) -> Option<ModMeta> {
    let v = lenient_json(bytes)?;
    let id = v["id"].as_str()?.to_string();
    let mut deps = Vec::new();
    for (key, kind) in [("depends", "required"), ("recommends", "recommended"), ("suggests", "optional"), ("breaks", "incompatible"), ("conflicts", "optional")] {
        if let Some(obj) = v[key].as_object() {
            for (dep, r) in obj {
                deps.push(Dep { id: dep.clone(), range: range_str(r), kind: kind.into() });
            }
        }
    }
    let icon = match &v["icon"] {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Object(m) => m.iter().max_by_key(|(k, _)| k.parse::<u32>().unwrap_or(0)).and_then(|(_, v)| v.as_str().map(|s| s.to_string())),
        _ => None,
    };
    Some(ModMeta {
        name: v["name"].as_str().unwrap_or(&id).to_string(),
        version: v["version"].as_str().unwrap_or("").to_string(),
        loader: "fabric".into(),
        description: v["description"].as_str().unwrap_or("").to_string(),
        authors: str_list(&v["authors"]),
        deps,
        provides: str_list(&v["provides"]),
        icon,
        mixins: str_list(&v["mixins"]),
        environment: v["environment"].as_str().unwrap_or("*").to_string(),
        id,
        extra_mods: vec![],
    })
}

pub fn parse_quilt(bytes: &[u8]) -> Option<ModMeta> {
    let v = lenient_json(bytes)?;
    let ql = &v["quilt_loader"];
    let id = ql["id"].as_str()?.to_string();
    let mut deps = Vec::new();
    for (key, kind) in [("depends", "required"), ("breaks", "incompatible")] {
        for d in ql[key].as_array().into_iter().flatten() {
            match d {
                serde_json::Value::String(s) => deps.push(Dep { id: s.clone(), range: "*".into(), kind: kind.into() }),
                obj => {
                    if let Some(i) = obj["id"].as_str() {
                        let optional = obj["optional"].as_bool().unwrap_or(false);
                        deps.push(Dep {
                            id: i.to_string(),
                            range: range_str(&obj["versions"]),
                            kind: if kind == "required" && optional { "optional".into() } else { kind.into() },
                        });
                    }
                }
            }
        }
    }
    let md = &ql["metadata"];
    Some(ModMeta {
        name: md["name"].as_str().unwrap_or(&id).to_string(),
        version: ql["version"].as_str().unwrap_or("").to_string(),
        loader: "quilt".into(),
        description: md["description"].as_str().unwrap_or("").to_string(),
        authors: md["contributors"].as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default(),
        deps,
        provides: ql["provides"].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(|s| s.to_string()).or_else(|| p["id"].as_str().map(|s| s.to_string()))).collect(),
        icon: md["icon"].as_str().map(|s| s.to_string()),
        mixins: str_list(&v["mixin"]),
        environment: v["minecraft"]["environment"].as_str().unwrap_or("*").to_string(),
        id,
        extra_mods: vec![],
    })
}

pub fn parse_mods_toml(bytes: &[u8], neoforge: bool, manifest_version: Option<&str>) -> Option<ModMeta> {
    let text = String::from_utf8_lossy(bytes);
    let v: toml::Value = toml::from_str(&text).ok()?;
    let mods = v.get("mods")?.as_array()?;
    let mut metas: Vec<ModMeta> = Vec::new();
    for m in mods {
        let id = m.get("modId")?.as_str()?.to_string();
        let mut version = m.get("version").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if version.contains("${file.jarVersion}") {
            version = manifest_version.unwrap_or("").to_string();
        }
        let mut deps = Vec::new();
        if let Some(list) = v.get("dependencies").and_then(|d| d.get(&id)).and_then(|d| d.as_array()) {
            for d in list {
                let Some(dep_id) = d.get("modId").and_then(|x| x.as_str()) else { continue };
                let kind = match d.get("type").and_then(|x| x.as_str()).map(|s| s.to_ascii_lowercase()) {
                    Some(t) if t == "required" => "required",
                    Some(t) if t == "incompatible" => "incompatible",
                    Some(t) if t == "discouraged" => "optional",
                    Some(_) => "optional",
                    None => {
                        if d.get("mandatory").and_then(|x| x.as_bool()).unwrap_or(false) { "required" } else { "optional" }
                    }
                };
                deps.push(Dep {
                    id: dep_id.to_string(),
                    range: d.get("versionRange").and_then(|x| x.as_str()).unwrap_or("*").to_string(),
                    kind: kind.into(),
                });
            }
        }
        let mixins = v
            .get("mixins")
            .and_then(|x| x.as_array())
            .map(|a| a.iter().filter_map(|m| m.get("config").and_then(|c| c.as_str()).map(|s| s.to_string())).collect())
            .unwrap_or_default();
        metas.push(ModMeta {
            name: m.get("displayName").and_then(|x| x.as_str()).unwrap_or(&id).to_string(),
            version,
            loader: if neoforge { "neoforge".into() } else { "forge".into() },
            description: m.get("description").and_then(|x| x.as_str()).unwrap_or("").trim().to_string(),
            authors: m.get("authors").and_then(|x| x.as_str()).map(|s| s.split(',').map(|a| a.trim().to_string()).filter(|a| !a.is_empty()).collect()).unwrap_or_default(),
            deps,
            provides: vec![],
            icon: m.get("logoFile").and_then(|x| x.as_str()).or_else(|| v.get("logoFile").and_then(|x| x.as_str())).map(|s| s.to_string()),
            mixins,
            environment: "*".into(),
            id,
            extra_mods: vec![],
        });
    }
    let mut first = metas.first()?.clone();
    first.extra_mods = metas.into_iter().skip(1).collect();
    Some(first)
}

pub fn parse_mcmod_info(bytes: &[u8]) -> Option<ModMeta> {
    let v = lenient_json(bytes)?;
    let list = if v.is_array() { v } else { v["modList"].clone() };
    let m = list.as_array()?.first()?;
    let id = m["modid"].as_str()?.to_string();
    Some(ModMeta {
        name: m["name"].as_str().unwrap_or(&id).to_string(),
        version: m["version"].as_str().unwrap_or("").to_string(),
        loader: "forge".into(),
        description: m["description"].as_str().unwrap_or("").to_string(),
        authors: str_list(&m["authorList"]),
        deps: m["requiredMods"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|d| d.as_str())
            .map(|d| Dep { id: d.split('@').next().unwrap_or(d).to_string(), range: "*".into(), kind: "required".into() })
            .collect(),
        provides: vec![],
        icon: m["logoFile"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string()),
        mixins: vec![],
        environment: "*".into(),
        id,
        extra_mods: vec![],
    })
}

/// Read metadata from a mod jar. Returns None for jars without known metadata.
/// Nested (jar-in-jar) mods are read one level deep and recorded in `extra_mods`/`provides`.
pub fn read_jar(path: &Path) -> Option<ModMeta> {
    let file = std::fs::File::open(path).ok()?;
    let zip = zip::ZipArchive::new(std::io::BufReader::new(file)).ok()?;
    read_archive(zip, 0)
}

fn read_archive<R: std::io::Read + std::io::Seek>(mut zip: zip::ZipArchive<R>, depth: u32) -> Option<ModMeta> {
    let mut meta = read_archive_meta(&mut zip)?;
    if depth == 0 {
        let mut nested_paths: Vec<String> = Vec::new();
        if let Ok(mut e) = zip.by_name("fabric.mod.json") {
            let mut b = Vec::new();
            if e.read_to_end(&mut b).is_ok()
                && let Some(v) = lenient_json(&b)
            {
                nested_paths.extend(v["jars"].as_array().into_iter().flatten().filter_map(|j| j["file"].as_str().map(|s| s.to_string())));
            }
        }
        if let Ok(mut e) = zip.by_name("META-INF/jarjar/metadata.json") {
            let mut b = Vec::new();
            if e.read_to_end(&mut b).is_ok()
                && let Ok(v) = serde_json::from_slice::<serde_json::Value>(&b)
            {
                nested_paths.extend(v["jars"].as_array().into_iter().flatten().filter_map(|j| j["path"].as_str().map(|s| s.to_string())));
            }
        }
        if nested_paths.is_empty() {
            // Quilt and some Fabric mods bundle jars without listing them explicitly.
            nested_paths.extend(zip.file_names().filter(|n| n.starts_with("META-INF/jars/") && n.ends_with(".jar")).map(|s| s.to_string()));
        }
        nested_paths.sort();
        nested_paths.dedup();
        for np in nested_paths.into_iter().take(64) {
            let Ok(mut e) = zip.by_name(&np) else { continue };
            if e.size() > 32 * 1024 * 1024 {
                continue;
            }
            let mut b = Vec::new();
            if e.read_to_end(&mut b).is_err() {
                continue;
            }
            drop(e);
            if let Ok(inner) = zip::ZipArchive::new(std::io::Cursor::new(b))
                && let Some(m) = read_archive(inner, depth + 1)
            {
                meta.provides.push(m.id.clone());
                meta.provides.extend(m.provides.clone());
                meta.extra_mods.push(ModMeta { extra_mods: vec![], deps: vec![], ..m });
            }
        }
    }
    Some(meta)
}

fn read_archive_meta<R: std::io::Read + std::io::Seek>(zip: &mut zip::ZipArchive<R>) -> Option<ModMeta> {
    let mut read = |name: &str| -> Option<Vec<u8>> {
        let mut e = zip.by_name(name).ok()?;
        if e.size() > 4 * 1024 * 1024 {
            return None;
        }
        let mut b = Vec::new();
        e.read_to_end(&mut b).ok()?;
        Some(b)
    };
    if let Some(b) = read("quilt.mod.json")
        && let Some(m) = parse_quilt(&b)
    {
        return Some(m);
    }
    if let Some(b) = read("fabric.mod.json")
        && let Some(m) = parse_fabric(&b)
    {
        return Some(m);
    }
    let manifest_version = read("META-INF/MANIFEST.MF").and_then(|b| {
        String::from_utf8_lossy(&b).lines().find_map(|l| l.strip_prefix("Implementation-Version:").map(|s| s.trim().to_string()))
    });
    if let Some(b) = read("META-INF/neoforge.mods.toml")
        && let Some(m) = parse_mods_toml(&b, true, manifest_version.as_deref())
    {
        return Some(m);
    }
    if let Some(b) = read("META-INF/mods.toml")
        && let Some(m) = parse_mods_toml(&b, false, manifest_version.as_deref())
    {
        return Some(m);
    }
    if let Some(b) = read("mcmod.info") {
        return parse_mcmod_info(&b);
    }
    None
}

/// Icon of a mod as a data URL (PNG), if present.
pub fn icon_data_url(jar: &Path, icon: &str) -> Option<String> {
    use base64::Engine;
    let data = crate::fsutil::zip_read_entry(jar, icon.trim_start_matches('/')).ok()??;
    if data.len() > 2 * 1024 * 1024 {
        return None;
    }
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(data)))
}

#[derive(Serialize, Deserialize)]
struct Cached {
    sha1: String,
    meta: Option<ModMeta>,
}

/// Scan a mods folder (enabled `.jar` and disabled `.jar.disabled`).
pub fn scan_mods(core: &Core, dir: &Path) -> Result<Vec<ModFile>> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return Ok(out) };
    let mut fresh: BTreeMap<String, String> = BTreeMap::new();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let enabled = name.ends_with(".jar");
        if !(enabled || name.ends_with(".jar.disabled")) {
            continue;
        }
        let Ok(md) = e.metadata() else { continue };
        if !md.is_file() {
            continue;
        }
        let mtime = md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0);
        let base_name = name.trim_end_matches(".disabled");
        let key = format!("{}|{}|{}", base_name, md.len(), mtime);
        let cached: Option<Cached> = core
            .db
            .with(|c| {
                use rusqlite::OptionalExtension;
                c.query_row("SELECT json FROM mod_meta_cache WHERE sha1=?1", [&key], |r| r.get::<_, String>(0)).optional()
            })
            .ok()
            .flatten()
            .and_then(|j| serde_json::from_str(&j).ok());
        let (sha1, meta) = match cached {
            Some(c) => (c.sha1, c.meta),
            None => {
                let sha1 = crate::fsutil::sha1_file(&e.path()).unwrap_or_default();
                let meta = read_jar(&e.path());
                if let Ok(j) = serde_json::to_string(&Cached { sha1: sha1.clone(), meta: meta.clone() }) {
                    fresh.insert(key, j);
                }
                (sha1, meta)
            }
        };
        out.push(ModFile { file_name: name, size: md.len(), enabled, sha1, modified: mtime, meta });
    }
    if !fresh.is_empty() {
        let _ = core.db.with_tx(|tx| {
            for (k, j) in &fresh {
                tx.execute("INSERT OR REPLACE INTO mod_meta_cache(sha1,json) VALUES(?1,?2)", rusqlite::params![k, j])?;
            }
            Ok(())
        });
    }
    out.sort_by_key(|m| m.meta.as_ref().map(|x| x.name.to_lowercase()).unwrap_or_else(|| m.file_name.to_lowercase()));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fabric_with_raw_newlines() {
        let j = b"{\"schemaVersion\":1,\"id\":\"sodium\",\"version\":\"0.5.3\",\"name\":\"Sodium\",\"description\":\"line1\nline2\",\"depends\":{\"fabricloader\":\">=0.12\",\"minecraft\":[\"1.20\",\"1.20.1\"]},\"breaks\":{\"optifabric\":\"*\"},\"mixins\":[\"sodium.mixins.json\"],\"icon\":\"assets/sodium/icon.png\"}";
        let m = parse_fabric(j).unwrap();
        assert_eq!(m.id, "sodium");
        assert!(m.deps.iter().any(|d| d.id == "optifabric" && d.kind == "incompatible"));
        assert!(m.deps.iter().any(|d| d.id == "minecraft" && d.range == "1.20 || 1.20.1"));
        assert_eq!(m.mixins, vec!["sodium.mixins.json"]);
    }
    #[test]
    fn neoforge_toml() {
        let t = br#"
modLoader="javafml"
loaderVersion="[1,)"
license="MIT"
[[mods]]
modId="create"
version="${file.jarVersion}"
displayName="Create"
authors="simibubi, Others"
[[dependencies.create]]
modId="neoforge"
type="required"
versionRange="[21.1,)"
[[dependencies.create]]
modId="flywheel"
type="required"
versionRange="[1.0,)"
[[dependencies.create]]
modId="optifine"
type="incompatible"
versionRange="*"
"#;
        let m = parse_mods_toml(t, true, Some("6.0.0")).unwrap();
        assert_eq!(m.version, "6.0.0");
        assert_eq!(m.loader, "neoforge");
        assert_eq!(m.authors, vec!["simibubi", "Others"]);
        assert_eq!(m.deps.iter().filter(|d| d.kind == "required").count(), 2);
        assert!(m.deps.iter().any(|d| d.id == "optifine" && d.kind == "incompatible"));
    }
    #[test]
    fn forge_mandatory() {
        let t = br#"
[[mods]]
modId="jei"
version="15.2.0"
[[dependencies.jei]]
modId="forge"
mandatory=true
versionRange="[47,)"
"#;
        let m = parse_mods_toml(t, false, None).unwrap();
        assert_eq!(m.deps[0].kind, "required");
    }
}
