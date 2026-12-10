//! Launcher update checks against the project's GitHub Releases (no telemetry: one
//! anonymous GET to the public API, at most every few hours, and only if enabled).
use crate::Core;
use crate::db::now;
use crate::error::Result;
use serde::{Deserialize, Serialize};

pub const REPOSITORY: &str = "VIcStyless/Vesper";
pub const WEBSITE: &str = "https://vicstyless.github.io/Vesper/";
const AUTO_INTERVAL_SECS: i64 = 6 * 3600;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseAsset {
    pub name: String,
    pub url: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherUpdate {
    pub current: String,
    pub latest: Option<String>,
    pub newer: bool,
    pub url: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub assets: Vec<ReleaseAsset>,
    pub checked_at: i64,
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    let clean = |v: &str| v.trim().trim_start_matches(['v', 'V']).to_string();
    crate::analyzer::compare_versions(&clean(latest), &clean(current)) == std::cmp::Ordering::Greater
}

/// Query the latest published release. A repository without releases is not an error.
pub async fn check(core: &Core) -> Result<LauncherUpdate> {
    let url = format!("https://api.github.com/repos/{REPOSITORY}/releases/latest");
    let resp = core.http.get(&url).header("Accept", "application/vnd.github+json").header("X-GitHub-Api-Version", "2022-11-28").send().await?;
    let mut out = LauncherUpdate {
        current: crate::VERSION.into(),
        latest: None,
        newer: false,
        url: WEBSITE.into(),
        notes: String::new(),
        published_at: None,
        assets: vec![],
        checked_at: now(),
    };
    if resp.status().as_u16() == 404 {
        save(core, &out);
        return Ok(out);
    }
    let rel: GhRelease = crate::net::check(resp).await?.json().await?;
    if !rel.draft && !rel.prerelease {
        out.newer = is_newer(&rel.tag_name, crate::VERSION);
        out.latest = Some(rel.tag_name.trim_start_matches(['v', 'V']).to_string());
        out.url = if rel.html_url.starts_with("https://github.com/") { rel.html_url } else { WEBSITE.into() };
        out.notes = rel.body.unwrap_or_default().chars().take(4000).collect();
        out.published_at = rel.published_at;
        out.assets = rel
            .assets
            .into_iter()
            .filter(|a| a.browser_download_url.starts_with("https://github.com/"))
            .map(|a| ReleaseAsset { name: a.name, url: a.browser_download_url, size: a.size })
            .collect();
    }
    save(core, &out);
    Ok(out)
}

fn save(core: &Core, u: &LauncherUpdate) {
    if let Ok(j) = serde_json::to_string(u) {
        let _ = core.db.kv_set("launcher-update", &j);
    }
}

/// Last known result (no network).
pub fn cached(core: &Core) -> Option<LauncherUpdate> {
    let mut u: LauncherUpdate = serde_json::from_str(&core.db.kv_get("launcher-update").ok()??).ok()?;
    // A newer launcher may have been installed since the last check.
    u.current = crate::VERSION.into();
    u.newer = u.latest.as_deref().is_some_and(|l| is_newer(l, crate::VERSION));
    Some(u)
}

/// Periodic automatic check; notifies once per new version.
pub async fn auto_check(core: &Core) {
    if !core.settings().check_launcher_updates {
        return;
    }
    if cached(core).is_some_and(|c| now() - c.checked_at < AUTO_INTERVAL_SECS) {
        return;
    }
    if let Ok(u) = check(core).await
        && u.newer
        && let Some(latest) = &u.latest
        && core.db.kv_get("launcher-update-notified").ok().flatten().as_deref() != Some(latest.as_str())
    {
        let _ = core.db.kv_set("launcher-update-notified", latest);
        crate::notify::push(core, "update", "info", &format!("Vesper {latest} is available"), "Open Settings → About to download it.", Some("about".into()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_comparison() {
        assert!(is_newer("v0.2.0", "0.1.0"));
        assert!(is_newer("0.1.1", "0.1.0"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.2.0"));
        assert!(is_newer("1.0.0", "1.0.0-beta"));
    }
}
