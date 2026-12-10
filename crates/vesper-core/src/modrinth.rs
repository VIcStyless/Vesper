//! Modrinth API v2 client (https://docs.modrinth.com).
use crate::Core;
use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const API: &str = "https://api.modrinth.com/v2";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub downloads: u64,
    #[serde(default)]
    pub follows: u64,
    #[serde(default)]
    pub date_modified: String,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub display_categories: Vec<String>,
    #[serde(default)]
    pub versions: Vec<String>,
    pub project_type: String,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub gallery: Vec<String>,
    #[serde(default)]
    pub featured_gallery: Option<String>,
    #[serde(default)]
    pub client_side: String,
    #[serde(default)]
    pub server_side: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResponse {
    pub hits: Vec<SearchHit>,
    pub offset: u32,
    pub limit: u32,
    pub total_hits: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GalleryImage {
    pub url: String,
    #[serde(default)]
    pub featured: bool,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct License {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub body: String,
    pub project_type: String,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub downloads: u64,
    #[serde(default)]
    pub followers: u64,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub loaders: Vec<String>,
    #[serde(default)]
    pub gallery: Vec<GalleryImage>,
    #[serde(default)]
    pub license: Option<License>,
    #[serde(default)]
    pub issues_url: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub wiki_url: Option<String>,
    #[serde(default)]
    pub discord_url: Option<String>,
    #[serde(default)]
    pub updated: String,
    #[serde(default)]
    pub published: String,
    #[serde(default)]
    pub team: String,
    #[serde(default)]
    pub client_side: String,
    #[serde(default)]
    pub server_side: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionFile {
    pub hashes: HashMap<String, String>,
    pub url: String,
    pub filename: String,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub file_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dependency {
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub file_name: Option<String>,
    pub dependency_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Version {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub version_number: String,
    #[serde(default)]
    pub changelog: Option<String>,
    #[serde(default)]
    pub dependencies: Vec<Dependency>,
    #[serde(default)]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub version_type: String,
    #[serde(default)]
    pub loaders: Vec<String>,
    #[serde(default)]
    pub featured: bool,
    #[serde(default)]
    pub date_published: String,
    #[serde(default)]
    pub downloads: u64,
    pub files: Vec<VersionFile>,
}

impl Version {
    pub fn primary_file(&self) -> Option<&VersionFile> {
        self.files.iter().find(|f| f.primary).or_else(|| self.files.first())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TeamMember {
    pub user: TeamUser,
    #[serde(default)]
    pub role: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TeamUser {
    pub username: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

fn ok_id(id: &str) -> Result<&str> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(Error::invalid(format!("invalid Modrinth id {id:?}")));
    }
    Ok(id)
}

pub struct SearchParams<'a> {
    pub query: &'a str,
    pub project_type: &'a str,
    pub game_version: Option<&'a str>,
    pub loader: Option<&'a str>,
    pub categories: &'a [String],
    pub index: &'a str,
    pub offset: u32,
    pub limit: u32,
}

pub async fn search(core: &Core, p: &SearchParams<'_>) -> Result<SearchResponse> {
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{}", p.project_type)]];
    if let Some(v) = p.game_version.filter(|s| !s.is_empty()) {
        facets.push(vec![format!("versions:{v}")]);
    }
    if let Some(l) = p.loader.filter(|s| !s.is_empty() && *s != "vanilla")
        && matches!(p.project_type, "mod" | "modpack")
    {
        let mut or = vec![format!("categories:{l}")];
        if l == "quilt" {
            or.push("categories:fabric".into());
        }
        facets.push(or);
    }
    for c in p.categories {
        facets.push(vec![format!("categories:{c}")]);
    }
    let index = match p.index {
        "downloads" | "follows" | "newest" | "updated" | "relevance" => p.index,
        _ => "relevance",
    };
    let resp = core
        .http
        .get(format!("{API}/search"))
        .query(&[
            ("query", p.query.to_string()),
            ("facets", serde_json::to_string(&facets)?),
            ("index", index.to_string()),
            ("offset", p.offset.to_string()),
            ("limit", p.limit.clamp(1, 100).to_string()),
        ])
        .send()
        .await?;
    Ok(crate::net::check(resp).await?.json().await?)
}

pub async fn project(core: &Core, id: &str) -> Result<Project> {
    crate::net::get_json(&core.http, &format!("{API}/project/{}", ok_id(id)?)).await
}

pub async fn projects(core: &Core, ids: &[String]) -> Result<Vec<Project>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    for i in ids {
        ok_id(i)?;
    }
    let resp = core.http.get(format!("{API}/projects")).query(&[("ids", serde_json::to_string(ids)?)]).send().await?;
    Ok(crate::net::check(resp).await?.json().await?)
}

pub async fn team(core: &Core, project_id: &str) -> Result<Vec<TeamMember>> {
    crate::net::get_json(&core.http, &format!("{API}/project/{}/members", ok_id(project_id)?)).await
}

pub async fn versions(core: &Core, id: &str, loaders: &[String], game_versions: &[String]) -> Result<Vec<Version>> {
    let mut q: Vec<(&str, String)> = vec![];
    if !loaders.is_empty() {
        q.push(("loaders", serde_json::to_string(loaders)?));
    }
    if !game_versions.is_empty() {
        q.push(("game_versions", serde_json::to_string(game_versions)?));
    }
    let resp = core.http.get(format!("{API}/project/{}/version", ok_id(id)?)).query(&q).send().await?;
    Ok(crate::net::check(resp).await?.json().await?)
}

pub async fn version(core: &Core, id: &str) -> Result<Version> {
    crate::net::get_json(&core.http, &format!("{API}/version/{}", ok_id(id)?)).await
}

/// Identify local files by SHA-1.
pub async fn versions_by_hashes(core: &Core, hashes: &[String]) -> Result<HashMap<String, Version>> {
    if hashes.is_empty() {
        return Ok(HashMap::new());
    }
    let resp = core
        .http
        .post(format!("{API}/version_files"))
        .json(&serde_json::json!({"hashes": hashes, "algorithm": "sha1"}))
        .send()
        .await?;
    Ok(crate::net::check(resp).await?.json().await?)
}

/// Latest compatible version for each local file hash.
pub async fn updates_by_hashes(core: &Core, hashes: &[String], loaders: &[String], game_versions: &[String]) -> Result<HashMap<String, Version>> {
    if hashes.is_empty() {
        return Ok(HashMap::new());
    }
    let mut body = serde_json::json!({"hashes": hashes, "algorithm": "sha1", "game_versions": game_versions});
    if !loaders.is_empty() {
        body["loaders"] = serde_json::json!(loaders);
    }
    let resp = core.http.post(format!("{API}/version_files/update")).json(&body).send().await?;
    Ok(crate::net::check(resp).await?.json().await?)
}

pub async fn categories(core: &Core) -> Result<serde_json::Value> {
    crate::net::get_json(&core.http, &format!("{API}/tag/category")).await
}

/// Publish a new version of an existing Modrinth project (requires a personal access token
/// with the CREATE_VERSION scope, stored in the keychain).
pub async fn publish_version(
    core: &Core,
    token: &str,
    project_id: &str,
    version_number: &str,
    name: &str,
    changelog: &str,
    game_versions: &[String],
    loaders: &[String],
    file: &std::path::Path,
) -> Result<Version> {
    let file_name = file.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "pack.mrpack".into());
    let data = tokio::fs::read(file).await?;
    let meta = serde_json::json!({
        "project_id": ok_id(project_id)?,
        "version_number": version_number,
        "name": name,
        "changelog": changelog,
        "game_versions": game_versions,
        "loaders": loaders,
        "version_type": "release",
        "featured": true,
        "dependencies": [],
        "file_parts": ["file"],
        "primary_file": "file",
    });
    let form = reqwest::multipart::Form::new()
        .text("data", meta.to_string())
        .part("file", reqwest::multipart::Part::bytes(data).file_name(file_name).mime_str("application/x-modrinth-modpack+zip")?);
    let resp = core.http.post(format!("{API}/version")).header("Authorization", token).multipart(form).send().await?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body: serde_json::Value = resp.json().await.unwrap_or_default();
        return Err(Error::other(format!("Modrinth rejected the upload (HTTP {status}): {}", body["description"].as_str().unwrap_or(""))));
    }
    Ok(resp.json().await?)
}
