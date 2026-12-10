//! Import instances from other launchers installed on this computer: Prism Launcher / MultiMC
//! instance folders, the official Minecraft Launcher's profiles, and CurseForge app instances.
use crate::Core;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance::{self, CreateInstance, Instance};
use crate::loaders::Loader;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalInstance {
    /// prism | multimc | official | curseforge
    pub launcher: String,
    pub name: String,
    pub minecraft: String,
    pub loader: Loader,
    pub loader_version: Option<String>,
    /// Game directory to copy files from.
    pub game_dir: String,
    /// Official launcher: the profile key (several profiles can share a game directory).
    pub profile: Option<String>,
    pub mods: usize,
    pub worlds: usize,
    pub notes: Vec<String>,
}

fn count(dir: &Path) -> usize {
    std::fs::read_dir(dir).map(|r| r.flatten().count()).unwrap_or(0)
}

/// Parse Prism/MultiMC `mmc-pack.json` components into (minecraft, loader, loader version).
pub fn parse_mmc_pack(v: &serde_json::Value) -> Option<(String, Loader, Option<String>)> {
    let (mut mc, mut loader, mut lv) = (String::new(), Loader::Vanilla, None);
    for comp in v["components"].as_array()? {
        let uid = comp["uid"].as_str().unwrap_or("");
        let ver = comp["version"].as_str().or_else(|| comp["cachedVersion"].as_str()).unwrap_or("").to_string();
        match uid {
            "net.minecraft" => mc = ver,
            "net.fabricmc.fabric-loader" => (loader, lv) = (Loader::Fabric, Some(ver)),
            "org.quiltmc.quilt-loader" => (loader, lv) = (Loader::Quilt, Some(ver)),
            "net.minecraftforge" => (loader, lv) = (Loader::Forge, Some(ver)),
            "net.neoforged" => (loader, lv) = (Loader::NeoForge, Some(ver)),
            _ => {}
        }
    }
    if mc.is_empty() {
        return None;
    }
    if loader == Loader::Forge {
        lv = lv.map(|v| if v.starts_with(&format!("{mc}-")) { v } else { format!("{mc}-{v}") });
    }
    Some((mc, loader, lv))
}

/// Parse an official-launcher version id ("fabric-loader-0.15.11-1.20.1", "1.20.1-forge-47.2.0", …).
pub fn parse_version_id(id: &str) -> (String, Loader, Option<String>, Vec<String>) {
    let mut notes = vec![];
    if let Some(rest) = id.strip_prefix("fabric-loader-")
        && let Some((lv, mc)) = rest.split_once('-')
    {
        return (mc.into(), Loader::Fabric, Some(lv.into()), notes);
    }
    if let Some(rest) = id.strip_prefix("quilt-loader-")
        && let Some((lv, mc)) = rest.split_once('-')
    {
        return (mc.into(), Loader::Quilt, Some(lv.into()), notes);
    }
    if let Some(v) = id.strip_prefix("neoforge-") {
        let mc = crate::loaders::neoforge_mc(v).unwrap_or_default();
        return (mc, Loader::NeoForge, Some(v.into()), notes);
    }
    if let Some((mc, fv)) = id.split_once("-forge-") {
        return (mc.into(), Loader::Forge, Some(format!("{mc}-{fv}")), notes);
    }
    if let Some((mc, _)) = id.split_once("-OptiFine") {
        notes.push("OptiFine is not installed automatically; add it manually or use Sodium/Iris.".into());
        return (mc.into(), Loader::Vanilla, None, notes);
    }
    (id.into(), Loader::Vanilla, None, notes)
}

/// Parse CurseForge `minecraftinstance.json` (baseModLoader name like "forge-47.2.0", "neoforge-21.1.77",
/// "fabric-0.15.11-1.20.1", "quilt-0.26.0-1.20.1").
pub fn parse_curseforge(v: &serde_json::Value) -> Option<(String, Loader, Option<String>)> {
    let mc = v["gameVersion"].as_str().or_else(|| v["baseModLoader"]["minecraftVersion"].as_str())?.to_string();
    let name = v["baseModLoader"]["name"].as_str().unwrap_or("");
    let (kind, rest) = name.split_once('-').unwrap_or(("", ""));
    let first = |s: &str| s.split('-').next().unwrap_or(s).to_string();
    Some(match kind {
        "forge" => (mc.clone(), Loader::Forge, Some(format!("{mc}-{rest}"))),
        "neoforge" => (mc, Loader::NeoForge, Some(rest.to_string())),
        "fabric" => (mc, Loader::Fabric, Some(first(rest))),
        "quilt" => (mc, Loader::Quilt, Some(first(rest))),
        _ => (mc, Loader::Vanilla, None),
    })
}

