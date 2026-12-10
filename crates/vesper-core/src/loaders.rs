//! Mod loader installation: Fabric, Quilt (meta APIs), Forge and NeoForge (official installers).
use crate::Core;
use crate::download::DownloadSpec;
use crate::error::{Error, Result};
use crate::minecraft::version::VersionJson;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
#[serde(rename_all = "lowercase")]
pub enum Loader {
    #[default]
    Vanilla,
    Fabric,
    Quilt,
    Forge,
    NeoForge,
}

impl Loader {
    pub fn as_str(&self) -> &'static str {
        match self {
            Loader::Vanilla => "vanilla",
            Loader::Fabric => "fabric",
            Loader::Quilt => "quilt",
            Loader::Forge => "forge",
            Loader::NeoForge => "neoforge",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s.to_ascii_lowercase().as_str() {
            "vanilla" | "minecraft" => Loader::Vanilla,
            "fabric" | "fabric-loader" => Loader::Fabric,
            "quilt" | "quilt-loader" => Loader::Quilt,
            "forge" => Loader::Forge,
            "neoforge" => Loader::NeoForge,
            _ => return None,
        })
    }
    /// Loaders whose mods this loader can also load natively.
    pub fn accepts(&self, mod_loader: &str) -> bool {
        match self {
            Loader::Vanilla => false,
            Loader::Fabric => mod_loader == "fabric",
            Loader::Quilt => mod_loader == "quilt" || mod_loader == "fabric",
            Loader::Forge => mod_loader == "forge",
            Loader::NeoForge => mod_loader == "neoforge",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaderVersion {
    pub version: String,
    pub stable: bool,
    pub recommended: bool,
}

#[derive(Deserialize)]
struct FabricLoaderEntry {
    loader: FabricLoaderInfo,
}
#[derive(Deserialize)]
struct FabricLoaderInfo {
    version: String,
    #[serde(default)]
    stable: Option<bool>,
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

pub async fn list_versions(core: &Core, loader: Loader, mc: &str) -> Result<Vec<LoaderVersion>> {
    match loader {
        Loader::Vanilla => Ok(vec![]),
        Loader::Fabric | Loader::Quilt => {
            let url = if loader == Loader::Fabric {
                format!("https://meta.fabricmc.net/v2/versions/loader/{}", enc(mc))
            } else {
                format!("https://meta.quiltmc.org/v3/versions/loader/{}", enc(mc))
            };
            let list: Vec<FabricLoaderEntry> = crate::net::get_json(&core.http, &url).await?;
            let mut first_stable = true;
            Ok(list
                .into_iter()
                .map(|e| {
                    let stable = e.loader.stable.unwrap_or(!e.loader.version.contains("beta") && !e.loader.version.contains('-'));
                    let rec = stable && first_stable;
                    if rec {
                        first_stable = false;
                    }
                    LoaderVersion { version: e.loader.version, stable, recommended: rec }
                })
                .collect())
        }
        Loader::Forge => {
            let xml = crate::net::get_text(&core.http, "https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml").await?;
            let promos: serde_json::Value = crate::net::get_json(
                &core.http,
                "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json",
            )
            .await
            .unwrap_or_default();
            let rec = promos["promos"][format!("{mc}-recommended")].as_str().map(|s| s.to_string());
            let re = regex::Regex::new(r"<version>([^<]+)</version>").expect("regex");
            let prefix = format!("{mc}-");
            let mut out: Vec<LoaderVersion> = re
                .captures_iter(&xml)
                .filter_map(|c| c.get(1).map(|m| m.as_str().to_string()))
                .filter(|v| v.starts_with(&prefix))
                .map(|v| {
                    let fv = v[prefix.len()..].split('-').next().unwrap_or("").to_string();
                    LoaderVersion {
                        recommended: rec.as_deref() == Some(fv.as_str()),
                        // Every build on Forge's maven is a release; "latest" marks the newest.
                        stable: true,
                        version: v,
                    }
                })
                .collect();
            out.reverse();
            Ok(out)
        }
        Loader::NeoForge => {
            let mut out = Vec::new();
            if mc == "1.20.1" {
                let v: serde_json::Value =
                    crate::net::get_json(&core.http, "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/forge").await?;
                for s in v["versions"].as_array().into_iter().flatten().filter_map(|s| s.as_str()) {
                    if s.starts_with("1.20.1-") {
                        out.push(LoaderVersion { version: s.to_string(), stable: true, recommended: false });
                    }
                }
            } else {
                let v: serde_json::Value =
                    crate::net::get_json(&core.http, "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge").await?;
                for s in v["versions"].as_array().into_iter().flatten().filter_map(|s| s.as_str()) {
                    if neoforge_mc(s).as_deref() == Some(mc) {
                        out.push(LoaderVersion { version: s.to_string(), stable: !s.contains("beta") && !s.contains("alpha"), recommended: false });
                    }
                }
            }
            out.reverse();
            if let Some(first) = out.iter_mut().find(|v| v.stable) {
                first.recommended = true;
            }
            Ok(out)
        }
    }
}

/// Map a NeoForge version to its Minecraft version.
/// 20.4.x -> 1.20.4, 21.0.x -> 1.21, 21.1.x -> 1.21.1; year-based 26.1.0.x -> 26.1, 26.1.2.x -> 26.1.2.
pub fn neoforge_mc(v: &str) -> Option<String> {
    let parts: Vec<&str> = v.split(['.', '-']).collect();
    let major: u32 = parts.first()?.parse().ok()?;
    let minor: u32 = parts.get(1)?.parse().ok()?;
    if major >= 25 {
        let patch: u32 = parts.get(2).and_then(|p| p.parse().ok()).unwrap_or(0);
        return Some(if patch == 0 { format!("{major}.{minor}") } else { format!("{major}.{minor}.{patch}") });
    }
    Some(if minor == 0 { format!("1.{major}") } else { format!("1.{major}.{minor}") })
}

/// Install a loader for a Minecraft version; returns the version id to launch.
pub async fn install(core: &Core, loader: Loader, mc: &str, loader_version: &str) -> Result<String> {
    crate::fsutil::safe_name(mc)?;
    if loader != Loader::Vanilla {
        crate::fsutil::safe_name(loader_version)?;
    }
    match loader {
        Loader::Vanilla => {
            crate::minecraft::install::ensure_vanilla_json(core, mc).await?;
            Ok(mc.to_string())
        }
        Loader::Fabric | Loader::Quilt => {
            let url = if loader == Loader::Fabric {
                format!("https://meta.fabricmc.net/v2/versions/loader/{}/{}/profile/json", enc(mc), enc(loader_version))
            } else {
                format!("https://meta.quiltmc.org/v3/versions/loader/{}/{}/profile/json", enc(mc), enc(loader_version))
            };
            let v: VersionJson = crate::net::get_json(&core.http, &url).await?;
            crate::fsutil::safe_name(&v.id)?;
            if v.inherits_from.as_deref() != Some(mc) {
                return Err(Error::invalid("loader profile does not match the Minecraft version"));
            }
            crate::minecraft::install::ensure_vanilla_json(core, mc).await?;
            crate::fsutil::write_json(&core.paths.version_json(&v.id), &v)?;
            Ok(v.id)
        }
        Loader::Forge | Loader::NeoForge => install_forge_like(core, loader, mc, loader_version).await,
    }
}

fn installer_url(loader: Loader, v: &str) -> String {
    match loader {
        Loader::Forge => format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{v}/forge-{v}-installer.jar"),
        _ if v.starts_with("1.20.1-") => format!("https://maven.neoforged.net/releases/net/neoforged/forge/{v}/forge-{v}-installer.jar"),
        _ => format!("https://maven.neoforged.net/releases/net/neoforged/neoforge/{v}/neoforge-{v}-installer.jar"),
    }
}

async fn install_forge_like(core: &Core, loader: Loader, mc: &str, v: &str) -> Result<String> {
    let installer = core.paths.cache().join("installers").join(format!("{}-{v}-installer.jar", loader.as_str()));
    let url = installer_url(loader, v);
    // Maven publishes .sha1 next to the artifact; verify against it when available.
    let sha = crate::net::get_text(&core.http, &format!("{url}.sha1")).await.ok().map(|s| s.trim().chars().take(40).collect::<String>());
    core.downloads
        .run(&format!("{} {v} installer", if loader == Loader::Forge { "Forge" } else { "NeoForge" }), loader.as_str(), vec![DownloadSpec::new(&url, &installer).sha1(sha)])
        .await?;

    let profile_bytes = crate::fsutil::zip_read_entry(&installer, "install_profile.json")?
        .ok_or_else(|| Error::invalid("installer has no install_profile.json"))?;
    let profile: serde_json::Value = serde_json::from_slice(&profile_bytes)?;

    // Vanilla must be present (installer processors read the client jar).
    crate::minecraft::install::ensure_vanilla_json(core, mc).await?;

    if let Some(info) = profile.get("versionInfo") {
        // Legacy installer (≤1.12): the profile embeds the version JSON and the universal jar.
        let mut vj: VersionJson = serde_json::from_value(info.clone())?;
        crate::fsutil::safe_name(&vj.id)?;
        if vj.inherits_from.is_none() {
            vj.inherits_from = Some(mc.to_string());
        }
        if vj.jar.is_none() {
            vj.jar = Some(mc.to_string());
        }
        let install = &profile["install"];
        let coord = install["path"].as_str().ok_or_else(|| Error::invalid("legacy profile without install.path"))?;
        let file = install["filePath"].as_str().ok_or_else(|| Error::invalid("legacy profile without install.filePath"))?;
        let maven = crate::minecraft::version::Maven::parse(coord)?;
        let dest = crate::fsutil::safe_join(&core.paths.libraries(), &maven.path())?;
        let data = crate::fsutil::zip_read_entry_large(&installer, file)?.ok_or_else(|| Error::invalid("universal jar missing from installer"))?;
        crate::fsutil::atomic_write(&dest, &data)?;
        // The universal jar is local; strip its download URL so the installer does not refetch it.
        for lib in vj.libraries.iter_mut() {
            if lib.name == coord {
                lib.url = None;
                lib.downloads = Some(crate::minecraft::version::LibDownloads {
                    artifact: Some(crate::minecraft::version::Artifact { path: Some(maven.path()), sha1: None, size: None, url: String::new() }),
                    classifiers: None,
                });
            }
        }
        crate::fsutil::write_json(&core.paths.version_json(&vj.id), &vj)?;
        return Ok(vj.id);
    }

    // Modern installer: needs the vanilla jar and a launcher_profiles.json in the target dir.
    let features = crate::minecraft::version::Features::new();
    let vanilla = crate::minecraft::install::install(core, mc, &features, false).await?;
    let meta = core.paths.meta();
    let profiles = meta.join("launcher_profiles.json");
    if !profiles.exists() {
        crate::fsutil::write_json(&profiles, &serde_json::json!({"profiles": {}, "selectedProfile": "", "version": 3}))?;
    }
    let version_bytes = crate::fsutil::zip_read_entry(&installer, "version.json")?.ok_or_else(|| Error::invalid("installer has no version.json"))?;
    let vj: VersionJson = serde_json::from_slice(&version_bytes)?;
    crate::fsutil::safe_name(&vj.id)?;

    // A Java able to run the installer: prefer the runtime matching this Minecraft version.
    let (major, component) = crate::minecraft::version::required_java(&vanilla.version);
    let installs = crate::java::detect(core).await;
    let java = match crate::java::pick(&installs, major).or_else(|| installs.iter().find(|j| j.major >= 8).cloned()) {
        Some(j) => j,
        None => crate::java::install_runtime(core, &component, major).await?,
    };
    let log = run_installer(Path::new(&java.path), &installer, &meta).await?;
    if !core.paths.version_json(&vj.id).exists() {
        return Err(Error::other(format!("installer finished but did not produce version {}. Output tail:\n{}", vj.id, tail(&log, 15))));
    }
    Ok(vj.id)
}

async fn run_installer(java: &Path, installer: &Path, target: &Path) -> Result<String> {
    let mut cmd = tokio::process::Command::new(java);
    cmd.arg("-jar").arg(installer).arg("--installClient").arg(target);
    cmd.current_dir(target);
    cmd.stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(900), cmd.output())
        .await
        .map_err(|_| Error::other("loader installer timed out after 15 minutes"))??;
    let mut log = String::from_utf8_lossy(&out.stdout).to_string();
    log.push_str(&String::from_utf8_lossy(&out.stderr));
    if !out.status.success() {
        return Err(Error::other(format!("loader installer failed ({}):\n{}", out.status, tail(&log, 20))));
    }
    Ok(log)
}

fn tail(s: &str, n: usize) -> String {
    let lines: Vec<&str> = s.lines().collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn neoforge_mapping() {
        assert_eq!(neoforge_mc("20.4.237").as_deref(), Some("1.20.4"));
        assert_eq!(neoforge_mc("21.0.167").as_deref(), Some("1.21"));
        assert_eq!(neoforge_mc("21.1.77").as_deref(), Some("1.21.1"));
        assert_eq!(neoforge_mc("21.4.10-beta").as_deref(), Some("1.21.4"));
        assert_eq!(neoforge_mc("26.1.0.5-beta").as_deref(), Some("26.1"));
    }
    #[test]
    fn loader_acceptance() {
        assert!(Loader::Quilt.accepts("fabric"));
        assert!(!Loader::Fabric.accepts("forge"));
        assert_eq!(Loader::parse("NeoForge"), Some(Loader::NeoForge));
    }
}
