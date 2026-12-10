//! Instance snapshots: full-state archives with a hash manifest, enabling comparison,
//! selective recovery of files (deleted mods, configs) and full rollback.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub id: String,
    pub instance_id: String,
    pub label: String,
    pub kind: String, // manual|auto|pre-update|scheduled|pre-restore
    pub created_at: i64,
    pub size: u64,
    pub file_count: u64,
    pub include_worlds: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SnapshotFile {
    info: SnapshotInfo,
    manifest: BTreeMap<String, (String, u64)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotDiff {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub modified: Vec<String>,
}

fn dir(core: &Core, inst: &str) -> Result<PathBuf> {
    fsutil::safe_name(inst)?;
    Ok(core.paths.backups().join(inst))
}

fn excluded(rel: &str, include_worlds: bool) -> bool {
    let top = rel.split('/').next().unwrap_or("");
    matches!(top, "logs" | "crash-reports" | ".fabric" | ".cache" | "screenshots" | "natives" | ".mixin.out" | "debug")
        || rel.ends_with(".part")
        || rel.ends_with(".tmp")
        || (!include_worlds && (top == "saves" || top == "backups"))
}

fn build_manifest(game_dir: &Path, include_worlds: bool) -> Result<BTreeMap<String, (String, u64)>> {
    let mut m = BTreeMap::new();
    for e in walkdir::WalkDir::new(game_dir).follow_links(false) {
        let e = e?;
        if !e.file_type().is_file() {
            continue;
        }
        let rel = e.path().strip_prefix(game_dir).map_err(|e| Error::other(e.to_string()))?.to_string_lossy().replace('\\', "/");
        if excluded(&rel, include_worlds) {
            continue;
        }
        let size = e.metadata().map(|m| m.len()).unwrap_or(0);
        m.insert(rel, (fsutil::sha1_file(e.path())?, size));
    }
    Ok(m)
}

pub async fn create(core: &Core, inst_id: &str, label: &str, kind: &str, include_worlds: bool) -> Result<SnapshotInfo> {
    let gd = instance::game_dir(core, inst_id)?;
    let d = dir(core, inst_id)?;
    std::fs::create_dir_all(&d)?;
    let id = format!("{}-{}", chrono::Local::now().format("%Y%m%d-%H%M%S"), &uuid::Uuid::new_v4().simple().to_string()[..6]);
    let zip = d.join(format!("{id}.zip"));
    let (gd2, zip2) = (gd.clone(), zip.clone());
    let (manifest, count) = tokio::task::spawn_blocking(move || -> Result<_> {
        let manifest = build_manifest(&gd2, include_worlds)?;
        let count = fsutil::zip_dir(&gd2, &zip2, "", &|rel| {
            let s = rel.to_string_lossy().replace('\\', "/");
            !excluded(&s, include_worlds)
        })?;
        Ok((manifest, count))
    })
    .await??;
    let info = SnapshotInfo {
        id: id.clone(),
        instance_id: inst_id.into(),
        label: if label.trim().is_empty() { "Snapshot".into() } else { label.trim().into() },
        kind: kind.into(),
        created_at: now(),
        size: std::fs::metadata(&zip).map(|m| m.len()).unwrap_or(0),
        file_count: count,
        include_worlds,
    };
    fsutil::write_json(&d.join(format!("{id}.json")), &SnapshotFile { info: info.clone(), manifest })?;
    if kind != "manual" {
        let keep = instance::load(core, inst_id).map(|i| i.backups.retention).unwrap_or(10).max(1);
        apply_retention(core, inst_id, keep as usize)?;
    }
    crate::notify::push(core, "backup", "success", "Snapshot created", &format!("{} ({} files)", info.label, info.file_count), Some(format!("instance:{inst_id}")));
    Ok(info)
}

fn read(core: &Core, inst: &str, id: &str) -> Result<SnapshotFile> {
    fsutil::safe_name(id)?;
    fsutil::read_json(&dir(core, inst)?.join(format!("{id}.json")))
}

pub fn list(core: &Core, inst: &str) -> Result<Vec<SnapshotInfo>> {
    let d = dir(core, inst)?;
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(&d) else { return Ok(out) };
    for e in rd.flatten() {
        let p = e.path();
        if p.extension().is_some_and(|x| x == "json")
            && let Ok(f) = fsutil::read_json::<SnapshotFile>(&p)
            && p.with_extension("zip").exists()
        {
            out.push(f.info);
        }
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

pub fn delete(core: &Core, inst: &str, id: &str) -> Result<()> {
    fsutil::safe_name(id)?;
    let d = dir(core, inst)?;
    let _ = std::fs::remove_file(d.join(format!("{id}.zip")));
    let _ = std::fs::remove_file(d.join(format!("{id}.json")));
    Ok(())
}

/// Keep the newest `keep` automatic snapshots; manual ones are never pruned.
pub fn apply_retention(core: &Core, inst: &str, keep: usize) -> Result<usize> {
    let autos: Vec<SnapshotInfo> = list(core, inst)?.into_iter().filter(|s| s.kind != "manual").collect();
    let mut removed = 0;
    for s in autos.into_iter().skip(keep) {
        delete(core, inst, &s.id)?;
        removed += 1;
    }
    Ok(removed)
}

fn diff_maps(a: &BTreeMap<String, (String, u64)>, b: &BTreeMap<String, (String, u64)>) -> SnapshotDiff {
    SnapshotDiff {
        added: b.keys().filter(|k| !a.contains_key(*k)).cloned().collect(),
        removed: a.keys().filter(|k| !b.contains_key(*k)).cloned().collect(),
        modified: a.iter().filter(|(k, v)| b.get(*k).is_some_and(|w| w.0 != v.0)).map(|(k, _)| k.clone()).collect(),
    }
}

/// Compare snapshot `a` with snapshot `b`, or with the current state when `b` is None.
pub async fn diff(core: &Core, inst: &str, a: &str, b: Option<&str>) -> Result<SnapshotDiff> {
    let sa = read(core, inst, a)?;
    let mb = match b {
        Some(b) => read(core, inst, b)?.manifest,
        None => {
            let gd = instance::game_dir(core, inst)?;
            let iw = sa.info.include_worlds;
            tokio::task::spawn_blocking(move || build_manifest(&gd, iw)).await??
        }
    };
    Ok(diff_maps(&sa.manifest, &mb))
}

/// Restore a snapshot. With `paths`, only those files are recovered; otherwise the whole
/// instance is rolled back (a safety snapshot of the current state is taken first).
pub async fn restore(core: &Core, inst: &str, id: &str, paths: Option<Vec<String>>) -> Result<usize> {
    if core.games.is_running(inst) {
        return Err(Error::invalid("stop the game before restoring a snapshot"));
    }
    let snap = read(core, inst, id)?;
    let zip = dir(core, inst)?.join(format!("{id}.zip"));
    let gd = instance::game_dir(core, inst)?;
    match paths {
        Some(paths) => {
            let mut n = 0;
            for p in paths {
                let rel = fsutil::sanitize_relative(&p)?;
                let key = rel.to_string_lossy().replace('\\', "/");
                if let Some(data) = fsutil::zip_read_entry_large(&zip, &key)? {
                    fsutil::atomic_write(&gd.join(&rel), &data)?;
                    n += 1;
                }
            }
            Ok(n)
        }
        None => {
            create(core, inst, &format!("Before restoring “{}”", snap.info.label), "pre-restore", snap.info.include_worlds).await?;
            let iw = snap.info.include_worlds;
            let (gd2, zip2) = (gd.clone(), zip.clone());
            tokio::task::spawn_blocking(move || -> Result<usize> {
                // Remove everything in scope, then extract.
                for e in std::fs::read_dir(&gd2)?.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    if excluded(&name, iw) || (!iw && name == "saves") {
                        continue;
                    }
                    let p = e.path();
                    if p.is_dir() { std::fs::remove_dir_all(&p)? } else { std::fs::remove_file(&p)? }
                }
                Ok(fsutil::unzip_safe(&zip2, &gd2, "")? as usize)
            })
            .await?
        }
    }
}

pub fn archive_path(core: &Core, inst: &str, id: &str) -> Result<PathBuf> {
    fsutil::safe_name(id)?;
    Ok(dir(core, inst)?.join(format!("{id}.zip")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diffing() {
        let mut a = BTreeMap::new();
        a.insert("mods/a.jar".to_string(), ("1".to_string(), 1));
        a.insert("config/x".to_string(), ("1".to_string(), 1));
        let mut b = a.clone();
        b.remove("mods/a.jar");
        b.insert("config/x".into(), ("2".into(), 1));
        b.insert("mods/b.jar".into(), ("3".into(), 1));
        let d = diff_maps(&a, &b);
        assert_eq!(d.added, vec!["mods/b.jar"]);
        assert_eq!(d.removed, vec!["mods/a.jar"]);
        assert_eq!(d.modified, vec!["config/x"]);
        assert!(excluded("saves/w/level.dat", false));
        assert!(!excluded("saves/w/level.dat", true));
        assert!(excluded("logs/latest.log", true));
    }
}
