//! World manager: metadata from level.dat (NBT), backups, import/export, duplicate,
//! rename, delete (to trash) and transfer between instances.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance;
use fastnbt::Value;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo {
    pub folder: String,
    pub name: String,
    pub version: Option<String>,
    pub last_played: Option<i64>,
    pub game_mode: Option<String>,
    pub hardcore: bool,
    pub cheats: bool,
    pub size: u64,
    pub icon: Option<String>,
    pub playtime_secs: Option<i64>,
    pub data_version: Option<i32>,
    pub seed: Option<i64>,
}

fn read_level(path: &Path) -> Result<Value> {
    let mut data = Vec::new();
    let f = std::fs::File::open(path)?;
    flate2::read::GzDecoder::new(f).read_to_end(&mut data)?;
    Ok(fastnbt::from_bytes(&data)?)
}

fn write_level(path: &Path, v: &Value) -> Result<()> {
    let raw = fastnbt::to_bytes(v)?;
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    enc.write_all(&raw)?;
    let gz = enc.finish()?;
    // Keep Minecraft's convention of a level.dat_old backup.
    let _ = std::fs::copy(path, path.with_file_name("level.dat_old"));
    fsutil::atomic_write(path, &gz)
}

fn compound<'a>(v: &'a Value, key: &str) -> Option<&'a HashMap<String, Value>> {
    match v {
        Value::Compound(m) => match m.get(key) {
            Some(Value::Compound(c)) => Some(c),
            _ => None,
        },
        _ => None,
    }
}

fn as_i64(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Long(x) => Some(*x),
        Value::Int(x) => Some(*x as i64),
        Value::Short(x) => Some(*x as i64),
        Value::Byte(x) => Some(*x as i64),
        _ => None,
    }
}

fn as_str(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        _ => None,
    }
}

fn playtime_from_stats(world: &Path) -> Option<i64> {
    let rd = std::fs::read_dir(world.join("stats")).ok()?;
    let mut ticks = 0i64;
    for e in rd.flatten() {
        let Ok(s) = std::fs::read_to_string(e.path()) else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) else { continue };
        let custom = &v["stats"]["minecraft:custom"];
        ticks += custom["minecraft:play_time"].as_i64().or_else(|| custom["minecraft:play_one_minute"].as_i64()).unwrap_or(0);
    }
    if ticks > 0 { Some(ticks / 20) } else { None }
}

pub fn info(world: &Path, with_size: bool) -> Option<WorldInfo> {
    let level = world.join("level.dat");
    if !level.exists() {
        return None;
    }
    let folder = world.file_name()?.to_string_lossy().to_string();
    let root = read_level(&level).ok();
    let data = root.as_ref().and_then(|r| compound(r, "Data"));
    let icon = std::fs::read(world.join("icon.png")).ok().filter(|b| b.len() < 1_000_000).map(|b| {
        use base64::Engine;
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b))
    });
    let game_mode = data.and_then(|d| as_i64(d.get("GameType"))).map(|g| {
        match g {
            0 => "survival",
            1 => "creative",
            2 => "adventure",
            3 => "spectator",
            _ => "unknown",
        }
        .to_string()
    });
    let seed = data.and_then(|d| as_i64(d.get("RandomSeed")).or_else(|| match d.get("WorldGenSettings") {
        Some(Value::Compound(w)) => as_i64(w.get("seed")),
        _ => None,
    }));
    Some(WorldInfo {
        name: data.and_then(|d| as_str(d.get("LevelName"))).unwrap_or_else(|| folder.clone()),
        version: data.and_then(|d| match d.get("Version") {
            Some(Value::Compound(v)) => as_str(v.get("Name")),
            _ => None,
        }),
        last_played: data.and_then(|d| as_i64(d.get("LastPlayed"))).map(|ms| ms / 1000),
        hardcore: data.and_then(|d| as_i64(d.get("hardcore"))).unwrap_or(0) != 0,
        cheats: data.and_then(|d| as_i64(d.get("allowCommands"))).unwrap_or(0) != 0,
        data_version: data.and_then(|d| as_i64(d.get("DataVersion"))).map(|v| v as i32),
        game_mode,
        size: if with_size { fsutil::dir_size(world) } else { 0 },
        icon,
        playtime_secs: playtime_from_stats(world),
        seed,
        folder,
    })
}

fn saves(core: &Core, inst: &str) -> Result<PathBuf> {
    Ok(instance::game_dir(core, inst)?.join("saves"))
}