fn prism_roots() -> Vec<(String, PathBuf)> {
    let mut out = vec![];
    let data = dirs::data_dir().unwrap_or_default();
    let home = dirs::home_dir().unwrap_or_default();
    out.push(("prism".into(), data.join("PrismLauncher/instances")));
    out.push(("prism".into(), home.join(".var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher/instances")));
    out.push(("multimc".into(), data.join("multimc/instances")));
    out.push(("multimc".into(), home.join("MultiMC/instances")));
    out
}

fn official_root() -> PathBuf {
    if cfg!(target_os = "macos") {
        dirs::data_dir().unwrap_or_default().join("minecraft")
    } else if cfg!(windows) {
        dirs::config_dir().unwrap_or_default().join(".minecraft")
    } else {
        dirs::home_dir().unwrap_or_default().join(".minecraft")
    }
}

fn curseforge_root() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join("curseforge/minecraft/Instances")
}

/// Read one Prism/MultiMC instance folder.
pub fn read_prism_instance(dir: &Path, launcher: &str) -> Option<ExternalInstance> {
    let pack: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("mmc-pack.json")).ok()?).ok()?;
    let (mc, loader, lv) = parse_mmc_pack(&pack)?;
    let cfg = std::fs::read_to_string(dir.join("instance.cfg")).unwrap_or_default();
    let name = cfg.lines().find_map(|l| l.strip_prefix("name=")).map(|s| s.trim().to_string()).unwrap_or_else(|| dir.file_name().unwrap_or_default().to_string_lossy().to_string());
    let game = [".minecraft", "minecraft"].iter().map(|g| dir.join(g)).find(|p| p.is_dir()).unwrap_or_else(|| dir.join(".minecraft"));
    Some(ExternalInstance {
        launcher: launcher.into(),
        name,
        minecraft: mc,
        loader,
        loader_version: lv,
        mods: count(&game.join("mods")),
        worlds: count(&game.join("saves")),
        game_dir: game.to_string_lossy().to_string(),
        profile: None,
        notes: vec![],
    })
}

