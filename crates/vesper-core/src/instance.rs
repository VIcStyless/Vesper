//! Isolated instances: each has its own game directory, version, loader, Java and settings.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::events::Event;
use crate::fsutil;
use crate::loaders::Loader;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const INSTANCE_FILE: &str = "instance.json";
pub const GAME_DIR: &str = "minecraft";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct JavaSettings {
    /// Explicit java binary; None = automatic selection.
    pub path: Option<String>,
    pub min_memory_mb: Option<u32>,
    pub max_memory_mb: Option<u32>,
    pub jvm_args: String,
    pub game_args: String,
    pub env: BTreeMap<String, String>,
    /// Optional wrapper command (e.g. gamemoderun, mangohud, prime-run).
    pub wrapper: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowSettings {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fullscreen: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BackupPolicy {
    pub before_launch: bool,
    pub before_updates: bool,
    pub interval_hours: u32,
    pub retention: u32,
    pub include_worlds: bool,
}
impl Default for BackupPolicy {
    fn default() -> Self {
        Self { before_launch: false, before_updates: true, interval_hours: 0, retention: 10, include_worlds: false }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackLink {
    pub source: String,
    pub project_id: String,
    pub version_id: String,
    pub name: String,
    pub version_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Instance {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub minecraft: String,
    pub loader: Loader,
    pub loader_version: Option<String>,
    /// Installed version id (loader profile id or vanilla id) once installed.
    pub version_id: Option<String>,
    pub group: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub archived: bool,
    pub created_at: i64,
    pub last_played: Option<i64>,
    pub java: JavaSettings,
    pub window: WindowSettings,
    pub performance_profile: Option<String>,
    pub modpack: Option<ModpackLink>,
    pub backups: BackupPolicy,
    pub notes: String,
    /// Computed fields (not persisted meaningfully).
    pub playtime_secs: i64,
}

impl Default for Instance {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            icon: "grass".into(),
            minecraft: String::new(),
            loader: Loader::Vanilla,
            loader_version: None,
            version_id: None,
            group: String::new(),
            tags: vec![],
            favorite: false,
            archived: false,
            created_at: 0,
            last_played: None,
            java: JavaSettings::default(),
            window: WindowSettings::default(),
            performance_profile: None,
            modpack: None,
            backups: BackupPolicy::default(),
            notes: String::new(),
            playtime_secs: 0,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInstance {
    pub name: String,
    pub minecraft: String,
    pub loader: Loader,
    pub loader_version: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
}

pub fn dir(core: &Core, id: &str) -> Result<PathBuf> {
    fsutil::safe_name(id)?;
    Ok(core.paths.instance(id))
}

pub fn game_dir(core: &Core, id: &str) -> Result<PathBuf> {
    Ok(dir(core, id)?.join(GAME_DIR))
}

fn slugify(name: &str) -> String {
    let mut s: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    while s.contains("--") {
        s = s.replace("--", "-");
    }
    let s = s.trim_matches('-').chars().take(40).collect::<String>();
    if s.is_empty() { "instance".into() } else { s }
}

fn unique_id(core: &Core, name: &str) -> String {
    let base = slugify(name);
    let mut id = base.clone();
    let mut n = 2;
    while core.paths.instance(&id).exists() {
        id = format!("{base}-{n}");
        n += 1;
    }
    id
}

pub fn load(core: &Core, id: &str) -> Result<Instance> {
    let d = dir(core, id)?;
    let path = d.join(INSTANCE_FILE);
    if !path.exists() {
        return Err(Error::NotFound(format!("instance {id}")));
    }
    let mut inst: Instance = fsutil::read_json(&path)?;
    inst.id = id.to_string();
    inst.playtime_secs = playtime(core, id).unwrap_or(0);
    Ok(inst)
}

pub fn save(core: &Core, inst: &Instance) -> Result<()> {
    validate(inst)?;
    let d = dir(core, &inst.id)?;
    std::fs::create_dir_all(d.join(GAME_DIR))?;
    fsutil::write_json(&d.join(INSTANCE_FILE), inst)?;
    core.sink.emit(Event::InstancesChanged { id: Some(inst.id.clone()) });
    Ok(())
}

fn validate(inst: &Instance) -> Result<()> {
    if inst.name.trim().is_empty() || inst.name.len() > 80 {
        return Err(Error::invalid("instance name must be 1–80 characters"));
    }
    // Icons are a built-in key, an https image (modpack logos) or "file:<name>" inside the instance folder.
    let icon_ok = if let Some(f) = inst.icon.strip_prefix("file:") {
        fsutil::safe_name(f).is_ok()
    } else if inst.icon.starts_with("https://") {
        inst.icon.len() < 1024 && !inst.icon.contains(['"', '\'', '<', '>', ' '])
    } else {
        inst.icon.len() <= 32 && inst.icon.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    };
    if !icon_ok {
        return Err(Error::invalid("invalid instance icon"));
    }
    fsutil::safe_name(&inst.minecraft)?;
    if let (Some(a), Some(b)) = (inst.java.min_memory_mb, inst.java.max_memory_mb)
        && a > b
    {
        return Err(Error::invalid("minimum memory cannot exceed maximum memory"));
    }
    if let Some(m) = inst.java.max_memory_mb
        && !(512..=262_144).contains(&m)
    {
        return Err(Error::invalid("maximum memory must be between 512 MB and 256 GB"));
    }
    for k in inst.java.env.keys() {
        if k.is_empty() || k.contains('=') || k.contains('\0') {
            return Err(Error::invalid(format!("invalid environment variable name {k:?}")));
        }
    }
    Ok(())
}

pub fn list(core: &Core) -> Result<Vec<Instance>> {
    let mut out = Vec::new();
    let totals = playtime_all(core).unwrap_or_default();
    for e in std::fs::read_dir(core.paths.instances())?.flatten() {
        let id = e.file_name().to_string_lossy().to_string();
        if id.starts_with('.') {
            continue;
        }
        let path = e.path().join(INSTANCE_FILE);
        match fsutil::read_json::<Instance>(&path) {
            Ok(mut i) => {
                i.id = id.clone();
                i.playtime_secs = totals.get(&id).copied().unwrap_or(0);
                out.push(i);
            }
            Err(err) => tracing::warn!("skipping unreadable instance {id}: {err}"),
        }
    }
    out.sort_by(|a, b| b.last_played.unwrap_or(b.created_at).cmp(&a.last_played.unwrap_or(a.created_at)));
    Ok(out)
}

pub fn create(core: &Core, req: CreateInstance) -> Result<Instance> {
    let id = unique_id(core, &req.name);
    let inst = Instance {
        id,
        name: req.name.trim().to_string(),
        icon: req.icon.unwrap_or_else(|| "grass".into()),
        minecraft: req.minecraft,
        loader: req.loader,
        loader_version: req.loader_version.filter(|v| !v.is_empty()),
        group: req.group.unwrap_or_default(),
        created_at: now(),
        ..Default::default()
    };
    if inst.loader != Loader::Vanilla && inst.loader_version.is_none() {
        return Err(Error::invalid("choose a loader version"));
    }
    save(core, &inst)?;
    for sub in ["mods", "resourcepacks", "shaderpacks", "saves", "screenshots", "config"] {
        std::fs::create_dir_all(game_dir(core, &inst.id)?.join(sub))?;
    }
    Ok(inst)
}

/// Install (or repair) the instance's version and loader. Returns the launchable version id.
pub async fn ensure_installed(core: &Core, inst: &mut Instance, full_verify: bool) -> Result<crate::minecraft::install::Installed> {
    let lv = inst.loader_version.clone().unwrap_or_default();
    let need_loader = match &inst.version_id {
        Some(v) => !core.paths.version_json(v).exists(),
        None => true,
    };
    if need_loader {
        let id = crate::loaders::install(core, inst.loader, &inst.minecraft, &lv).await?;
        inst.version_id = Some(id);
        save(core, inst)?;
    }
    let vid = inst.version_id.clone().unwrap_or_else(|| inst.minecraft.clone());
    crate::minecraft::install::install(core, &vid, &crate::minecraft::version::Features::new(), full_verify).await
}

/// Change Minecraft version or loader; the version is reinstalled on next launch.
pub fn switch_version(core: &Core, id: &str, minecraft: &str, loader: Loader, loader_version: Option<String>) -> Result<Instance> {
    let mut inst = load(core, id)?;
    inst.minecraft = minecraft.to_string();
    inst.loader = loader;
    inst.loader_version = loader_version.filter(|v| !v.is_empty());
    if loader != Loader::Vanilla && inst.loader_version.is_none() {
        return Err(Error::invalid("choose a loader version"));
    }
    inst.version_id = None;
    save(core, &inst)?;
    Ok(inst)
}

/// Use a PNG/JPEG/WebP image as the instance icon (copied into the instance folder).
pub fn set_icon_image(core: &Core, id: &str, src: &Path) -> Result<Instance> {
    let mut inst = load(core, id)?;
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["png", "jpg", "jpeg", "webp", "gif"].contains(&ext.as_str()) {
        return Err(Error::invalid("choose a PNG, JPEG, WebP or GIF image"));
    }
    if std::fs::metadata(src)?.len() > 4 * 1024 * 1024 {
        return Err(Error::invalid("icons are limited to 4 MB"));
    }
    let d = dir(core, id)?;
    for old in std::fs::read_dir(&d)?.flatten() {
        let n = old.file_name().to_string_lossy().to_string();
        if n.starts_with("icon.") {
            let _ = std::fs::remove_file(old.path());
        }
    }
    let name = format!("icon.{ext}");
    std::fs::copy(src, d.join(&name))?;
    // Bust webview caches when the image changes.
    inst.icon = format!("file:{name}");
    save(core, &inst)?;
    load(core, id)
}

pub fn delete(core: &Core, id: &str) -> Result<()> {
    if core.games.is_running(id) {
        return Err(Error::invalid("stop the game before deleting this instance"));
    }
    let d = dir(core, id)?;
    if !d.exists() {
        return Err(Error::NotFound(format!("instance {id}")));
    }
    // Move to trash so deletion is recoverable.
    let dest = core.paths.trash().join(format!("instance-{id}-{}", now()));
    std::fs::rename(&d, &dest).or_else(|_| fsutil::copy_dir(&d, &dest).and_then(|_| Ok(std::fs::remove_dir_all(&d)?)))?;
    core.sink.emit(Event::InstancesChanged { id: None });
    Ok(())
}

pub fn duplicate(core: &Core, id: &str, new_name: &str, include_worlds: bool) -> Result<Instance> {
    let src = load(core, id)?;
    let new_id = unique_id(core, new_name);
    let from = dir(core, id)?;
    let to = dir(core, &new_id)?;
    fsutil::copy_dir_filtered(&from, &to, &|rel| {
        let s = rel.to_string_lossy().replace('\\', "/");
        let base = format!("{GAME_DIR}/");
        !(s == format!("{base}logs") || s.starts_with(&format!("{base}logs/")) || s.starts_with(&format!("{base}crash-reports"))
            || (!include_worlds && (s == format!("{base}saves") || s.starts_with(&format!("{base}saves/")))))
    })?;
    let mut inst = src;
    inst.id = new_id;
    inst.name = new_name.trim().to_string();
    inst.created_at = now();
    inst.last_played = None;
    inst.favorite = false;
    save(core, &inst)?;
    Ok(inst)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    #[serde(default)]
    pub include_worlds: bool,
    #[serde(default)]
    pub include_screenshots: bool,
    #[serde(default)]
    pub include_logs: bool,
}

/// Export to a portable `.vesper.zip` (instance.json + game directory).
pub fn export(core: &Core, id: &str, dest: &Path, opts: &ExportOptions) -> Result<u64> {
    let inst = load(core, id)?;
    let d = dir(core, id)?;
    let keep = |rel: &Path| {
        let s = rel.to_string_lossy().replace('\\', "/");
        let g = |name: &str| s == format!("{GAME_DIR}/{name}") || s.starts_with(&format!("{GAME_DIR}/{name}/"));
        if g("saves") && !opts.include_worlds {
            return false;
        }
        if g("screenshots") && !opts.include_screenshots {
            return false;
        }
        if (g("logs") || g("crash-reports")) && !opts.include_logs {
            return false;
        }
        !s.ends_with(".part") && !g(".fabric") && !g("natives")
    };
    let _ = inst;
    fsutil::zip_dir(&d, dest, "", &keep)
}

/// Import a Vesper export, a Prism/MultiMC instance zip, or delegate modpack formats.
pub async fn import_archive(core: &Core, archive: &Path, name_override: Option<String>) -> Result<Instance> {
    if fsutil::zip_read_entry(archive, "modrinth.index.json")?.is_some() {
        return crate::modpack::import_mrpack(core, archive, name_override).await;
    }
    if fsutil::zip_read_entry(archive, "manifest.json")?.is_some() {
        return crate::curseforge::import_modpack(core, archive, name_override).await;
    }
    if let Some(bytes) = fsutil::zip_read_entry(archive, INSTANCE_FILE)? {
        let src: Instance = serde_json::from_slice(&bytes)?;
        let name = name_override.unwrap_or(src.name.clone());
        let id = unique_id(core, &name);
        let d = dir(core, &id)?;
        let tmp = core.paths.instances().join(format!(".import-{id}"));
        let a = archive.to_path_buf();
        let t = tmp.clone();
        tokio::task::spawn_blocking(move || fsutil::unzip_safe(&a, &t, "")).await??;
        std::fs::rename(&tmp, &d)?;
        let mut inst = src;
        inst.id = id;
        inst.name = name;
        inst.created_at = now();
        inst.last_played = None;
        inst.version_id = None;
        save(core, &inst)?;
        return Ok(inst);
    }
    import_prism_zip(core, archive, name_override).await
}

/// Prism Launcher / MultiMC exported instance (instance.cfg + mmc-pack.json, game in `.minecraft`).
async fn import_prism_zip(core: &Core, archive: &Path, name_override: Option<String>) -> Result<Instance> {
    let file = std::fs::File::open(archive)?;
    let zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
    let names: Vec<String> = zip.file_names().map(|s| s.to_string()).collect();
    let pack = names
        .iter()
        .find(|n| n.ends_with("mmc-pack.json") && n.matches('/').count() <= 1)
        .ok_or_else(|| Error::invalid("unrecognized archive: not a Vesper, Modrinth, CurseForge or Prism/MultiMC export"))?
        .clone();
    let prefix = pack.trim_end_matches("mmc-pack.json").to_string();
    let pack_json: serde_json::Value = serde_json::from_slice(&fsutil::zip_read_entry(archive, &pack)?.unwrap_or_default())?;
    let cfg = fsutil::zip_read_entry(archive, &format!("{prefix}instance.cfg"))?.map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let cfg_name = cfg.lines().find_map(|l| l.strip_prefix("name=")).map(|s| s.trim().to_string());
    let (mut mc, mut loader, mut lv) = (String::new(), Loader::Vanilla, None);
    for comp in pack_json["components"].as_array().into_iter().flatten() {
        let uid = comp["uid"].as_str().unwrap_or("");
        let ver = comp["version"].as_str().unwrap_or("").to_string();
        match uid {
            "net.minecraft" => mc = ver,
            "net.fabricmc.fabric-loader" => (loader, lv) = (Loader::Fabric, Some(ver)),
            "org.quiltmc.quilt-loader" => (loader, lv) = (Loader::Quilt, Some(ver)),
            "net.minecraftforge" => (loader, lv) = (Loader::Forge, Some(format!("{mc}-{ver}"))),
            "net.neoforged" => (loader, lv) = (Loader::NeoForge, Some(ver)),
            _ => {}
        }
    }
    if loader == Loader::Forge {
        lv = lv.map(|v| if v.starts_with('-') { format!("{mc}{v}") } else { v });
    }
    if mc.is_empty() {
        return Err(Error::invalid("Prism/MultiMC pack does not declare a Minecraft version"));
    }
    let name = name_override.or(cfg_name).unwrap_or_else(|| "Imported instance".into());
    let inst = create(core, CreateInstance { name, minecraft: mc, loader, loader_version: lv, icon: None, group: None })?;
    let gd = game_dir(core, &inst.id)?;
    let inner = names
        .iter()
        .find_map(|n| {
            for g in [".minecraft/", "minecraft/"] {
                let p = format!("{prefix}{g}");
                if n.starts_with(&p) {
                    return Some(p);
                }
            }
            None
        })
        .unwrap_or_else(|| format!("{prefix}.minecraft/"));
    let a = archive.to_path_buf();
    tokio::task::spawn_blocking(move || fsutil::unzip_safe(&a, &gd, &inner)).await??;
    Ok(inst)
}

// ---------------------------------------------------------------------------
// Playtime & sessions

pub fn playtime(core: &Core, id: &str) -> Result<i64> {
    core.db.with(|c| {
        c.query_row(
            "SELECT COALESCE(SUM(COALESCE(ended_at, started_at) - started_at),0) FROM sessions WHERE instance_id=?1",
            [id],
            |r| r.get(0),
        )
    })
}

pub fn playtime_all(core: &Core) -> Result<BTreeMap<String, i64>> {
    core.db.with(|c| {
        let mut st = c.prepare("SELECT instance_id, SUM(COALESCE(ended_at, started_at) - started_at) FROM sessions GROUP BY instance_id")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        rows.collect()
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayStats {
    pub total_secs: i64,
    pub sessions: i64,
    pub crashes: i64,
    pub per_day: Vec<(String, i64)>,
    pub per_instance: Vec<(String, i64)>,
}

pub fn stats(core: &Core, days: i64) -> Result<PlayStats> {
    let since = now() - days * 86400;
    core.db.with(|c| {
        let total_secs = c.query_row("SELECT COALESCE(SUM(COALESCE(ended_at,started_at)-started_at),0) FROM sessions", [], |r| r.get(0))?;
        let sessions = c.query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get(0))?;
        let crashes = c.query_row("SELECT COUNT(*) FROM sessions WHERE crashed=1", [], |r| r.get(0))?;
        let mut st = c.prepare(
            "SELECT date(started_at,'unixepoch','localtime') d, SUM(COALESCE(ended_at,started_at)-started_at) FROM sessions WHERE started_at>=?1 GROUP BY d ORDER BY d",
        )?;
        let per_day = st.query_map([since], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut st = c.prepare(
            "SELECT instance_id, SUM(COALESCE(ended_at,started_at)-started_at) s FROM sessions GROUP BY instance_id ORDER BY s DESC LIMIT 10",
        )?;
        let per_instance = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(PlayStats { total_secs, sessions, crashes, per_day, per_instance })
    })
}

// ---------------------------------------------------------------------------
// Comparison

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceDiff {
    pub fields: Vec<(String, String, String)>,
    pub only_a: Vec<String>,
    pub only_b: Vec<String>,
    pub different_versions: Vec<(String, String, String)>,
}

pub fn compare(core: &Core, a: &str, b: &str) -> Result<InstanceDiff> {
    let ia = load(core, a)?;
    let ib = load(core, b)?;
    let mut fields = Vec::new();
    let mut f = |name: &str, x: String, y: String| {
        if x != y {
            fields.push((name.to_string(), x, y));
        }
    };
    f("Minecraft", ia.minecraft.clone(), ib.minecraft.clone());
    f("Loader", ia.loader.as_str().into(), ib.loader.as_str().into());
    f("Loader version", ia.loader_version.clone().unwrap_or_default(), ib.loader_version.clone().unwrap_or_default());
    f("Max memory", format!("{:?}", ia.java.max_memory_mb), format!("{:?}", ib.java.max_memory_mb));
    f("JVM arguments", ia.java.jvm_args.clone(), ib.java.jvm_args.clone());
    f("Java", ia.java.path.clone().unwrap_or("auto".into()), ib.java.path.clone().unwrap_or("auto".into()));
    let ma = crate::modmeta::scan_mods(core, &game_dir(core, a)?.join("mods"))?;
    let mb = crate::modmeta::scan_mods(core, &game_dir(core, b)?.join("mods"))?;
    let key = |m: &crate::modmeta::ModFile| m.meta.as_ref().map(|x| x.id.clone()).unwrap_or_else(|| m.file_name.clone());
    let map_a: BTreeMap<String, String> = ma.iter().map(|m| (key(m), m.meta.as_ref().map(|x| x.version.clone()).unwrap_or_default())).collect();
    let map_b: BTreeMap<String, String> = mb.iter().map(|m| (key(m), m.meta.as_ref().map(|x| x.version.clone()).unwrap_or_default())).collect();
    let only_a = map_a.keys().filter(|k| !map_b.contains_key(*k)).cloned().collect();
    let only_b = map_b.keys().filter(|k| !map_a.contains_key(*k)).cloned().collect();
    let different_versions = map_a
        .iter()
        .filter_map(|(k, v)| map_b.get(k).filter(|v2| *v2 != v).map(|v2| (k.clone(), v.clone(), v2.clone())))
        .collect();
    Ok(InstanceDiff { fields, only_a, only_b, different_versions })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn slugs() {
        assert_eq!(slugify("My Survival World!"), "my-survival-world");
        assert_eq!(slugify("***"), "instance");
    }
}