fn world_dir(core: &Core, inst: &str, folder: &str) -> Result<PathBuf> {
    let p = saves(core, inst)?.join(fsutil::safe_name(folder)?);
    if !p.join("level.dat").exists() {
        return Err(Error::NotFound(format!("world {folder}")));
    }
    Ok(p)
}

pub fn list(core: &Core, inst: &str) -> Result<Vec<WorldInfo>> {
    let dir = saves(core, inst)?;
    let mut out: Vec<WorldInfo> = std::fs::read_dir(&dir).into_iter().flatten().flatten().filter_map(|e| info(&e.path(), true)).collect();
    out.sort_by(|a, b| b.last_played.cmp(&a.last_played));
    Ok(out)
}

pub fn rename(core: &Core, inst: &str, folder: &str, new_name: &str) -> Result<()> {
    let name = new_name.trim();
    if name.is_empty() || name.len() > 100 {
        return Err(Error::invalid("world name must be 1–100 characters"));
    }
    let w = world_dir(core, inst, folder)?;
    let level = w.join("level.dat");
    let mut root = read_level(&level)?;
    if let Value::Compound(m) = &mut root
        && let Some(Value::Compound(d)) = m.get_mut("Data")
    {
        d.insert("LevelName".into(), Value::String(name.into()));
    } else {
        return Err(Error::invalid("level.dat has no Data compound"));
    }
    write_level(&level, &root)
}

fn unique_folder(dir: &Path, base: &str) -> String {
    let base = base.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c }).collect::<String>();
    let mut name = base.clone();
    let mut n = 2;
    while dir.join(&name).exists() {
        name = format!("{base} ({n})");
        n += 1;
    }
    name
}

pub fn duplicate(core: &Core, inst: &str, folder: &str) -> Result<String> {
    let w = world_dir(core, inst, folder)?;
    let dir = saves(core, inst)?;
    let new = unique_folder(&dir, &format!("{folder} copy"));
    fsutil::copy_dir_filtered(&w, &dir.join(&new), &|rel| rel.file_name().is_none_or(|n| n != "session.lock"))?;
    let old_name = info(&w, false).map(|i| i.name).unwrap_or_else(|| folder.into());
    rename(core, inst, &new, &format!("{old_name} (copy)"))?;
    Ok(new)
}

pub fn delete(core: &Core, inst: &str, folder: &str) -> Result<()> {
    if core.games.is_running(inst) {
        return Err(Error::invalid("stop the game before deleting worlds"));
    }
    let w = world_dir(core, inst, folder)?;
    let dest = core.paths.trash().join(format!("world-{inst}-{folder}-{}", now()));
    std::fs::rename(&w, &dest).or_else(|_| fsutil::copy_dir(&w, &dest).and_then(|_| Ok(std::fs::remove_dir_all(&w)?)))?;
    Ok(())
}

