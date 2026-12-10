//! Official Minecraft news and Java Edition patch notes from Mojang's launcher content feed.
use crate::Core;
use crate::error::Result;
use serde::{Deserialize, Serialize};

const BASE: &str = "https://launchercontent.mojang.com";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
    pub id: String,
    pub kind: String, // news|release|snapshot
    pub title: String,
    pub category: String,
    pub date: String,
    pub text: String,
    pub image: Option<String>,
    pub link: Option<String>,
    pub content_path: Option<String>,
    pub version: Option<String>,
}

fn abs(url: Option<&str>) -> Option<String> {
    let u = url?;
    if u.starts_with("https://") {
        Some(u.to_string())
    } else if u.starts_with('/') {
        Some(format!("{BASE}{u}"))
    } else {
        None
    }
}

pub async fn fetch(core: &Core) -> Result<Vec<NewsItem>> {
    let cache = core.paths.cache().join("news.json");
    if let Ok(m) = std::fs::metadata(&cache)
        && m.modified().ok().and_then(|t| t.elapsed().ok()).is_some_and(|e| e.as_secs() < 1800)
        && let Ok(items) = crate::fsutil::read_json::<Vec<NewsItem>>(&cache)
    {
        return Ok(items);
    }
    let (news_url, notes_url) = (format!("{BASE}/v2/news.json"), format!("{BASE}/v2/javaPatchNotes.json"));
    let (news, notes) = tokio::join!(
        crate::net::get_json::<serde_json::Value>(&core.http, &news_url),
        crate::net::get_json::<serde_json::Value>(&core.http, &notes_url)
    );
    let mut out = Vec::new();
    if let Ok(n) = &news {
        for e in n["entries"].as_array().into_iter().flatten() {
            let cat = e["category"].as_str().unwrap_or("").to_string();
            if ["Dungeons", "Legends", "Education", "Windows"].iter().any(|x| cat.contains(x)) {
                continue;
            }
            out.push(NewsItem {
                id: e["id"].as_str().map(|s| s.to_string()).unwrap_or_else(|| e["title"].as_str().unwrap_or("").to_string()),
                kind: "news".into(),
                title: e["title"].as_str().unwrap_or("").into(),
                category: cat,
                date: e["date"].as_str().unwrap_or("").into(),
                text: e["text"].as_str().unwrap_or("").into(),
                image: abs(e["newsPageImage"]["url"].as_str()).or_else(|| abs(e["playPageImage"]["url"].as_str())),
                link: e["readMoreLink"].as_str().filter(|s| s.starts_with("https://")).map(|s| s.to_string()),
                content_path: None,
                version: None,
            });
        }
    }
    if let Ok(n) = &notes {
        for e in n["entries"].as_array().into_iter().flatten().take(40) {
            out.push(NewsItem {
                id: e["id"].as_str().unwrap_or("").into(),
                kind: e["type"].as_str().unwrap_or("release").into(),
                title: e["title"].as_str().unwrap_or("").into(),
                category: "Java Edition".into(),
                date: e["date"].as_str().unwrap_or("").into(),
                text: e["shortText"].as_str().unwrap_or("").into(),
                image: abs(e["image"]["url"].as_str()),
                link: None,
                content_path: e["contentPath"].as_str().map(|s| s.to_string()),
                version: e["version"].as_str().map(|s| s.to_string()),
            });
        }
    }
    if out.is_empty() {
        if let Ok(items) = crate::fsutil::read_json::<Vec<NewsItem>>(&cache) {
            return Ok(items);
        }
        news?;
        notes?;
    }
    out.sort_by(|a, b| b.date.cmp(&a.date));
    let _ = crate::fsutil::write_json(&cache, &out);
    Ok(out)
}

/// Full patch-note body (HTML from Mojang; the UI sanitizes before rendering).
pub async fn patch_notes(core: &Core, content_path: &str) -> Result<String> {
    if !content_path.starts_with("javaPatchNotes/") || content_path.contains("..") {
        return Err(crate::error::Error::invalid("invalid patch notes path"));
    }
    let v: serde_json::Value = crate::net::get_json(&core.http, &format!("{BASE}/v2/{content_path}")).await?;
    Ok(v["body"].as_str().unwrap_or("").to_string())
}
