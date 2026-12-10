//! Modpacks: Modrinth `.mrpack` import/export, installing packs from sources, safe updates
//! that preserve user changes, and the Modpack Studio (metadata, releases, compare, publish).
use crate::Core;
use crate::db::now;
use crate::download::DownloadSpec;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance::{self, CreateInstance, Instance, ModpackLink};
use crate::loaders::Loader;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use std::path::{Path, PathBuf};

const ALLOWED_HOSTS: &[&str] = &["cdn.modrinth.com", "github.com", "raw.githubusercontent.com", "gitlab.com"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MrIndex {
    pub format_version: u32,
    pub game: String,
    pub version_id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    pub files: Vec<MrFile>,
    pub dependencies: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MrFile {
    pub path: String,
    pub hashes: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<BTreeMap<String, String>>,
    pub downloads: Vec<String>,
    pub file_size: u64,
}

/// What a pack installed, so updates can tell pack files from user changes.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PackManifest {
    pub files: BTreeMap<String, String>,
    pub overrides: BTreeMap<String, String>,
}

fn pack_manifest_path(core: &Core, inst: &str) -> Result<PathBuf> {
    Ok(instance::dir(core, inst)?.join(".vesper").join("pack-manifest.json"))
}

fn url_allowed(u: &str) -> bool {
    url::Url::parse(u).ok().is_some_and(|p| p.scheme() == "https" && p.host_str().is_some_and(|h| ALLOWED_HOSTS.contains(&h)))
}

fn loader_from_deps(deps: &BTreeMap<String, String>) -> Result<(String, Loader, Option<String>)> {
    let mc = deps.get("minecraft").cloned().ok_or_else(|| Error::invalid("modpack does not declare a Minecraft version"))?;
    let (loader, lv) = if let Some(v) = deps.get("fabric-loader") {
        (Loader::Fabric, Some(v.clone()))
    } else if let Some(v) = deps.get("quilt-loader") {
        (Loader::Quilt, Some(v.clone()))
    } else if let Some(v) = deps.get("neoforge") {
        (Loader::NeoForge, Some(v.clone()))
    } else if let Some(v) = deps.get("forge") {
        (Loader::Forge, Some(if v.starts_with(&format!("{mc}-")) { v.clone() } else { format!("{mc}-{v}") }))
    } else {
        (Loader::Vanilla, None)
    };
    Ok((mc, loader, lv))
}

fn read_index(archive: &Path) -> Result<MrIndex> {
    let bytes = fsutil::zip_read_entry(archive, "modrinth.index.json")?.ok_or_else(|| Error::invalid("not a .mrpack (missing modrinth.index.json)"))?;
    let idx: MrIndex = serde_json::from_slice(&bytes)?;
    if idx.format_version != 1 || idx.game != "minecraft" {
        return Err(Error::invalid("unsupported .mrpack format"));
    }
    Ok(idx)
}

/// Download pack files into a game dir; returns (manifest of files, skipped notes).
async fn install_pack_files(core: &Core, idx: &MrIndex, gd: &Path, title: &str) -> Result<(BTreeMap<String, String>, Vec<String>)> {
    let mut specs = Vec::new();
    let mut files = BTreeMap::new();
    let mut skipped = Vec::new();
    for f in &idx.files {
        if f.env.as_ref().and_then(|e| e.get("client")).is_some_and(|c| c == "unsupported") {
            continue;
        }
        let rel = fsutil::sanitize_relative(&f.path)?;
        let urls: Vec<&String> = f.downloads.iter().filter(|u| url_allowed(u)).collect();
        if urls.is_empty() {
            skipped.push(format!("{} (download host not allowed)", f.path));
            continue;
        }
        let sha1 = f.hashes.get("sha1").cloned();
        let mut spec = DownloadSpec::new(urls[0].clone(), gd.join(&rel)).sha1(sha1.clone()).size(Some(f.file_size));
        spec.mirrors = urls[1..].iter().map(|s| s.to_string()).collect();
        specs.push(spec);
        files.insert(rel.to_string_lossy().replace('\\', "/"), sha1.unwrap_or_default());
    }
    core.downloads.run(title, "modrinth", specs).await?;
    Ok((files, skipped))
}

fn extract_overrides(archive: &Path, gd: &Path, skip_modified: Option<&BTreeMap<String, String>>) -> Result<BTreeMap<String, String>> {
    let file = std::fs::File::open(archive)?;
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
    let mut written = BTreeMap::new();
    for prefix in ["overrides/", "client-overrides/"] {
        for i in 0..zip.len() {
            let mut e = zip.by_index(i)?;
            let name = e.name().replace('\\', "/");
            let Some(rel) = name.strip_prefix(prefix) else { continue };
            if rel.is_empty() || e.is_dir() {
                continue;
            }
            let rel_p = fsutil::sanitize_relative(rel)?;
            let key = rel_p.to_string_lossy().replace('\\', "/");
            let out = gd.join(&rel_p);
            let mut buf = Vec::new();
            std::io::copy(&mut e, &mut buf)?;
            let new_hash = fsutil::sha1_bytes(&buf);
            // Preserve user edits: if the file exists and differs from what the previous
            // version of the pack installed, keep it and write the new one alongside.
            if let Some(prev) = skip_modified
                && out.exists()
            {
                let cur = fsutil::sha1_file(&out).unwrap_or_default();
                let user_changed = prev.get(&key).is_some_and(|h| *h != cur) || (!prev.contains_key(&key) && cur != new_hash);
                let protected = key == "options.txt" || key == "servers.dat" || key.starts_with("saves/");
                if (user_changed || protected) && cur != new_hash {
                    fsutil::atomic_write(&out.with_extension(format!("{}vesper-new", out.extension().map(|e| format!("{}.", e.to_string_lossy())).unwrap_or_default())), &buf)?;
                    written.insert(key, new_hash);
                    continue;
                }
            }
            fsutil::atomic_write(&out, &buf)?;
            written.insert(key, new_hash);
        }
    }
    Ok(written)
}

pub async fn import_mrpack(core: &Core, archive: &Path, name_override: Option<String>) -> Result<Instance> {
    import_mrpack_linked(core, archive, name_override, None).await
}

pub async fn import_mrpack_linked(core: &Core, archive: &Path, name_override: Option<String>, link: Option<ModpackLink>) -> Result<Instance> {
    let idx = read_index(archive)?;
    let (mc, loader, lv) = loader_from_deps(&idx.dependencies)?;
    let name = name_override.unwrap_or_else(|| idx.name.clone());
    let mut inst = instance::create(core, CreateInstance { name, minecraft: mc, loader, loader_version: lv, icon: Some("pack".into()), group: None })?;
    let gd = instance::game_dir(core, &inst.id)?;
    let result = async {
        let (files, skipped) = install_pack_files(core, &idx, &gd, &format!("Modpack {}", idx.name)).await?;
        let a = archive.to_path_buf();
        let g = gd.clone();
        let overrides = tokio::task::spawn_blocking(move || extract_overrides(&a, &g, None)).await??;
        fsutil::write_json(&pack_manifest_path(core, &inst.id)?, &PackManifest { files, overrides })?;
        Ok::<_, Error>(skipped)
    }
    .await;
    match result {
        Ok(skipped) => {
            inst.modpack = Some(link.unwrap_or(ModpackLink {
                source: "mrpack".into(),
                project_id: String::new(),
                version_id: String::new(),
                name: idx.name.clone(),
                version_name: idx.version_id.clone(),
            }));
            if let Some(s) = &idx.summary {
                inst.notes = s.clone();
            }
            if !skipped.is_empty() {
                inst.notes.push_str(&format!("\n\nSkipped files:\n- {}", skipped.join("\n- ")));
            }
            instance::save(core, &inst)?;
            // Record Modrinth links for installed files so updates/analysis know their origin.
            let _ = crate::content::identify(core, &inst.id).await;
            Ok(inst)
        }
        Err(e) => {
            // Leave no half-installed instance behind.
            let _ = std::fs::remove_dir_all(instance::dir(core, &inst.id)?);
            core.sink.emit(crate::events::Event::InstancesChanged { id: None });
            Err(e)
        }
    }
}

/// Install a modpack from Discover (Modrinth .mrpack or CurseForge zip) as a new instance.
pub async fn install_from_source(core: &Core, source: &str, project_id: &str, version_id: Option<&str>) -> Result<Instance> {
    let versions = crate::content::versions(core, source, project_id, None, None).await?;
    let v = match version_id {
        Some(id) => versions.into_iter().find(|v| v.id == id).ok_or_else(|| Error::NotFound("modpack version".into()))?,
        None => versions.into_iter().find(|v| v.channel == "release").ok_or_else(|| Error::NotFound("a release of this modpack".into()))?,
    };
    let file = v.primary().ok_or_else(|| Error::invalid("modpack version has no file"))?.clone();
    let url = file.url.clone().ok_or_else(|| Error::invalid("the author does not allow third-party downloads of this modpack"))?;
    fsutil::safe_name(&file.filename)?;
    let dest = core.paths.cache().join("modpacks").join(&file.filename);
    core.downloads.run(&format!("Modpack {}", v.name), source, vec![DownloadSpec::new(url, &dest).sha1(file.sha1.clone()).size(Some(file.size))]).await?;
    let project = crate::content::project(core, source, project_id).await.ok();
    let link = ModpackLink {
        source: source.into(),
        project_id: project_id.into(),
        version_id: v.id.clone(),
        name: project.as_ref().map(|p| p.title.clone()).unwrap_or_else(|| v.name.clone()),
        version_name: v.version_number.clone(),
    };
    let mut inst = if source == "modrinth" {
        import_mrpack_linked(core, &dest, project.as_ref().map(|p| p.title.clone()), Some(link)).await?
    } else {
        let mut i = crate::curseforge::import_modpack(core, &dest, project.as_ref().map(|p| p.title.clone())).await?;
        i.modpack = Some(link);
        instance::save(core, &i)?;
        i
    };
    // Show the modpack's own logo for the instance.
    if let Some(icon) = project.as_ref().and_then(|p| p.icon_url.clone()).filter(|u| u.starts_with("https://") && u.len() < 1024) {
        inst.icon = icon;
        instance::save(core, &inst)?;
    }
    let _ = std::fs::remove_file(&dest);
    Ok(inst)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackUpdateResult {
    pub added: usize,
    pub removed: usize,
    pub kept_user_files: usize,
    pub version_name: String,
}

/// Update a Modrinth-linked modpack instance to another version, preserving user data.
pub async fn update_pack(core: &Core, inst_id: &str, version_id: &str) -> Result<PackUpdateResult> {
    let mut inst = instance::load(core, inst_id)?;
    let link = inst.modpack.clone().filter(|l| l.source == "modrinth").ok_or_else(|| Error::invalid("this instance is not linked to a Modrinth modpack"))?;
    if core.games.is_running(inst_id) {
        return Err(Error::invalid("stop the game before updating the modpack"));
    }
    let v = crate::modrinth::version(core, version_id).await?;
    if v.project_id != link.project_id {
        return Err(Error::invalid("that version belongs to a different project"));
    }
    let file = v.primary_file().ok_or_else(|| Error::invalid("version has no file"))?;
    let dest = core.paths.cache().join("modpacks").join(fsutil::safe_name(&file.filename)?);
    core.downloads
        .run(&format!("Modpack update {}", v.version_number), "modrinth", vec![DownloadSpec::new(&file.url, &dest).sha1(file.hashes.get("sha1").cloned()).size(Some(file.size))])
        .await?;
    crate::snapshot::create(core, inst_id, &format!("Before updating to {}", v.version_number), "pre-update", false).await?;
    let idx = read_index(&dest)?;
    let old: PackManifest = fsutil::read_json(&pack_manifest_path(core, inst_id)?).unwrap_or_default();
    let gd = instance::game_dir(core, inst_id)?;
    // Remove files the old version installed that the new one no longer has (if unmodified).
    let new_paths: std::collections::HashSet<String> = idx.files.iter().map(|f| f.path.replace('\\', "/")).collect();
    let mut removed = 0;
    let mut kept = 0;
    for (path, hash) in &old.files {
        if new_paths.contains(path) {
            continue;
        }
        let p = gd.join(fsutil::sanitize_relative(path)?);
        if p.exists() {
            if fsutil::sha1_file(&p).ok().as_deref() == Some(hash.as_str()) {
                std::fs::remove_file(&p)?;
                removed += 1;
            } else {
                kept += 1;
            }
        }
    }
    let before = old.files.len();
    let (files, _skipped) = install_pack_files(core, &idx, &gd, &format!("Modpack {}", idx.name)).await?;
    let a = dest.clone();
    let g = gd.clone();
    let prev = old.overrides.clone();
    let overrides = tokio::task::spawn_blocking(move || extract_overrides(&a, &g, Some(&prev))).await??;
    let added = files.keys().filter(|k| !old.files.contains_key(*k)).count();
    fsutil::write_json(&pack_manifest_path(core, inst_id)?, &PackManifest { files, overrides })?;
    let (mc, loader, lv) = loader_from_deps(&idx.dependencies)?;
    if mc != inst.minecraft || loader != inst.loader || lv != inst.loader_version {
        inst.minecraft = mc;
        inst.loader = loader;
        inst.loader_version = lv;
        inst.version_id = None;
    }
    inst.modpack = Some(ModpackLink { version_id: v.id.clone(), version_name: v.version_number.clone(), ..link });
    instance::save(core, &inst)?;
    let _ = std::fs::remove_file(&dest);
    let _ = before;
    crate::notify::push(core, "update", "success", &format!("{} updated", inst.name), &format!("Now on {}", v.version_number), Some(format!("instance:{inst_id}")));
    Ok(PackUpdateResult { added, removed, kept_user_files: kept, version_name: v.version_number })
}

// ---------------------------------------------------------------------------
// Export

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub summary: Option<String>,
    /// Top-level folders/files of the game dir to include (e.g. mods, config, resourcepacks, options.txt).
    pub include: Vec<String>,
}

/// Export an instance as a `.mrpack`. Files known on Modrinth are referenced by URL;
/// everything else is embedded under overrides/.
pub async fn export_mrpack(core: &Core, inst_id: &str, dest: &Path, opts: &ExportOptions) -> Result<(usize, usize)> {
    let inst = instance::load(core, inst_id)?;
    let gd = instance::game_dir(core, inst_id)?;
    let mut candidates: Vec<(String, PathBuf)> = Vec::new();
    for inc in &opts.include {
        let rel = fsutil::sanitize_relative(inc)?;
        let p = gd.join(&rel);
        if p.is_file() {
            candidates.push((rel.to_string_lossy().replace('\\', "/"), p));
        } else if p.is_dir() {
            for e in walkdir::WalkDir::new(&p).follow_links(false).into_iter().flatten() {
                if e.file_type().is_file() {
                    let r = e.path().strip_prefix(&gd).map_err(|e| Error::other(e.to_string()))?.to_string_lossy().replace('\\', "/");
                    if !r.ends_with(".disabled") && !r.ends_with(".part") {
                        candidates.push((r, e.path().to_path_buf()));
                    }
                }
            }
        }
    }
    // Hash jars/zips and ask Modrinth which ones it hosts.
    let mut hashes: HashMap<String, (String, PathBuf)> = HashMap::new();
    for (rel, p) in &candidates {
        if rel.ends_with(".jar") || ((rel.starts_with("resourcepacks/") || rel.starts_with("shaderpacks/")) && rel.ends_with(".zip")) {
            hashes.insert(fsutil::sha1_file(p)?, (rel.clone(), p.clone()));
        }
    }
    let known = crate::modrinth::versions_by_hashes(core, &hashes.keys().cloned().collect::<Vec<_>>()).await.unwrap_or_default();
    let mut files = Vec::new();
    let mut referenced = std::collections::HashSet::new();
    for (hash, v) in &known {
        let Some((rel, p)) = hashes.get(hash) else { continue };
        let Some(f) = v.files.iter().find(|f| f.hashes.get("sha1") == Some(hash)) else { continue };
        let mut h = BTreeMap::new();
        h.insert("sha1".to_string(), hash.clone());
        h.insert("sha512".to_string(), f.hashes.get("sha512").cloned().unwrap_or_else(|| fsutil::sha512_file(p).unwrap_or_default()));
        files.push(MrFile { path: rel.clone(), hashes: h, env: None, downloads: vec![f.url.clone()], file_size: std::fs::metadata(p)?.len() });
        referenced.insert(rel.clone());
    }
    let mut deps = BTreeMap::new();
    deps.insert("minecraft".to_string(), inst.minecraft.clone());
    if let Some(lv) = &inst.loader_version {
        match inst.loader {
            Loader::Fabric => deps.insert("fabric-loader".into(), lv.clone()),
            Loader::Quilt => deps.insert("quilt-loader".into(), lv.clone()),
            Loader::NeoForge => deps.insert("neoforge".into(), lv.clone()),
            Loader::Forge => deps.insert("forge".into(), lv.split_once('-').map(|x| x.1.to_string()).unwrap_or(lv.clone())),
            Loader::Vanilla => None,
        };
    }
    let index = MrIndex { format_version: 1, game: "minecraft".into(), version_id: opts.version.clone(), name: opts.name.clone(), summary: opts.summary.clone(), files, dependencies: deps };
    let dest = dest.to_path_buf();
    let n_ref = referenced.len();
    let overrides: Vec<(String, PathBuf)> = candidates.into_iter().filter(|(r, _)| !referenced.contains(r)).collect();
    let n_over = overrides.len();
    tokio::task::spawn_blocking(move || -> Result<()> {
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p)?;
        }
        let f = std::fs::File::create(&dest)?;
        let mut z = zip::ZipWriter::new(std::io::BufWriter::new(f));
        let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
        z.start_file("modrinth.index.json", o)?;
        z.write_all(&serde_json::to_vec_pretty(&index)?)?;
        for (rel, p) in overrides {
            z.start_file(format!("overrides/{rel}"), o)?;
            std::io::copy(&mut std::fs::File::open(p)?, &mut z)?;
        }
        z.finish()?.flush()?;
        Ok(())
    })
    .await??;
    Ok((n_ref, n_over))
}

