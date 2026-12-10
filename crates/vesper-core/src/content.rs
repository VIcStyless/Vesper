//! Unified content layer over Modrinth and CurseForge: search, project pages, version lists,
//! dependency-resolving install plans, updates, per-instance content index, profiles, collections.
use crate::Core;
use crate::curseforge as cf;
use crate::db::now;
use crate::download::DownloadSpec;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance;
use crate::loaders::Loader;
use crate::modrinth as mr;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------------
// Unified models

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub source: String,
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub follows: u64,
    pub updated: String,
    pub categories: Vec<String>,
    pub game_versions: Vec<String>,
    pub kind: String,
    pub license: String,
    pub banner: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub source: String,
    #[serde(default)]
    pub query: String,
    pub kind: String,
    #[serde(default)]
    pub game_version: Option<String>,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub sort: String,
    #[serde(default)]
    pub offset: u32,
    #[serde(default)]
    pub limit: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<Hit>,
    pub total: u32,
    pub offset: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryItem {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetail {
    pub source: String,
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub body: String,
    pub body_format: String,
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub follows: u64,
    pub categories: Vec<String>,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub gallery: Vec<GalleryItem>,
    pub license: Option<String>,
    pub links: Vec<Link>,
    pub authors: Vec<String>,
    pub updated: String,
    pub published: String,
    pub kind: String,
    pub client_side: String,
    pub server_side: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionFileInfo {
    pub url: Option<String>,
    pub filename: String,
    pub sha1: Option<String>,
    pub size: u64,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepInfo {
    pub project_id: Option<String>,
    pub version_id: Option<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentVersion {
    pub source: String,
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub version_number: String,
    pub changelog: String,
    pub date: String,
    pub downloads: u64,
    pub loaders: Vec<String>,
    pub game_versions: Vec<String>,
    pub channel: String,
    pub files: Vec<VersionFileInfo>,
    pub dependencies: Vec<DepInfo>,
}

impl ContentVersion {
    pub fn primary(&self) -> Option<&VersionFileInfo> {
        self.files.iter().find(|f| f.primary).or_else(|| self.files.first())
    }
}

fn from_mr_version(v: mr::Version) -> ContentVersion {
    ContentVersion {
        source: "modrinth".into(),
        files: v
            .files
            .iter()
            .map(|f| VersionFileInfo { url: Some(f.url.clone()), filename: f.filename.clone(), sha1: f.hashes.get("sha1").cloned(), size: f.size, primary: f.primary })
            .collect(),
        dependencies: v
            .dependencies
            .iter()
            .map(|d| DepInfo { project_id: d.project_id.clone(), version_id: d.version_id.clone(), kind: d.dependency_type.clone() })
            .collect(),
        id: v.id,
        project_id: v.project_id,
        name: v.name,
        version_number: v.version_number,
        changelog: v.changelog.unwrap_or_default(),
        date: v.date_published,
        downloads: v.downloads,
        loaders: v.loaders,
        game_versions: v.game_versions,
        channel: v.version_type,
    }
}

fn from_cf_file(f: cf::CfFile) -> ContentVersion {
    ContentVersion {
        source: "curseforge".into(),
        id: f.id.to_string(),
        project_id: f.mod_id.to_string(),
        name: f.display_name.clone(),
        version_number: f.display_name.clone(),
        changelog: String::new(),
        date: f.file_date.clone(),
        downloads: f.download_count,
        loaders: f.loaders(),
        game_versions: f.mc_versions(),
        channel: match f.release_type {
            2 => "beta",
            3 => "alpha",
            _ => "release",
        }
        .into(),
        files: vec![VersionFileInfo { url: f.download_url.clone(), filename: f.file_name.clone(), sha1: f.sha1(), size: f.file_length, primary: true }],
        dependencies: f
            .dependencies
            .iter()
            .map(|d| DepInfo {
                project_id: Some(d.mod_id.to_string()),
                version_id: None,
                kind: match d.relation_type {
                    3 => "required",
                    5 => "incompatible",
                    1 => "embedded",
                    _ => "optional",
                }
                .into(),
            })
            .collect(),
    }
}

fn cf_id(id: &str) -> Result<u64> {
    id.parse().map_err(|_| Error::invalid("invalid CurseForge id"))
}

pub async fn search(core: &Core, q: &SearchQuery) -> Result<SearchResult> {
    let limit = if q.limit == 0 { 20 } else { q.limit };
    match q.source.as_str() {
        "modrinth" => {
            let r = mr::search(
                core,
                &mr::SearchParams {
                    query: &q.query,
                    project_type: &q.kind,
                    game_version: q.game_version.as_deref(),
                    loader: q.loader.as_deref(),
                    categories: &q.categories,
                    index: &q.sort,
                    offset: q.offset,
                    limit,
                },
            )
            .await?;
            Ok(SearchResult {
                total: r.total_hits,
                offset: r.offset,
                hits: r
                    .hits
                    .into_iter()
                    .map(|h| Hit {
                        source: "modrinth".into(),
                        id: h.project_id,
                        slug: h.slug,
                        title: h.title,
                        description: h.description,
                        author: h.author,
                        icon_url: h.icon_url.filter(|s| !s.is_empty()),
                        downloads: h.downloads,
                        follows: h.follows,
                        updated: h.date_modified,
                        categories: if h.display_categories.is_empty() { h.categories } else { h.display_categories },
                        game_versions: h.versions,
                        kind: h.project_type,
                        license: h.license,
                        banner: h.featured_gallery.or_else(|| h.gallery.first().cloned()),
                    })
                    .collect(),
            })
        }
        "curseforge" => {
            let r = cf::search(core, &q.query, &q.kind, q.game_version.as_deref(), q.loader.as_deref(), &q.sort, q.offset, limit).await?;
            Ok(SearchResult {
                total: r.pagination.total_count.min(10_000),
                offset: r.pagination.index,
                hits: r
                    .data
                    .into_iter()
                    .map(|m| Hit {
                        source: "curseforge".into(),
                        id: m.id.to_string(),
                        slug: m.slug,
                        title: m.name,
                        description: m.summary,
                        author: m.authors.first().map(|a| a.name.clone()).unwrap_or_default(),
                        icon_url: m.logo.as_ref().map(|l| l.thumbnail_url.clone()),
                        downloads: m.download_count as u64,
                        follows: 0,
                        updated: m.date_modified,
                        categories: m.categories.iter().map(|c| c.name.clone()).collect(),
                        game_versions: m.latest_files_indexes.iter().map(|i| i.game_version.clone()).collect::<std::collections::BTreeSet<_>>().into_iter().collect(),
                        kind: m.class_id.map(cf::kind_of_class).unwrap_or("mod").into(),
                        license: String::new(),
                        banner: m.screenshots.first().map(|s| s.thumbnail_url.clone()),
                    })
                    .collect(),
            })
        }
        other => Err(Error::invalid(format!("unknown content source {other}"))),
    }
}

pub async fn project(core: &Core, source: &str, id: &str) -> Result<ProjectDetail> {
    match source {
        "modrinth" => {
            let (p, team) = tokio::join!(mr::project(core, id), mr::team(core, id));
            let p = p?;
            let mut links = vec![Link { label: "Modrinth".into(), url: format!("https://modrinth.com/{}/{}", p.project_type, p.slug) }];
            for (label, u) in [("Source", &p.source_url), ("Issues", &p.issues_url), ("Wiki", &p.wiki_url), ("Discord", &p.discord_url)] {
                if let Some(u) = u.as_ref().filter(|u| u.starts_with("https://")) {
                    links.push(Link { label: label.into(), url: u.clone() });
                }
            }
            Ok(ProjectDetail {
                source: "modrinth".into(),
                id: p.id,
                slug: p.slug,
                title: p.title,
                description: p.description,
                body: p.body,
                body_format: "markdown".into(),
                icon_url: p.icon_url,
                downloads: p.downloads,
                follows: p.followers,
                categories: p.categories,
                game_versions: p.game_versions,
                loaders: p.loaders,
                gallery: p.gallery.into_iter().map(|g| GalleryItem { url: g.url, title: g.title, description: g.description }).collect(),
                license: p.license.map(|l| if l.name.is_empty() { l.id } else { l.name }),
                links,
                authors: team.unwrap_or_default().into_iter().map(|m| m.user.username).collect(),
                updated: p.updated,
                published: p.published,
                kind: p.project_type,
                client_side: p.client_side,
                server_side: p.server_side,
            })
        }
        "curseforge" => {
            let mid = cf_id(id)?;
            let (m, desc) = tokio::join!(cf::get_mod(core, mid), cf::description(core, mid));
            let m = m?;
            let mut links = Vec::new();
            for (label, u) in [("CurseForge", &m.links.website_url), ("Source", &m.links.source_url), ("Issues", &m.links.issues_url), ("Wiki", &m.links.wiki_url)] {
                if let Some(u) = u.as_ref().filter(|u| u.starts_with("https://")) {
                    links.push(Link { label: label.into(), url: u.clone() });
                }
            }
            Ok(ProjectDetail {
                source: "curseforge".into(),
                id: m.id.to_string(),
                slug: m.slug.clone(),
                title: m.name.clone(),
                description: m.summary.clone(),
                body: desc.unwrap_or_default(),
                body_format: "html".into(),
                icon_url: m.logo.as_ref().map(|l| l.url.clone()),
                downloads: m.download_count as u64,
                follows: 0,
                categories: m.categories.iter().map(|c| c.name.clone()).collect(),
                game_versions: m.latest_files_indexes.iter().map(|i| i.game_version.clone()).collect::<std::collections::BTreeSet<_>>().into_iter().collect(),
                loaders: vec![],
                gallery: m.screenshots.iter().map(|s| GalleryItem { url: s.url.clone(), title: Some(s.title.clone()), description: None }).collect(),
                license: None,
                links,
                authors: m.authors.iter().map(|a| a.name.clone()).collect(),
                updated: m.date_modified.clone(),
                published: String::new(),
                kind: m.class_id.map(cf::kind_of_class).unwrap_or("mod").into(),
                client_side: String::new(),
                server_side: String::new(),
            })
        }
        other => Err(Error::invalid(format!("unknown content source {other}"))),
    }
}

fn loader_filter(kind: &str, loader: Loader) -> Vec<String> {
    match (kind, loader) {
        ("mod" | "modpack", Loader::Quilt) => vec!["quilt".into(), "fabric".into()],
        ("mod" | "modpack", Loader::Vanilla) => vec![],
        ("mod" | "modpack", l) => vec![l.as_str().into()],
        _ => vec![],
    }
}

pub async fn versions(core: &Core, source: &str, id: &str, game_version: Option<&str>, loader: Option<&str>) -> Result<Vec<ContentVersion>> {
    match source {
        "modrinth" => {
            let loaders: Vec<String> = match loader.and_then(Loader::parse) {
                Some(l) => loader_filter("mod", l),
                None => vec![],
            };
            let gv: Vec<String> = game_version.filter(|s| !s.is_empty()).map(|s| vec![s.to_string()]).unwrap_or_default();
            Ok(mr::versions(core, id, &loaders, &gv).await?.into_iter().map(from_mr_version).collect())
        }
        "curseforge" => Ok(cf::files(core, cf_id(id)?, game_version, loader).await?.into_iter().map(from_cf_file).collect()),
        other => Err(Error::invalid(format!("unknown content source {other}"))),
    }
}

// ---------------------------------------------------------------------------
// Content index (which local file came from which project/version)

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexEntry {
    pub source: String,
    pub project_id: String,
    pub version_id: String,
    pub title: String,
    pub version_number: String,
    pub icon_url: Option<String>,
    pub installed_at: i64,
    #[serde(default)]
    pub sha1: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ContentIndex {
    pub files: BTreeMap<String, IndexEntry>,
}

fn index_path(core: &Core, inst: &str) -> Result<PathBuf> {
    Ok(instance::dir(core, inst)?.join("content.json"))
}

pub fn load_index(core: &Core, inst: &str) -> ContentIndex {
    index_path(core, inst).ok().and_then(|p| fsutil::read_json(&p).ok()).unwrap_or_default()
}

pub fn save_index(core: &Core, inst: &str, idx: &ContentIndex) -> Result<()> {
    fsutil::write_json(&index_path(core, inst)?, idx)
}

/// Folder for a content kind; "datapack@<world>" targets that world's datapacks folder.
pub fn resolve_folder(kind: &str) -> Result<String> {
    if let Some(world) = kind.strip_prefix("datapack@") {
        return Ok(format!("saves/{}/datapacks", fsutil::safe_name(world)?));
    }
    Ok(folder_for(kind)?.to_string())
}

pub fn folder_for(kind: &str) -> Result<&'static str> {
    Ok(match kind {
        "mod" => "mods",
        "resourcepack" => "resourcepacks",
        "shader" => "shaderpacks",
        "datapack" => "datapacks",
        _ => return Err(Error::invalid(format!("{kind} content cannot be installed into an instance folder"))),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentEntry {
    pub kind: String,
    pub file_name: String,
    pub rel_path: String,
    pub enabled: bool,
    pub size: u64,
    pub modified: i64,
    pub title: String,
    pub version: String,
    pub description: String,
    pub authors: Vec<String>,
    pub link: Option<IndexEntry>,
    pub meta: Option<crate::modmeta::ModMeta>,
    pub sha1: Option<String>,
}

fn pack_description(path: &Path) -> Option<String> {
    let bytes = if path.is_dir() {
        std::fs::read(path.join("pack.mcmeta")).ok()?
    } else {
        fsutil::zip_read_entry(path, "pack.mcmeta").ok()??
    };
    let v: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    let d = &v["pack"]["description"];
    Some(text_component_plain(d))
}

/// Flatten a Minecraft text component to plain text (strips § codes).
pub fn text_component_plain(v: &serde_json::Value) -> String {
    let raw = match v {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Array(a) => a.iter().map(text_component_plain).collect(),
        serde_json::Value::Object(o) => {
            let mut s = o.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string();
            if let Some(extra) = o.get("extra") {
                s.push_str(&text_component_plain(extra));
            }
            s
        }
        _ => String::new(),
    };
    let mut out = String::new();
    let mut skip = false;
    for c in raw.chars() {
        if skip {
            skip = false;
            continue;
        }
        if c == '§' {
            skip = true;
            continue;
        }
        out.push(c);
    }
    out
}

pub fn list(core: &Core, inst: &str, kind: &str) -> Result<Vec<ContentEntry>> {
    let gd = instance::game_dir(core, inst)?;
    let idx = load_index(core, inst);
    let folder = resolve_folder(kind)?;
    let kind = if kind.starts_with("datapack@") { "datapack" } else { kind };
    let mut out = Vec::new();
    if kind == "mod" {
        for m in crate::modmeta::scan_mods(core, &gd.join("mods"))? {
            let rel = format!("mods/{}", m.file_name.trim_end_matches(".disabled"));
            let link = idx.files.get(&rel).cloned();
            let (title, version, description, authors) = match (&m.meta, &link) {
                (Some(meta), _) => (meta.name.clone(), meta.version.clone(), meta.description.clone(), meta.authors.clone()),
                (None, Some(l)) => (l.title.clone(), l.version_number.clone(), String::new(), vec![]),
                _ => (m.file_name.clone(), String::new(), String::new(), vec![]),
            };
            out.push(ContentEntry {
                kind: "mod".into(),
                file_name: m.file_name.clone(),
                rel_path: format!("mods/{}", m.file_name),
                enabled: m.enabled,
                size: m.size,
                modified: m.modified,
                title,
                version,
                description,
                authors,
                link,
                meta: m.meta,
                sha1: Some(m.sha1),
            });
        }
        return Ok(out);
    }
    let dir = gd.join(&folder);
    let Ok(rd) = std::fs::read_dir(&dir) else { return Ok(out) };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.ends_with(".txt") {
            continue;
        }
        let Ok(md) = e.metadata() else { continue };
        let enabled = !name.ends_with(".disabled");
        let base = name.trim_end_matches(".disabled").to_string();
        let rel = format!("{folder}/{base}");
        let link = idx.files.get(&rel).cloned();
        let description = if kind == "resourcepack" || kind == "datapack" { pack_description(&e.path()).unwrap_or_default() } else { String::new() };
        out.push(ContentEntry {
            kind: kind.into(),
            file_name: name.clone(),
            rel_path: format!("{folder}/{name}"),
            enabled,
            size: if md.is_dir() { fsutil::dir_size(&e.path()) } else { md.len() },
            modified: md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0),
            title: link.as_ref().map(|l| l.title.clone()).unwrap_or_else(|| base.trim_end_matches(".zip").to_string()),
            version: link.as_ref().map(|l| l.version_number.clone()).unwrap_or_default(),
            description,
            authors: vec![],
            link,
            meta: None,
            sha1: None,
        });
    }
    out.sort_by_key(|e| e.title.to_lowercase());
    Ok(out)
}

fn content_path(core: &Core, inst: &str, rel: &str) -> Result<PathBuf> {
    let rel_p = fsutil::sanitize_relative(rel)?;
    let first = rel_p.components().next().map(|c| c.as_os_str().to_string_lossy().to_string()).unwrap_or_default();
    if !["mods", "resourcepacks", "shaderpacks", "datapacks", "saves"].contains(&first.as_str()) {
        return Err(Error::invalid("path is outside content folders"));
    }
    Ok(instance::game_dir(core, inst)?.join(rel_p))
}

pub fn set_enabled(core: &Core, inst: &str, rel: &str, enabled: bool) -> Result<String> {
    let p = content_path(core, inst, rel)?;
    if !p.exists() {
        return Err(Error::NotFound(rel.to_string()));
    }
    let name = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let is_disabled = name.ends_with(".disabled");
    let target = match (enabled, is_disabled) {
        (true, true) => p.with_file_name(name.trim_end_matches(".disabled")),
        (false, false) => p.with_file_name(format!("{name}.disabled")),
        _ => return Ok(rel.to_string()),
    };
    std::fs::rename(&p, &target)?;
    let new_rel = rel.rsplit_once('/').map(|(d, _)| format!("{d}/{}", target.file_name().unwrap_or_default().to_string_lossy())).unwrap_or_default();
    Ok(new_rel)
}

/// Remove content files (moved to the launcher trash so they can be recovered).
pub fn remove(core: &Core, inst: &str, rels: &[String]) -> Result<()> {
    let mut idx = load_index(core, inst);
    let trash = core.paths.trash().join(format!("content-{inst}-{}", now()));
    for rel in rels {
        let p = content_path(core, inst, rel)?;
        if !p.exists() {
            continue;
        }
        let dest = trash.join(fsutil::sanitize_relative(rel)?);
        if let Some(d) = dest.parent() {
            std::fs::create_dir_all(d)?;
        }
        std::fs::rename(&p, &dest).or_else(|_| {
            if p.is_dir() { fsutil::copy_dir(&p, &dest).and_then(|_| Ok(std::fs::remove_dir_all(&p)?)) } else { std::fs::copy(&p, &dest).map(|_| ()).and_then(|_| std::fs::remove_file(&p)).map_err(Into::into) }
        })?;
        idx.files.remove(rel.trim_end_matches(".disabled"));
    }
    save_index(core, inst, &idx)
}

/// Copy local files (drag & drop) into a content folder.
pub fn add_local(core: &Core, inst: &str, kind: &str, files: &[PathBuf]) -> Result<Vec<String>> {
    let dir = instance::game_dir(core, inst)?.join(resolve_folder(kind)?);
    let kind = if kind.starts_with("datapack@") { "datapack" } else { kind };
    std::fs::create_dir_all(&dir)?;
    let mut added = Vec::new();
    for f in files {
        let name = f.file_name().map(|s| s.to_string_lossy().to_string()).ok_or_else(|| Error::invalid("bad file"))?;
        fsutil::safe_name(&name)?;
        let ok = match kind {
            "mod" => name.ends_with(".jar"),
            _ => name.ends_with(".zip") || f.is_dir(),
        };
        if !ok {
            return Err(Error::invalid(format!("{name} is not a valid {kind} file")));
        }
        if f.is_dir() {
            fsutil::copy_dir(f, &dir.join(&name))?;
        } else {
            std::fs::copy(f, dir.join(&name))?;
        }
        added.push(name);
    }
    Ok(added)
}

/// Match unknown local files against Modrinth by hash and record their project links.
pub async fn identify(core: &Core, inst: &str) -> Result<usize> {
    let mut idx = load_index(core, inst);
    let gd = instance::game_dir(core, inst)?;
    let mut by_hash: HashMap<String, String> = HashMap::new();
    for kind in ["mod", "resourcepack", "shader"] {
        for e in list(core, inst, kind)? {
            let base_rel = e.rel_path.trim_end_matches(".disabled").to_string();
            if idx.files.contains_key(&base_rel) {
                continue;
            }
            let p = gd.join(&e.rel_path);
            if !p.is_file() {
                continue;
            }
            let sha = match e.sha1 {
                Some(s) => s,
                None => fsutil::sha1_file(&p)?,
            };
            by_hash.insert(sha, base_rel);
        }
    }
    if by_hash.is_empty() {
        return Ok(0);
    }
    let hashes: Vec<String> = by_hash.keys().cloned().collect();
    let found = mr::versions_by_hashes(core, &hashes).await?;
    let pids: Vec<String> = found.values().map(|v| v.project_id.clone()).collect::<HashSet<_>>().into_iter().collect();
    let projects: HashMap<String, mr::Project> = mr::projects(core, &pids).await?.into_iter().map(|p| (p.id.clone(), p)).collect();
    let mut n = 0;
    for (hash, v) in found {
        let Some(rel) = by_hash.get(&hash) else { continue };
        let p = projects.get(&v.project_id);
        idx.files.insert(
            rel.clone(),
            IndexEntry {
                source: "modrinth".into(),
                project_id: v.project_id.clone(),
                version_id: v.id.clone(),
                title: p.map(|p| p.title.clone()).unwrap_or_else(|| v.name.clone()),
                version_number: v.version_number.clone(),
                icon_url: p.and_then(|p| p.icon_url.clone()),
                installed_at: now(),
                sha1: Some(hash.clone()),
            },
        );
        n += 1;
    }
    save_index(core, inst, &idx)?;
    Ok(n)
}

// ---------------------------------------------------------------------------
// Install plans

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub source: String,
    pub project_id: String,
    pub version_id: String,
    pub title: String,
    pub icon_url: Option<String>,
    pub version_number: String,
    pub file_name: String,
    pub url: Option<String>,
    pub sha1: Option<String>,
    pub size: u64,
    pub folder: String,
    pub reason: String,
    pub replaces: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub instance_id: String,
    pub items: Vec<PlanItem>,
    pub warnings: Vec<String>,
    pub skipped: Vec<String>,
}

fn pick_version(mut vs: Vec<ContentVersion>) -> Option<ContentVersion> {
    // API order is newest first; prefer the newest release, then beta, then alpha.
    for ch in ["release", "beta", "alpha"] {
        if let Some(i) = vs.iter().position(|v| v.channel == ch) {
            return Some(vs.swap_remove(i));
        }
    }
    vs.into_iter().next()
}

async fn titles(core: &Core, source: &str, ids: &[String]) -> HashMap<String, (String, Option<String>)> {
    let mut out = HashMap::new();
    if source == "modrinth" {
        if let Ok(ps) = mr::projects(core, ids).await {
            for p in ps {
                out.insert(p.id.clone(), (p.title, p.icon_url));
            }
        }
    } else {
        for id in ids {
            if let Ok(n) = cf_id(id)
                && let Ok(m) = cf::get_mod(core, n).await
            {
                out.insert(id.clone(), (m.name, m.logo.map(|l| l.thumbnail_url)));
            }
        }
    }
    out
}

/// Build an install plan for a project (and its required dependencies) into an instance.
pub async fn plan_install(core: &Core, inst_id: &str, source: &str, project_id: &str, version_id: Option<&str>, kind: &str, world: Option<&str>) -> Result<Plan> {
    let inst = instance::load(core, inst_id)?;
    let idx = load_index(core, inst_id);
    let installed_projects: HashMap<String, String> = idx.files.iter().map(|(rel, e)| (e.project_id.clone(), rel.clone())).collect();
    let installed_mod_ids: HashSet<String> = if kind == "mod" {
        crate::modmeta::scan_mods(core, &instance::game_dir(core, inst_id)?.join("mods"))?
            .into_iter()
            .filter_map(|m| m.meta)
            .flat_map(|m| std::iter::once(m.id.clone()).chain(m.provides.clone()))
            .collect()
    } else {
        HashSet::new()
    };
    let folder = if kind == "datapack" {
        let w = world.ok_or_else(|| Error::invalid("choose a world for this data pack"))?;
        fsutil::safe_name(w)?;
        format!("saves/{w}/datapacks")
    } else {
        folder_for(kind)?.to_string()
    };
    let loader_str = inst.loader.as_str().to_string();
    let loader_opt = if kind == "mod" { Some(loader_str.as_str()) } else { None };
    let mut plan = Plan { instance_id: inst_id.into(), items: vec![], warnings: vec![], skipped: vec![] };
    let mut queue: VecDeque<(String, Option<String>, String)> = VecDeque::new();
    queue.push_back((project_id.to_string(), version_id.map(|s| s.to_string()), "requested".into()));
    let mut seen = HashSet::new();
    let mut versions_chosen: Vec<ContentVersion> = Vec::new();
    while let Some((pid, vid, reason)) = queue.pop_front() {
        if !seen.insert(pid.clone()) {
            continue;
        }
        if reason != "requested" && installed_projects.contains_key(&pid) {
            continue;
        }
        let version = match &vid {
            Some(v) if source == "modrinth" => from_mr_version(mr::version(core, v).await?),
            Some(v) => versions(core, source, &pid, Some(&inst.minecraft), loader_opt)
                .await?
                .into_iter()
                .find(|x| &x.id == v)
                .ok_or_else(|| Error::NotFound(format!("version {v}")))?,
            None => {
                let vs = versions(core, source, &pid, Some(&inst.minecraft), loader_opt).await?;
                match pick_version(vs) {
                    Some(v) => v,
                    None => {
                        if reason == "requested" {
                            return Err(Error::NotFound(format!(
                                "a version compatible with Minecraft {} {}",
                                inst.minecraft,
                                if kind == "mod" { format!("and {}", inst.loader.as_str()) } else { String::new() }
                            )));
                        }
                        plan.warnings.push(format!("No compatible version found for dependency {pid} ({reason})"));
                        continue;
                    }
                }
            }
        };
        if kind == "mod" && !version.loaders.is_empty() && !version.loaders.iter().any(|l| inst.loader.accepts(l)) {
            plan.warnings.push(format!("{} targets {} but this instance uses {}", version.name, version.loaders.join("/"), inst.loader.as_str()));
        }
        if !version.game_versions.is_empty() && !version.game_versions.contains(&inst.minecraft) {
            plan.warnings.push(format!("{} does not list Minecraft {} as supported", version.name, inst.minecraft));
        }
        for d in &version.dependencies {
            let Some(dpid) = d.project_id.clone() else { continue };
            match d.kind.as_str() {
                "required" => queue.push_back((dpid, d.version_id.clone(), format!("required by {}", version.name))),
                "incompatible" if installed_projects.contains_key(&dpid) => {
                    plan.warnings.push(format!("{} is incompatible with installed {}", version.name, installed_projects[&dpid]));
                }
                _ => {}
            }
        }
        versions_chosen.push(version.clone());
        let file = version.primary().ok_or_else(|| Error::invalid(format!("{} has no files", version.name)))?.clone();
        fsutil::safe_name(&file.filename)?;
        // Skip dependencies whose mod id is already present from a manual install.
        if reason != "requested" && kind == "mod" {
            let guess = file.filename.split(['-', '_', '.']).next().unwrap_or("").to_lowercase();
            if !guess.is_empty() && installed_mod_ids.contains(&guess) {
                plan.skipped.push(format!("{} (already present)", version.name));
                continue;
            }
        }
        plan.items.push(PlanItem {
            source: source.into(),
            project_id: version.project_id.clone(),
            version_id: version.id.clone(),
            title: version.name.clone(),
            icon_url: None,
            version_number: version.version_number.clone(),
            file_name: file.filename.clone(),
            url: file.url.clone(),
            sha1: file.sha1.clone(),
            size: file.size,
            folder: folder.clone(),
            reason,
            replaces: installed_projects.get(&version.project_id).cloned(),
        });
    }
    // Friendly titles and icons.
    let ids: Vec<String> = plan.items.iter().map(|i| i.project_id.clone()).collect();
    let t = titles(core, source, &ids).await;
    for i in plan.items.iter_mut() {
        if let Some((title, icon)) = t.get(&i.project_id) {
            i.title = title.clone();
            i.icon_url = icon.clone();
        }
        if i.url.is_none() {
            plan.warnings.push(format!("{}: the author does not allow third-party downloads; get it from the website", i.title));
        }
    }
    plan.items.retain(|i| i.url.is_some());
    Ok(plan)
}

/// Execute a plan: optional safety snapshot, verified downloads, old versions moved aside.
pub async fn apply_plan(core: &Core, plan: &Plan) -> Result<usize> {
    let inst = instance::load(core, &plan.instance_id)?;
    let gd = instance::game_dir(core, &plan.instance_id)?;
    let replacing = plan.items.iter().any(|i| i.replaces.is_some());
    if replacing && inst.backups.before_updates && core.settings().backup_before_updates {
        crate::automation::fire(core, crate::automation::Trigger::BeforeUpdate, Some(&inst.id)).await;
        crate::snapshot::create(core, &inst.id, "Before content update", "pre-update", false).await?;
    }
    let mut specs = Vec::new();
    for i in &plan.items {
        let folder = fsutil::sanitize_relative(&i.folder)?;
        fsutil::safe_name(&i.file_name)?;
        let url = i.url.clone().ok_or_else(|| Error::invalid("missing download URL"))?;
        if !url.starts_with("https://") {
            return Err(Error::invalid("refusing non-HTTPS download"));
        }
        specs.push(DownloadSpec::new(url, gd.join(&folder).join(&i.file_name)).sha1(i.sha1.clone()).size(Some(i.size)));
    }
    core.downloads.run(&format!("{} → {}", plan.items.first().map(|i| i.title.as_str()).unwrap_or("Content"), inst.name), &plan.items.first().map(|i| i.source.clone()).unwrap_or_default(), specs).await?;
    let mut idx = load_index(core, &plan.instance_id);
    let rollback = instance::dir(core, &plan.instance_id)?.join(".vesper").join("rollback");
    for i in &plan.items {
        let new_rel = format!("{}/{}", i.folder, i.file_name);
        if let Some(old) = &i.replaces
            && old != &new_rel
        {
            for candidate in [old.clone(), format!("{old}.disabled")] {
                let p = gd.join(fsutil::sanitize_relative(&candidate)?);
                if p.exists() {
                    std::fs::create_dir_all(&rollback)?;
                    let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
                    let _ = std::fs::rename(&p, rollback.join(format!("{}__{name}", i.project_id)));
                }
            }
            if let Some(prev) = idx.files.remove(old) {
                let _ = core.db.kv_set(&format!("rollback:{}:{}", plan.instance_id, i.project_id), &serde_json::to_string(&(old, prev)).unwrap_or_default());
            }
        }
        idx.files.insert(
            new_rel,
            IndexEntry {
                source: i.source.clone(),
                project_id: i.project_id.clone(),
                version_id: i.version_id.clone(),
                title: i.title.clone(),
                version_number: i.version_number.clone(),
                icon_url: i.icon_url.clone(),
                installed_at: now(),
                sha1: i.sha1.clone(),
            },
        );
    }
    save_index(core, &plan.instance_id, &idx)?;
    Ok(plan.items.len())
}

/// Restore the file that a content update replaced.
pub fn rollback(core: &Core, inst: &str, project_id: &str) -> Result<()> {
    let key = format!("rollback:{inst}:{project_id}");
    let raw = core.db.kv_get(&key)?.ok_or_else(|| Error::NotFound("no previous version recorded".into()))?;
    let (old_rel, prev): (String, IndexEntry) = serde_json::from_str(&raw)?;
    let gd = instance::game_dir(core, inst)?;
    let rb = instance::dir(core, inst)?.join(".vesper").join("rollback");
    let old_name = Path::new(&old_rel).file_name().unwrap_or_default().to_string_lossy().to_string();
    let stored = rb.join(format!("{project_id}__{old_name}"));
    if !stored.exists() {
        return Err(Error::NotFound("the previous file is no longer available".into()));
    }
    let mut idx = load_index(core, inst);
    if let Some((cur_rel, _)) = idx.files.iter().find(|(_, e)| e.project_id == project_id).map(|(r, e)| (r.clone(), e.clone())) {
        let p = gd.join(fsutil::sanitize_relative(&cur_rel)?);
        if p.exists() {
            let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
            std::fs::rename(&p, rb.join(format!("{project_id}__{name}")))?;
        }
        idx.files.remove(&cur_rel);
    }
    std::fs::rename(&stored, gd.join(fsutil::sanitize_relative(&old_rel)?))?;
    idx.files.insert(old_rel, prev);
    save_index(core, inst, &idx)?;
    core.db.kv_delete(&key)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Updates

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub rel_path: String,
    pub title: String,
    pub icon_url: Option<String>,
    pub current_version: String,
    pub latest: ContentVersion,
}

pub async fn check_updates(core: &Core, inst_id: &str) -> Result<Vec<UpdateInfo>> {
    let inst = instance::load(core, inst_id)?;
    let gd = instance::game_dir(core, inst_id)?;
    let idx = load_index(core, inst_id);
    let mut out = Vec::new();
    for kind in ["mod", "resourcepack", "shader"] {
        let entries = list(core, inst_id, kind)?;
        let mut by_hash: HashMap<String, ContentEntry> = HashMap::new();
        for e in entries {
            if e.link.as_ref().is_some_and(|l| l.source != "modrinth") {
                continue;
            }
            let p = gd.join(&e.rel_path);
            if !p.is_file() {
                continue;
            }
            let sha = match &e.sha1 {
                Some(s) => s.clone(),
                None => fsutil::sha1_file(&p)?,
            };
            by_hash.insert(sha, e);
        }
        if by_hash.is_empty() {
            continue;
        }
        let hashes: Vec<String> = by_hash.keys().cloned().collect();
        let loaders = loader_filter(kind, inst.loader);
        let updates = mr::updates_by_hashes(core, &hashes, &loaders, std::slice::from_ref(&inst.minecraft)).await?;
        let current = mr::versions_by_hashes(core, &hashes).await.unwrap_or_default();
        let pids: Vec<String> = updates.values().map(|v| v.project_id.clone()).collect::<HashSet<_>>().into_iter().collect();
        let meta: HashMap<String, mr::Project> = mr::projects(core, &pids).await.unwrap_or_default().into_iter().map(|p| (p.id.clone(), p)).collect();
        for (hash, latest) in updates {
            let Some(entry) = by_hash.get(&hash) else { continue };
            let cur_id = current.get(&hash).map(|v| v.id.clone());
            if cur_id.as_deref() == Some(latest.id.as_str()) || latest.files.iter().any(|f| f.hashes.get("sha1") == Some(&hash)) {
                continue;
            }
            let p = meta.get(&latest.project_id);
            out.push(UpdateInfo {
                rel_path: entry.rel_path.clone(),
                title: p.map(|p| p.title.clone()).unwrap_or_else(|| entry.title.clone()),
                icon_url: p.and_then(|p| p.icon_url.clone()),
                current_version: current.get(&hash).map(|v| v.version_number.clone()).unwrap_or_else(|| entry.version.clone()),
                latest: from_mr_version(latest),
            });
        }
    }
    let _ = idx;
    Ok(out)
}

/// Turn selected updates into a plan (each replaces the current file).
pub fn plan_updates(inst_id: &str, updates: &[UpdateInfo]) -> Result<Plan> {
    let mut plan = Plan { instance_id: inst_id.into(), items: vec![], warnings: vec![], skipped: vec![] };
    for u in updates {
        let file = u.latest.primary().ok_or_else(|| Error::invalid("update has no files"))?;
        let folder = u.rel_path.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_else(|| "mods".into());
        plan.items.push(PlanItem {
            source: u.latest.source.clone(),
            project_id: u.latest.project_id.clone(),
            version_id: u.latest.id.clone(),
            title: u.title.clone(),
            icon_url: u.icon_url.clone(),
            version_number: u.latest.version_number.clone(),
            file_name: file.filename.clone(),
            url: file.url.clone(),
            sha1: file.sha1.clone(),
            size: file.size,
            folder,
            reason: format!("update from {}", u.current_version),
            replaces: Some(u.rel_path.trim_end_matches(".disabled").to_string()),
        });
    }
    Ok(plan)
}

// ---------------------------------------------------------------------------
// Mod profiles (named enabled/disabled sets per instance)

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModProfile {
    pub name: String,
    pub enabled: Vec<String>,
    pub created_at: i64,
}

fn profiles_path(core: &Core, inst: &str) -> Result<PathBuf> {
    Ok(instance::dir(core, inst)?.join(".vesper").join("mod-profiles.json"))
}

pub fn list_profiles(core: &Core, inst: &str) -> Result<Vec<ModProfile>> {
    Ok(fsutil::read_json(&profiles_path(core, inst)?).unwrap_or_default())
}

pub fn save_profile(core: &Core, inst: &str, name: &str) -> Result<ModProfile> {
    if name.trim().is_empty() {
        return Err(Error::invalid("profile name required"));
    }
    let enabled = list(core, inst, "mod")?.into_iter().filter(|m| m.enabled).map(|m| m.file_name).collect();
    let p = ModProfile { name: name.trim().into(), enabled, created_at: now() };
    let mut all = list_profiles(core, inst)?;
    all.retain(|x| x.name != p.name);
    all.push(p.clone());
    fsutil::write_json(&profiles_path(core, inst)?, &all)?;
    Ok(p)
}

pub fn apply_profile(core: &Core, inst: &str, name: &str) -> Result<usize> {
    let p = list_profiles(core, inst)?.into_iter().find(|p| p.name == name).ok_or_else(|| Error::NotFound(format!("profile {name}")))?;
    let set: HashSet<String> = p.enabled.into_iter().collect();
    let mut changed = 0;
    for m in list(core, inst, "mod")? {
        let base = m.file_name.trim_end_matches(".disabled").to_string();
        let want = set.contains(&base);
        if want != m.enabled {
            set_enabled(core, inst, &m.rel_path, want)?;
            changed += 1;
        }
    }
    Ok(changed)
}

pub fn delete_profile(core: &Core, inst: &str, name: &str) -> Result<()> {
    let mut all = list_profiles(core, inst)?;
    all.retain(|x| x.name != name);
    fsutil::write_json(&profiles_path(core, inst)?, &all)
}

// ---------------------------------------------------------------------------
// Collections (global, reusable lists of projects)

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionItem {
    pub source: String,
    pub project_id: String,
    pub title: String,
    pub icon_url: Option<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub description: String,
    pub items: Vec<CollectionItem>,
    pub created_at: i64,
}

pub fn list_collections(core: &Core) -> Result<Vec<Collection>> {
    Ok(core.db.kv_get("collections")?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

pub fn save_collection(core: &Core, mut c: Collection) -> Result<Collection> {
    if c.name.trim().is_empty() {
        return Err(Error::invalid("collection name required"));
    }
    if c.id.is_empty() {
        c.id = uuid::Uuid::new_v4().to_string();
        c.created_at = now();
    }
    let mut all = list_collections(core)?;
    all.retain(|x| x.id != c.id);
    all.push(c.clone());
    core.db.kv_set("collections", &serde_json::to_string(&all)?)?;
    Ok(c)
}

pub fn delete_collection(core: &Core, id: &str) -> Result<()> {
    let mut all = list_collections(core)?;
    all.retain(|x| x.id != id);
    core.db.kv_set("collections", &serde_json::to_string(&all)?)
}

/// Plan installing every item of a collection into an instance (merged into one plan).
pub async fn plan_collection(core: &Core, inst: &str, collection_id: &str) -> Result<Plan> {
    let c = list_collections(core)?.into_iter().find(|c| c.id == collection_id).ok_or_else(|| Error::NotFound("collection".into()))?;
    let mut merged = Plan { instance_id: inst.into(), items: vec![], warnings: vec![], skipped: vec![] };
    let mut seen = HashSet::new();
    for item in c.items {
        match plan_install(core, inst, &item.source, &item.project_id, None, &item.kind, None).await {
            Ok(p) => {
                for i in p.items {
                    if seen.insert(i.project_id.clone()) {
                        merged.items.push(i);
                    }
                }
                merged.warnings.extend(p.warnings);
                merged.skipped.extend(p.skipped);
            }
            Err(e) => merged.warnings.push(format!("{}: {e}", item.title)),
        }
    }
    Ok(merged)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_components() {
        let v: serde_json::Value = serde_json::json!([{"text":"§aHello "},{"text":"World","extra":[{"text":"!"}]}]);
        assert_eq!(text_component_plain(&v), "Hello World!");
    }
    #[test]
    fn picks_release_first() {
        let mk = |id: &str, ch: &str| ContentVersion {
            source: "modrinth".into(),
            id: id.into(),
            project_id: "p".into(),
            name: id.into(),
            version_number: id.into(),
            changelog: String::new(),
            date: String::new(),
            downloads: 0,
            loaders: vec![],
            game_versions: vec![],
            channel: ch.into(),
            files: vec![],
            dependencies: vec![],
        };
        assert_eq!(pick_version(vec![mk("b", "beta"), mk("r", "release")]).unwrap().id, "r");
        assert_eq!(pick_version(vec![mk("a", "alpha"), mk("b", "beta")]).unwrap().id, "b");
    }
}
