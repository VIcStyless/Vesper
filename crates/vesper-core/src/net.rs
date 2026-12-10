//! Shared HTTP client.
use crate::error::{Error, Result};
use std::time::Duration;

pub const USER_AGENT: &str = concat!("VesperLauncher/", env!("CARGO_PKG_VERSION"));

#[allow(deprecated)] // ring lacks post-quantum KEMs; acceptable for this client
pub fn install_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

pub fn client() -> Result<reqwest::Client> {
    install_crypto_provider();
    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .pool_max_idle_per_host(16)
        .build()?)
}

/// GET JSON with status checking.
pub async fn get_json<T: serde::de::DeserializeOwned>(http: &reqwest::Client, url: &str) -> Result<T> {
    let resp = http.get(url).send().await?;
    check(resp).await?.json::<T>().await.map_err(Into::into)
}

pub async fn get_text(http: &reqwest::Client, url: &str) -> Result<String> {
    let resp = http.get(url).send().await?;
    Ok(check(resp).await?.text().await?)
}

pub async fn check(resp: reqwest::Response) -> Result<reqwest::Response> {
    if resp.status().is_success() {
        Ok(resp)
    } else {
        Err(Error::Status { status: resp.status().as_u16(), url: redact_url(resp.url().as_str()) })
    }
}

/// Strip query strings from URLs before they reach logs or the UI (may carry tokens).
pub fn redact_url(url: &str) -> String {
    match url.split_once('?') {
        Some((base, _)) => format!("{base}?…"),
        None => url.to_string(),
    }
}
