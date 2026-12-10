//! CurseForge API client (requires a user-supplied API key from console.curseforge.com,
//! stored in the keychain). Downloads respect authors' distribution settings.
use crate::Core;
use crate::download::DownloadSpec;
use crate::error::{Error, Result};
use crate::instance::{self, CreateInstance, Instance};
use crate::loaders::Loader;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const API: &str = "https://api.curseforge.com/v1";
pub const GAME_ID: u32 = 432;
pub const SECRET_KEY: &str = "curseforge-api-key";

pub fn class_id(kind: &str) -> Option<u32> {
    Some(match kind {
        "mod" => 6,
        "modpack" => 4471,
        "resourcepack" => 12,
        "world" => 17,
        "shader" => 6552,
        "datapack" => 6945,
        "plugin" => 5,
        _ => return None,
    })
}

pub fn kind_of_class(id: u32) -> &'static str {
    match id {
        6 => "mod",
        4471 => "modpack",
        12 => "resourcepack",
        17 => "world",
        6552 => "shader",
        6945 => "datapack",
        5 => "plugin",
        _ => "mod",
    }
}

pub fn loader_type(l: &str) -> Option<u32> {
    Some(match l {
        "forge" => 1,
        "fabric" => 4,
        "quilt" => 5,
        "neoforge" => 6,
        _ => return None,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CfMod {
    pub id: u64,
    pub name: String,
    pub slug: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub download_count: f64,
    #[serde(default)]
    pub authors: Vec<CfAuthor>,
    #[serde(default)]
    pub logo: Option<CfAsset>,
    #[serde(default)]
    pub screenshots: Vec<CfAsset>,
    #[serde(default)]
    pub categories: Vec<CfCategory>,
    #[serde(default)]
    pub class_id: Option<u32>,
    #[serde(default)]
    pub date_modified: String,
    #[serde(default)]
    pub links: CfLinks,
    #[serde(default)]
    pub latest_files_indexes: Vec<CfFileIndex>,
    #[serde(default)]
    pub allow_mod_distribution: Option<bool>,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CfLinks {
    #[serde(default)]
    pub website_url: Option<String>,
    #[serde(default)]
    pub wiki_url: Option<String>,
    #[serde(default)]
    pub issues_url: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CfAuthor {
    pub name: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CfAsset {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub thumbnail_url: String,
    pub url: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CfCategory {
    pub name: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CfFileIndex {
    pub game_version: String,
    #[serde(default)]
    pub mod_loader: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CfFile {
    pub id: u64,
    pub mod_id: u64,
    pub display_name: String,
    pub file_name: String,
    #[serde(default)]
    pub release_type: u32,
    #[serde(default)]
    pub file_date: String,
    #[serde(default)]
    pub file_length: u64,
    #[serde(default)]
    pub download_count: u64,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub hashes: Vec<CfHash>,
    #[serde(default)]
    pub dependencies: Vec<CfDependency>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CfHash {
    pub value: String,
    pub algo: u32, // 1 = sha1, 2 = md5
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CfDependency {
    pub mod_id: u64,
    pub relation_type: u32, // 3 = required, 2 = optional, 5 = incompatible, 1 = embedded
}

impl CfFile {
    pub fn sha1(&self) -> Option<String> {
        self.hashes.iter().find(|h| h.algo == 1).map(|h| h.value.clone())
    }
    pub fn loaders(&self) -> Vec<String> {
        self.game_versions
            .iter()
            .filter_map(|g| Loader::parse(g).filter(|l| *l != Loader::Vanilla).map(|l| l.as_str().to_string()))
            .collect()
    }
    pub fn mc_versions(&self) -> Vec<String> {
        self.game_versions.iter().filter(|g| g.chars().next().is_some_and(|c| c.is_ascii_digit())).cloned().collect()
    }
}

#[derive(Deserialize)]
struct Wrapped<T> {
    data: T,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pagination {
    pub index: u32,
    pub page_size: u32,
    pub total_count: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CfSearch {
    pub data: Vec<CfMod>,
    pub pagination: Pagination,
}

pub fn api_key(core: &Core) -> Result<String> {
    core.secrets
        .get(SECRET_KEY)?
        .filter(|k| !k.is_empty())
        .ok_or_else(|| Error::invalid("CurseForge needs an API key: add yours in Settings → Content sources"))
}

pub fn has_key(core: &Core) -> bool {
    api_key(core).is_ok()
}

async fn get<T: serde::de::DeserializeOwned>(core: &Core, path: &str, query: &[(&str, String)]) -> Result<T> {
    let key = api_key(core)?;
    let resp = core.http.get(format!("{API}{path}")).header("x-api-key", key).query(query).send().await?;
    if resp.status().as_u16() == 403 {
        return Err(Error::Auth("CurseForge rejected the API key".into()));
    }
    Ok(crate::net::check(resp).await?.json().await?)
}

pub async fn search(core: &Core, query: &str, kind: &str, mc: Option<&str>, loader: Option<&str>, sort: &str, offset: u32, limit: u32) -> Result<CfSearch> {
    let mut q: Vec<(&str, String)> = vec![
        ("gameId", GAME_ID.to_string()),
        ("searchFilter", query.to_string()),
        ("index", offset.to_string()),
        ("pageSize", limit.clamp(1, 50).to_string()),
        ("sortOrder", "desc".into()),
        (
            "sortField",
            match sort {
                "downloads" => "6",
                "updated" | "newest" => "3",
                "follows" => "2",
                _ => "2",
            }
            .into(),
        ),
    ];
    if let Some(c) = class_id(kind) {
        q.push(("classId", c.to_string()));
    }
    if let Some(v) = mc.filter(|s| !s.is_empty()) {
        q.push(("gameVersion", v.to_string()));
    }
    if let Some(l) = loader.and_then(loader_type)
        && matches!(kind, "mod" | "modpack")
    {
        q.push(("modLoaderType", l.to_string()));
    }
    get(core, "/mods/search", &q).await
}

pub async fn get_mod(core: &Core, id: u64) -> Result<CfMod> {
    Ok(get::<Wrapped<CfMod>>(core, &format!("/mods/{id}"), &[]).await?.data)
}

pub async fn description(core: &Core, id: u64) -> Result<String> {
    Ok(get::<Wrapped<String>>(core, &format!("/mods/{id}/description"), &[]).await?.data)
}

pub async fn files(core: &Core, id: u64, mc: Option<&str>, loader: Option<&str>) -> Result<Vec<CfFile>> {
    let mut q: Vec<(&str, String)> = vec![("pageSize", "50".into())];
    if let Some(v) = mc.filter(|s| !s.is_empty()) {
        q.push(("gameVersion", v.to_string()));
    }
    if let Some(l) = loader.and_then(loader_type) {
        q.push(("modLoaderType", l.to_string()));
    }
    Ok(get::<Wrapped<Vec<CfFile>>>(core, &format!("/mods/{id}/files"), &q).await?.data)
}

pub async fn files_by_ids(core: &Core, ids: &[u64]) -> Result<Vec<CfFile>> {
    let key = api_key(core)?;
    let mut out = Vec::new();
    for chunk in ids.chunks(500) {
        let resp = core.http.post(format!("{API}/mods/files")).header("x-api-key", &key).json(&serde_json::json!({"fileIds": chunk})).send().await?;
        out.extend(crate::net::check(resp).await?.json::<Wrapped<Vec<CfFile>>>().await?.data);
    }
    Ok(out)
}

/// Import a CurseForge modpack zip (manifest.json + overrides).
pub async fn import_modpack(core: &Core, archive: &Path, name_override: Option<String>) -> Result<Instance> {
    let manifest: serde_json::Value = serde_json::from_slice(&crate::fsutil::zip_read_entry(archive, "manifest.json")?.unwrap_or_default())?;
    if manifest["manifestType"].as_str() != Some("minecraftModpack") {
        return Err(Error::invalid("manifest.json is not a CurseForge modpack manifest"));
    }
    let mc = manifest["minecraft"]["version"].as_str().ok_or_else(|| Error::invalid("modpack has no Minecraft version"))?.to_string();
    let primary = manifest["minecraft"]["modLoaders"]
        .as_array()
        .and_then(|a| a.iter().find(|l| l["primary"].as_bool().unwrap_or(false)).or(a.first()))
        .and_then(|l| l["id"].as_str())
        .unwrap_or("");
    let (loader, lv) = match primary.split_once('-') {
        Some(("forge", v)) => (Loader::Forge, Some(format!("{mc}-{v}"))),
        Some(("neoforge", v)) => (Loader::NeoForge, Some(v.to_string())),
        Some(("fabric", v)) => (Loader::Fabric, Some(v.to_string())),
        Some(("quilt", v)) => (Loader::Quilt, Some(v.to_string())),
        _ => (Loader::Vanilla, None),
    };
    let ids: Vec<u64> = manifest["files"].as_array().into_iter().flatten().filter(|f| f["required"].as_bool().unwrap_or(true)).filter_map(|f| f["fileID"].as_u64()).collect();
    let files = if ids.is_empty() { vec![] } else { files_by_ids(core, &ids).await? };
    let name = name_override.or_else(|| manifest["name"].as_str().map(|s| s.to_string())).unwrap_or_else(|| "CurseForge pack".into());
    let mut inst = instance::create(core, CreateInstance { name, minecraft: mc, loader, loader_version: lv, icon: None, group: None })?;
    let gd = instance::game_dir(core, &inst.id)?;
    let mut specs = Vec::new();
    let mut blocked = Vec::new();
    for f in &files {
        crate::fsutil::safe_name(&f.file_name)?;
        match &f.download_url {
            Some(url) => {
                // Resource packs and shaders also appear in CF packs; route by extension.
                let sub = if f.file_name.ends_with(".zip") && !f.game_versions.iter().any(|g| Loader::parse(g).is_some()) { "resourcepacks" } else { "mods" };
                specs.push(DownloadSpec::new(url, gd.join(sub).join(&f.file_name)).sha1(f.sha1()).size(Some(f.file_length)));
            }
            None => blocked.push(f.display_name.clone()),
        }
    }
    core.downloads.run(&format!("Modpack {}", inst.name), "curseforge", specs).await?;
    let overrides = manifest["overrides"].as_str().unwrap_or("overrides");
    let a = archive.to_path_buf();
    let prefix = format!("{overrides}/");
    let g = gd.clone();
    tokio::task::spawn_blocking(move || crate::fsutil::unzip_safe(&a, &g, &prefix)).await??;
    inst.modpack = Some(crate::instance::ModpackLink {
        source: "curseforge".into(),
        project_id: manifest["projectID"].as_u64().map(|v| v.to_string()).unwrap_or_default(),
        version_id: String::new(),
        name: inst.name.clone(),
        version_name: manifest["version"].as_str().unwrap_or("").to_string(),
    });
    if !blocked.is_empty() {
        inst.notes = format!(
            "These files' authors disabled third-party downloads; download them manually from CurseForge into the mods folder:\n- {}",
            blocked.join("\n- ")
        );
    }
    instance::save(core, &inst)?;
    Ok(inst)
}