/// Profiles of the official launcher found in a `.minecraft` folder.
pub fn read_official(root: &Path, latest_release: Option<&str>) -> Vec<ExternalInstance> {
    let Ok(bytes) = std::fs::read(root.join("launcher_profiles.json")) else { return vec![] };
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes) else { return vec![] };
    let mut out = vec![];
    for (key, p) in v["profiles"].as_object().into_iter().flatten() {
        let kind = p["type"].as_str().unwrap_or("custom");
        let id = p["lastVersionId"].as_str().unwrap_or("");
        let id = match (kind, id) {
            ("latest-snapshot", _) => continue,
            ("latest-release", _) | (_, "latest-release") => match latest_release {
                Some(r) => r.to_string(),
                None => continue,
            },
            (_, "") => continue,
            (_, other) => other.to_string(),
        };
        let (mc, loader, lv, notes) = parse_version_id(&id);
        if mc.is_empty() {
            continue;
        }
        let game = p["gameDir"].as_str().filter(|s| !s.is_empty()).map(PathBuf::from).unwrap_or_else(|| root.to_path_buf());
        let name = p["name"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string()).unwrap_or_else(|| if kind == "latest-release" { "Latest release".into() } else { id.clone() });
        out.push(ExternalInstance {
            launcher: "official".into(),
            name,
            minecraft: mc,
            loader,
            loader_version: lv,
            mods: count(&game.join("mods")),
            worlds: count(&game.join("saves")),
            game_dir: game.to_string_lossy().to_string(),
            profile: Some(key.clone()),
            notes,
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn read_curseforge_instance(dir: &Path) -> Option<ExternalInstance> {
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("minecraftinstance.json")).ok()?).ok()?;
    let (mc, loader, lv) = parse_curseforge(&v)?;
    Some(ExternalInstance {
        launcher: "curseforge".into(),
        name: v["name"].as_str().map(|s| s.to_string()).unwrap_or_else(|| dir.file_name().unwrap_or_default().to_string_lossy().to_string()),
        minecraft: mc,
        loader,
        loader_version: lv,
        mods: count(&dir.join("mods")),
        worlds: count(&dir.join("saves")),
        game_dir: dir.to_string_lossy().to_string(),
        profile: None,
        notes: vec![],
    })
}

/// Detect instances from other launchers in their default locations.
pub async fn detect(core: &Core) -> Vec<ExternalInstance> {
    let mut out = vec![];
    for (launcher, root) in prism_roots() {
        for e in std::fs::read_dir(&root).into_iter().flatten().flatten() {
            if let Some(i) = read_prism_instance(&e.path(), &launcher) {
                out.push(i);
            }
        }
    }
    let latest = crate::minecraft::manifest::fetch(&core.http, &core.paths, false).await.ok().map(|m| m.latest.release);
    out.extend(read_official(&official_root(), latest.as_deref()));
    for e in std::fs::read_dir(curseforge_root()).into_iter().flatten().flatten() {
        if let Some(i) = read_curseforge_instance(&e.path()) {
            out.push(i);
        }
    }
    out
}

/// Detect a single instance in a folder chosen by the user.
pub async fn detect_folder(core: &Core, dir: &Path) -> Result<Vec<ExternalInstance>> {
    if let Some(i) = read_prism_instance(dir, "prism") {
        return Ok(vec![i]);
    }
    if let Some(i) = read_curseforge_instance(dir) {
        return Ok(vec![i]);
    }
    let latest = crate::minecraft::manifest::fetch(&core.http, &core.paths, false).await.ok().map(|m| m.latest.release);
    let official = read_official(dir, latest.as_deref());
    if !official.is_empty() {
        return Ok(official);
    }
    // Folder of instances (e.g. a portable MultiMC "instances" directory).
    let many: Vec<ExternalInstance> = std::fs::read_dir(dir)?.flatten().filter_map(|e| read_prism_instance(&e.path(), "multimc")).collect();
    if many.is_empty() {
        return Err(Error::invalid("no Prism, MultiMC, CurseForge or Minecraft Launcher instance found in this folder"));
    }
    Ok(many)
}

const COPY_FOLDERS: &[&str] = &["mods", "config", "resourcepacks", "shaderpacks", "datapacks", "kubejs", "defaultconfigs", "scripts", "screenshots", "schematics"];
const COPY_FILES: &[&str] = &["options.txt", "optionsof.txt", "optionsshaders.txt", "servers.dat"];

/// Copy an external instance into a new Vesper instance. The source is never modified.
pub async fn import(core: &Core, ext: &ExternalInstance, include_worlds: bool) -> Result<Instance> {
    let src = PathBuf::from(&ext.game_dir);
    if !src.is_dir() {
        return Err(Error::NotFound(ext.game_dir.clone()));
    }
    let mut inst = instance::create(
        core,
        CreateInstance { name: ext.name.clone(), minecraft: ext.minecraft.clone(), loader: ext.loader, loader_version: ext.loader_version.clone(), icon: None, group: Some(ext.launcher.clone()) },
    )?;
    let dest = instance::game_dir(core, &inst.id)?;
    let (s, d) = (src.clone(), dest.clone());
    tokio::task::spawn_blocking(move || -> Result<()> {
        for f in COPY_FOLDERS.iter().chain(if include_worlds { ["saves"].iter() } else { [].iter() }) {
            let from = s.join(f);
            if from.is_dir() {
                fsutil::copy_dir_filtered(&from, &d.join(f), &|rel| rel.file_name().is_none_or(|n| n != "session.lock"))?;
            }
        }
        for f in COPY_FILES {
            let from = s.join(f);
            if from.is_file() {
                std::fs::copy(&from, d.join(f))?;
            }
        }
        Ok(())
    })
    .await??;
    inst.notes = [format!("Imported from {} ({}).", ext.launcher, ext.game_dir)].into_iter().chain(ext.notes.iter().cloned()).collect::<Vec<_>>().join("\n");
    instance::save(core, &inst)?;
    // Link copied files to their Modrinth projects (enables updates); best effort.
    let _ = crate::content::identify(core, &inst.id).await;
    Ok(inst)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mmc_pack() {
        let v: serde_json::Value = serde_json::json!({"components":[{"uid":"net.minecraft","version":"1.20.1"},{"uid":"net.minecraftforge","version":"47.2.0"}]});
        assert_eq!(parse_mmc_pack(&v), Some(("1.20.1".into(), Loader::Forge, Some("1.20.1-47.2.0".into()))));
        let v: serde_json::Value = serde_json::json!({"components":[{"uid":"net.minecraft","version":"1.21.1"},{"uid":"net.fabricmc.fabric-loader","version":"0.16.5"}]});
        assert_eq!(parse_mmc_pack(&v).unwrap().1, Loader::Fabric);
    }

    #[test]
    fn version_ids() {
        assert_eq!(parse_version_id("fabric-loader-0.15.11-1.20.1").0, "1.20.1");
        assert_eq!(parse_version_id("fabric-loader-0.15.11-1.20.1").2.as_deref(), Some("0.15.11"));
        assert_eq!(parse_version_id("1.20.1-forge-47.2.0").2.as_deref(), Some("1.20.1-47.2.0"));
        assert_eq!(parse_version_id("neoforge-21.1.77").0, "1.21.1");
        assert_eq!(parse_version_id("quilt-loader-0.26.0-1.20.1").1, Loader::Quilt);
        let (mc, l, _, notes) = parse_version_id("1.20.1-OptiFine_HD_U_I6");
        assert_eq!((mc.as_str(), l), ("1.20.1", Loader::Vanilla));
        assert_eq!(notes.len(), 1);
        assert_eq!(parse_version_id("1.8.9").1, Loader::Vanilla);
    }

    #[test]
    fn curseforge() {
        let v = serde_json::json!({"name":"ATM","gameVersion":"1.20.1","baseModLoader":{"name":"forge-47.2.0","minecraftVersion":"1.20.1"}});
        assert_eq!(parse_curseforge(&v), Some(("1.20.1".into(), Loader::Forge, Some("1.20.1-47.2.0".into()))));
        let v = serde_json::json!({"gameVersion":"1.20.1","baseModLoader":{"name":"fabric-0.15.11-1.20.1"}});
        assert_eq!(parse_curseforge(&v).unwrap().2.as_deref(), Some("0.15.11"));
    }

    #[test]
    fn reads_folders() {
        let t = tempfile::tempdir().unwrap();
        // Prism instance
        let p = t.path().join("prism/My Pack");
        std::fs::create_dir_all(p.join(".minecraft/mods")).unwrap();
        std::fs::create_dir_all(p.join(".minecraft/saves/World1")).unwrap();
        std::fs::write(p.join(".minecraft/mods/a.jar"), b"x").unwrap();
        std::fs::write(p.join("instance.cfg"), "InstanceType=OneSix\nname=My Pack\n").unwrap();
        std::fs::write(p.join("mmc-pack.json"), r#"{"components":[{"uid":"net.minecraft","version":"1.21.1"},{"uid":"net.neoforged","version":"21.1.77"}]}"#).unwrap();
        let i = read_prism_instance(&p, "prism").unwrap();
        assert_eq!((i.name.as_str(), i.loader, i.mods, i.worlds), ("My Pack", Loader::NeoForge, 1, 1));
        // Official launcher
        let o = t.path().join("dotminecraft");
        std::fs::create_dir_all(&o).unwrap();
        std::fs::write(o.join("launcher_profiles.json"), r#"{"profiles":{
            "a":{"name":"","type":"latest-release","lastVersionId":"latest-release"},
            "b":{"name":"Fabric","type":"custom","lastVersionId":"fabric-loader-0.15.11-1.20.1","gameDir":"/somewhere/else"},
            "c":{"name":"Snap","type":"latest-snapshot","lastVersionId":"latest-snapshot"}}}"#).unwrap();
        let profiles = read_official(&o, Some("26.4"));
        assert_eq!(profiles.len(), 2);
        assert!(profiles.iter().any(|p| p.name == "Latest release" && p.minecraft == "26.4"));
        assert!(profiles.iter().any(|p| p.loader == Loader::Fabric && p.game_dir == "/somewhere/else"));
    }
}