fn backup_dir(core: &Core, inst: &str) -> Result<PathBuf> {
    Ok(core.paths.backups().join(fsutil::safe_name(inst)?).join("worlds"))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldBackup {
    pub file: String,
    pub folder: String,
    pub created_at: i64,
    pub size: u64,
}

pub async fn backup(core: &Core, inst: &str, folder: &str) -> Result<WorldBackup> {
    let w = world_dir(core, inst, folder)?;
    let dir = backup_dir(core, inst)?;
    let file = format!("{folder}__{}.zip", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    let dest = dir.join(&file);
    let prefix = format!("{folder}/");
    let d2 = dest.clone();
    tokio::task::spawn_blocking(move || fsutil::zip_dir(&w, &d2, &prefix, &|rel| rel.file_name().is_none_or(|n| n != "session.lock"))).await??;
    crate::notify::push(core, "backup", "success", "World backed up", folder, Some(format!("instance:{inst}")));
    Ok(WorldBackup { size: std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0), file, folder: folder.into(), created_at: now() })
}

pub fn list_backups(core: &Core, inst: &str) -> Result<Vec<WorldBackup>> {
    let dir = backup_dir(core, inst)?;
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        let file = e.file_name().to_string_lossy().to_string();
        let Some((folder, _)) = file.rsplit_once("__") else { continue };
        let md = e.metadata().ok();
        out.push(WorldBackup {
            folder: folder.into(),
            created_at: md.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0),
            size: md.map(|m| m.len()).unwrap_or(0),
            file,
        });
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

pub async fn restore_backup(core: &Core, inst: &str, file: &str) -> Result<String> {
    if core.games.is_running(inst) {
        return Err(Error::invalid("stop the game before restoring a world"));
    }
    let zip = backup_dir(core, inst)?.join(fsutil::safe_name(file)?);
    let (folder, _) = file.rsplit_once("__").ok_or_else(|| Error::invalid("not a world backup"))?;
    let target = saves(core, inst)?.join(fsutil::safe_name(folder)?);
    if target.exists() {
        let dest = core.paths.trash().join(format!("world-{inst}-{folder}-{}", now()));
        std::fs::rename(&target, dest)?;
    }
    let s = saves(core, inst)?;
    let prefix = format!("{folder}/");
    let z2 = zip.clone();
    let t2 = target.clone();
    tokio::task::spawn_blocking(move || {
        let _ = s;
        fsutil::unzip_safe(&z2, &t2, &prefix)
    })
    .await??;
    Ok(folder.into())
}

pub async fn export(core: &Core, inst: &str, folder: &str, dest: &Path) -> Result<()> {
    let w = world_dir(core, inst, folder)?;
    let prefix = format!("{folder}/");
    let d = dest.to_path_buf();
    tokio::task::spawn_blocking(move || fsutil::zip_dir(&w, &d, &prefix, &|rel| rel.file_name().is_none_or(|n| n != "session.lock"))).await??;
    Ok(())
}

/// Import a world from a zip (level.dat may be at the root or inside one folder).
pub async fn import(core: &Core, inst: &str, archive: &Path) -> Result<String> {
    let file = std::fs::File::open(archive)?;
    let zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
    let level = zip
        .file_names()
        .filter(|n| n.ends_with("level.dat"))
        .min_by_key(|n| n.matches('/').count())
        .map(|s| s.to_string())
        .ok_or_else(|| Error::invalid("the archive does not contain a Minecraft world (no level.dat)"))?;
    let prefix = level.trim_end_matches("level.dat").to_string();
    let base = prefix.trim_end_matches('/').rsplit('/').next().filter(|s| !s.is_empty()).map(|s| s.to_string()).unwrap_or_else(|| {
        archive.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Imported world".into())
    });
    let dir = saves(core, inst)?;
    std::fs::create_dir_all(&dir)?;
    let folder = unique_folder(&dir, &base);
    let target = dir.join(&folder);
    let a = archive.to_path_buf();
    tokio::task::spawn_blocking(move || fsutil::unzip_safe(&a, &target, &prefix)).await??;
    Ok(folder)
}

pub fn transfer(core: &Core, from: &str, folder: &str, to: &str, move_world: bool) -> Result<String> {
    if from == to {
        return Err(Error::invalid("choose a different instance"));
    }
    if move_world && core.games.is_running(from) {
        return Err(Error::invalid("stop the game before moving worlds"));
    }
    let src = world_dir(core, from, folder)?;
    let dir = saves(core, to)?;
    std::fs::create_dir_all(&dir)?;
    let name = unique_folder(&dir, folder);
    fsutil::copy_dir_filtered(&src, &dir.join(&name), &|rel| rel.file_name().is_none_or(|n| n != "session.lock"))?;
    if move_world {
        std::fs::remove_dir_all(&src)?;
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn level_roundtrip() {
        let t = tempfile::tempdir().unwrap();
        let w = t.path().join("World");
        std::fs::create_dir_all(&w).unwrap();
        let mut data = HashMap::new();
        data.insert("LevelName".to_string(), Value::String("Hello".into()));
        data.insert("LastPlayed".to_string(), Value::Long(1_700_000_000_000));
        data.insert("GameType".to_string(), Value::Int(1));
        let mut ver = HashMap::new();
        ver.insert("Name".to_string(), Value::String("1.20.1".into()));
        data.insert("Version".to_string(), Value::Compound(ver));
        let mut root = HashMap::new();
        root.insert("Data".to_string(), Value::Compound(data));
        let root = Value::Compound(root);
        let raw = fastnbt::to_bytes(&root).unwrap();
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(&raw).unwrap();
        std::fs::write(w.join("level.dat"), enc.finish().unwrap()).unwrap();
        let i = info(&w, true).unwrap();
        assert_eq!(i.name, "Hello");
        assert_eq!(i.version.as_deref(), Some("1.20.1"));
        assert_eq!(i.game_mode.as_deref(), Some("creative"));
        assert_eq!(i.last_played, Some(1_700_000_000));
        // rename via direct write
        let mut r = read_level(&w.join("level.dat")).unwrap();
        if let Value::Compound(m) = &mut r
            && let Some(Value::Compound(d)) = m.get_mut("Data")
        {
            d.insert("LevelName".into(), Value::String("Renamed".into()));
        }
        write_level(&w.join("level.dat"), &r).unwrap();
        assert_eq!(info(&w, false).unwrap().name, "Renamed");
        assert!(w.join("level.dat_old").exists());
    }
}