// ---------------------------------------------------------------------------
// Modpack Studio

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StudioRelease {
    pub version: String,
    pub changelog: String,
    pub created_at: i64,
    pub file: String,
    pub manifest: BTreeMap<String, String>,
    pub published_version_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StudioProject {
    pub name: String,
    pub summary: String,
    pub description: String,
    pub author: String,
    pub version: String,
    pub include: Vec<String>,
    pub modrinth_project_id: String,
    pub icon: Option<String>,
    pub releases: Vec<StudioRelease>,
}

impl Default for StudioProject {
    fn default() -> Self {
        Self {
            name: String::new(),
            summary: String::new(),
            description: String::new(),
            author: String::new(),
            version: "1.0.0".into(),
            include: vec!["mods".into(), "config".into(), "resourcepacks".into(), "shaderpacks".into(), "options.txt".into()],
            modrinth_project_id: String::new(),
            icon: None,
            releases: vec![],
        }
    }
}

fn studio_path(core: &Core, inst: &str) -> Result<PathBuf> {
    Ok(instance::dir(core, inst)?.join(".vesper").join("studio.json"))
}

pub fn studio_get(core: &Core, inst: &str) -> Result<StudioProject> {
    let mut p: StudioProject = fsutil::read_json(&studio_path(core, inst)?).unwrap_or_default();
    if p.name.is_empty() {
        p.name = instance::load(core, inst)?.name;
    }
    Ok(p)
}

pub fn studio_save(core: &Core, inst: &str, mut p: StudioProject) -> Result<StudioProject> {
    if p.name.trim().is_empty() {
        return Err(Error::invalid("pack name required"));
    }
    for i in &p.include {
        fsutil::sanitize_relative(i)?;
    }
    // Releases are append-only through studio_release.
    p.releases = studio_get(core, inst)?.releases;
    fsutil::write_json(&studio_path(core, inst)?, &p)?;
    Ok(p)
}

fn current_manifest(gd: &Path, include: &[String]) -> Result<BTreeMap<String, String>> {
    let mut m = BTreeMap::new();
    for inc in include {
        let p = gd.join(fsutil::sanitize_relative(inc)?);
        for e in walkdir::WalkDir::new(&p).follow_links(false).into_iter().flatten() {
            if e.file_type().is_file() {
                let r = e.path().strip_prefix(gd).map_err(|e| Error::other(e.to_string()))?.to_string_lossy().replace('\\', "/");
                if !r.ends_with(".disabled") {
                    m.insert(r, fsutil::sha1_file(e.path())?);
                }
            }
        }
    }
    Ok(m)
}

pub async fn studio_release(core: &Core, inst: &str, version: &str, changelog: &str) -> Result<StudioRelease> {
    let mut p = studio_get(core, inst)?;
    if version.trim().is_empty() || p.releases.iter().any(|r| r.version == version.trim()) {
        return Err(Error::invalid("choose a new, unique version number"));
    }
    fsutil::safe_name(version.trim())?;
    let gd = instance::game_dir(core, inst)?;
    let file_name = format!("{}-{}.mrpack", p.name.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>(), version.trim());
    let dest = core.paths.backups().join(fsutil::safe_name(inst)?).join("releases").join(&file_name);
    export_mrpack(core, inst, &dest, &ExportOptions { name: p.name.clone(), version: version.trim().into(), summary: Some(p.summary.clone()), include: p.include.clone() }).await?;
    let include = p.include.clone();
    let manifest = tokio::task::spawn_blocking(move || current_manifest(&gd, &include)).await??;
    let r = StudioRelease { version: version.trim().into(), changelog: changelog.into(), created_at: now(), file: dest.to_string_lossy().to_string(), manifest, published_version_id: None };
    p.version = r.version.clone();
    p.releases.push(r.clone());
    fsutil::write_json(&studio_path(core, inst)?, &p)?;
    Ok(r)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseDiff {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: Vec<String>,
}

/// Compare two releases, or a release with the working state (`b` = None).
pub async fn studio_compare(core: &Core, inst: &str, a: &str, b: Option<&str>) -> Result<ReleaseDiff> {
    let p = studio_get(core, inst)?;
    let ra = p.releases.iter().find(|r| r.version == a).ok_or_else(|| Error::NotFound(format!("release {a}")))?.manifest.clone();
    let rb = match b {
        Some(b) => p.releases.iter().find(|r| r.version == b).ok_or_else(|| Error::NotFound(format!("release {b}")))?.manifest.clone(),
        None => {
            let gd = instance::game_dir(core, inst)?;
            let inc = p.include.clone();
            tokio::task::spawn_blocking(move || current_manifest(&gd, &inc)).await??
        }
    };
    Ok(ReleaseDiff {
        added: rb.keys().filter(|k| !ra.contains_key(*k)).cloned().collect(),
        removed: ra.keys().filter(|k| !rb.contains_key(*k)).cloned().collect(),
        changed: ra.iter().filter(|(k, v)| rb.get(*k).is_some_and(|w| w != *v)).map(|(k, _)| k.clone()).collect(),
    })
}

pub const MODRINTH_TOKEN_KEY: &str = "modrinth-token";

pub async fn studio_publish(core: &Core, inst: &str, version: &str) -> Result<String> {
    let mut p = studio_get(core, inst)?;
    if p.modrinth_project_id.is_empty() {
        return Err(Error::invalid("set the Modrinth project ID of this pack first (create the project on modrinth.com)"));
    }
    let token = core.secrets.get(MODRINTH_TOKEN_KEY)?.ok_or_else(|| Error::invalid("add a Modrinth personal access token (CREATE_VERSION scope) in Settings → Content sources"))?;
    let i = instance::load(core, inst)?;
    let rel = p.releases.iter().find(|r| r.version == version).cloned().ok_or_else(|| Error::NotFound(format!("release {version}")))?;
    let loaders = if i.loader == Loader::Vanilla { vec!["minecraft".to_string()] } else { vec![i.loader.as_str().to_string()] };
    let v = crate::modrinth::publish_version(core, &token, &p.modrinth_project_id, &rel.version, &format!("{} {}", p.name, rel.version), &rel.changelog, std::slice::from_ref(&i.minecraft), &loaders, Path::new(&rel.file)).await?;
    if let Some(r) = p.releases.iter_mut().find(|r| r.version == version) {
        r.published_version_id = Some(v.id.clone());
    }
    fsutil::write_json(&studio_path(core, inst)?, &p)?;
    Ok(v.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hosts() {
        assert!(url_allowed("https://cdn.modrinth.com/data/x/y.jar"));
        assert!(!url_allowed("http://cdn.modrinth.com/data/x/y.jar"));
        assert!(!url_allowed("https://evil.example.com/x.jar"));
    }
    #[test]
    fn deps() {
        let mut d = BTreeMap::new();
        d.insert("minecraft".to_string(), "1.20.1".to_string());
        d.insert("forge".to_string(), "47.2.0".to_string());
        let (mc, l, v) = loader_from_deps(&d).unwrap();
        assert_eq!((mc.as_str(), l, v.as_deref()), ("1.20.1", Loader::Forge, Some("1.20.1-47.2.0")));
    }
}
