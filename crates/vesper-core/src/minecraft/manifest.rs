//! Mojang version manifest (authoritative list of all Java Edition versions).
use crate::error::Result;
use crate::paths::Paths;
use serde::{Deserialize, Serialize};

pub const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionManifest {
    pub latest: Latest,
    pub versions: Vec<ManifestVersion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Latest {
    pub release: String,
    pub snapshot: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestVersion {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub url: String,
    pub time: String,
    pub release_time: String,
    #[serde(default)]
    pub sha1: String,
    #[serde(default)]
    pub compliance_level: u32,
}

/// Fetch the manifest, falling back to the cached copy when offline.
pub async fn fetch(http: &reqwest::Client, paths: &Paths, force: bool) -> Result<VersionManifest> {
    let cache = paths.meta().join("version_manifest_v2.json");
    if !force
        && let Ok(meta) = std::fs::metadata(&cache)
        && let Ok(modified) = meta.modified()
        && modified.elapsed().map(|e| e.as_secs() < 3600).unwrap_or(false)
        && let Ok(m) = crate::fsutil::read_json::<VersionManifest>(&cache)
    {
        return Ok(m);
    }
    match crate::net::get_json::<VersionManifest>(http, MANIFEST_URL).await {
        Ok(m) => {
            if m.versions.is_empty() {
                return Err(crate::error::Error::invalid("empty version manifest"));
            }
            crate::fsutil::write_json(&cache, &m)?;
            Ok(m)
        }
        Err(e) => match crate::fsutil::read_json::<VersionManifest>(&cache) {
            Ok(m) => {
                tracing::warn!("using cached version manifest: {e}");
                Ok(m)
            }
            Err(_) => Err(e),
        },
    }
}
