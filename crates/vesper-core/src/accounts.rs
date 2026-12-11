//! Microsoft account authentication (OAuth 2.0 device code → Xbox Live → XSTS → Minecraft
//! services) with ownership verification. Tokens live in the system keychain only.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::events::Event;
use crate::minecraft::launch::LaunchAuth;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

const MS_DEVICE: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode";
const MS_TOKEN: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const XBL_AUTH: &str = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_AUTH: &str = "https://xsts.auth.xboxlive.com/xsts/authorize";
const MC_LOGIN: &str = "https://api.minecraftservices.com/authentications/login_with_xbox";
const MC_ENTITLEMENTS: &str = "https://api.minecraftservices.com/entitlements/mcstore";
const MC_PROFILE: &str = "https://api.minecraftservices.com/minecraft/profile";
const SCOPE: &str = "XboxLive.signin offline_access";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub uuid: String,
    pub name: String,
    pub skin_url: Option<String>,
    pub cape_url: Option<String>,
    pub owns_game: bool,
    pub added_at: i64,
    pub last_used: Option<i64>,
    pub active: bool,
    pub access_expires_at: i64,
    /// "msa" for Microsoft accounts, "offline" for offline profiles.
    pub kind: String,
}

pub const KIND_MSA: &str = "msa";
pub const KIND_OFFLINE: &str = "offline";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeInfo {
    pub flow_id: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub message: String,
}

struct PendingFlow {
    device_code: String,
    interval: u64,
    deadline: Instant,
    cancelled: bool,
}

static FLOWS: LazyLock<Mutex<HashMap<String, PendingFlow>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn client_id(core: &Core) -> Result<String> {
    let id = core.settings.read().msa_client_id.clone();
    if id.is_empty() {
        return Err(Error::Auth(
            "no Microsoft application (client) ID is configured. Register an Azure app approved for Minecraft services and set its ID in Settings → Accounts".into(),
        ));
    }
    Ok(id)
}

#[derive(Deserialize)]
struct DeviceResp {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: Option<u64>,
    message: Option<String>,
}

pub async fn begin_login(core: &Core) -> Result<DeviceCodeInfo> {
    let cid = client_id(core)?;
    let resp = core.http.post(MS_DEVICE).form(&[("client_id", cid.as_str()), ("scope", SCOPE)]).send().await?;
    if !resp.status().is_success() {
        let body: serde_json::Value = resp.json().await.unwrap_or_default();
        return Err(Error::Auth(format!(
            "Microsoft rejected the sign-in request: {}",
            body["error_description"].as_str().or(body["error"].as_str()).unwrap_or("unknown error")
        )));
    }
    let d: DeviceResp = resp.json().await?;
    let flow_id = uuid::Uuid::new_v4().to_string();
    FLOWS.lock().insert(
        flow_id.clone(),
        PendingFlow {
            device_code: d.device_code,
            interval: d.interval.unwrap_or(5).max(1),
            deadline: Instant::now() + Duration::from_secs(d.expires_in),
            cancelled: false,
        },
    );
    Ok(DeviceCodeInfo {
        flow_id,
        user_code: d.user_code,
        verification_uri: d.verification_uri,
        expires_in: d.expires_in,
        message: d.message.unwrap_or_default(),
    })
}

pub fn cancel_login(flow_id: &str) {
    if let Some(f) = FLOWS.lock().get_mut(flow_id) {
        f.cancelled = true;
    }
}

#[derive(Deserialize)]
struct MsToken {
    access_token: String,
    refresh_token: Option<String>,
}

/// Poll until the user completes the device-code sign-in, then finish the Xbox/Minecraft chain.
pub async fn complete_login(core: &Core, flow_id: &str) -> Result<Account> {
    let cid = client_id(core)?;
    let ms = loop {
        let (code, interval, deadline, cancelled) = {
            let flows = FLOWS.lock();
            let f = flows.get(flow_id).ok_or_else(|| Error::Auth("sign-in flow not found".into()))?;
            (f.device_code.clone(), f.interval, f.deadline, f.cancelled)
        };
        if cancelled {
            FLOWS.lock().remove(flow_id);
            return Err(Error::Cancelled);
        }
        if Instant::now() > deadline {
            FLOWS.lock().remove(flow_id);
            return Err(Error::Auth("the sign-in code expired; start again".into()));
        }
        tokio::time::sleep(Duration::from_secs(interval)).await;
        let resp = core
            .http
            .post(MS_TOKEN)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ("client_id", cid.as_str()),
                ("device_code", code.as_str()),
            ])
            .send()
            .await?;
        if resp.status().is_success() {
            FLOWS.lock().remove(flow_id);
            break resp.json::<MsToken>().await?;
        }
        let body: serde_json::Value = resp.json().await.unwrap_or_default();
        match body["error"].as_str().unwrap_or("") {
            "authorization_pending" => continue,
            "slow_down" => {
                if let Some(f) = FLOWS.lock().get_mut(flow_id) {
                    f.interval += 5;
                }
            }
            "authorization_declined" => {
                FLOWS.lock().remove(flow_id);
                return Err(Error::Auth("sign-in was declined".into()));
            }
            "expired_token" => {
                FLOWS.lock().remove(flow_id);
                return Err(Error::Auth("the sign-in code expired; start again".into()));
            }
            other => {
                FLOWS.lock().remove(flow_id);
                return Err(Error::Auth(format!("Microsoft sign-in failed: {other}")));
            }
        }
    };
    let refresh = ms.refresh_token.clone().ok_or_else(|| Error::Auth("Microsoft did not return a refresh token".into()))?;
    let session = minecraft_chain(core, &ms.access_token).await?;
    store_account(core, &session, &refresh)
}

struct McSession {
    access_token: String,
    expires_at: i64,
    xuid: String,
    profile: Option<Profile>,
    owns: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct Profile {
    id: String,
    name: String,
    #[serde(default)]
    skins: Vec<Skin>,
    #[serde(default)]
    capes: Vec<Skin>,
}
#[derive(Debug, Clone, Deserialize)]
struct Skin {
    #[serde(default)]
    state: String,
    url: String,
}

fn xerr_message(code: u64) -> String {
    match code {
        2148916233 => "this Microsoft account has no Xbox profile. Sign in once at xbox.com to create one, then try again".into(),
        2148916235 => "Xbox Live is not available in this account's country or region".into(),
        2148916236 | 2148916237 => "this account needs adult verification on xbox.com (South Korea)".into(),
        2148916238 => "this is a child account; an adult must add it to a Microsoft family group".into(),
        other => format!("Xbox Live authorization failed (XErr {other})"),
    }
}

async fn minecraft_chain(core: &Core, ms_access: &str) -> Result<McSession> {
    // Xbox Live user token.
    let xbl: serde_json::Value = {
        let r = core
            .http
            .post(XBL_AUTH)
            .json(&json!({
                "Properties": {"AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com", "RpsTicket": format!("d={ms_access}")},
                "RelyingParty": "http://auth.xboxlive.com",
                "TokenType": "JWT"
            }))
            .header("Accept", "application/json")
            .send()
            .await?;
        if !r.status().is_success() {
            return Err(Error::Auth(format!("Xbox Live authentication failed (HTTP {})", r.status().as_u16())));
        }
        r.json().await?
    };
    let xbl_token = xbl["Token"].as_str().ok_or_else(|| Error::Auth("Xbox Live returned no token".into()))?;
    // XSTS token for Minecraft services.
    let xsts: serde_json::Value = {
        let r = core
            .http
            .post(XSTS_AUTH)
            .json(&json!({
                "Properties": {"SandboxId": "RETAIL", "UserTokens": [xbl_token]},
                "RelyingParty": "rp://api.minecraftservices.com/",
                "TokenType": "JWT"
            }))
            .header("Accept", "application/json")
            .send()
            .await?;
        let status = r.status();
        let body: serde_json::Value = r.json().await.unwrap_or_default();
        if !status.is_success() {
            return Err(Error::Auth(match body["XErr"].as_u64() {
                Some(c) => xerr_message(c),
                None => format!("XSTS authorization failed (HTTP {})", status.as_u16()),
            }));
        }
        body
    };
    let xsts_token = xsts["Token"].as_str().ok_or_else(|| Error::Auth("XSTS returned no token".into()))?;
    let uhs = xsts["DisplayClaims"]["xui"][0]["uhs"].as_str().ok_or_else(|| Error::Auth("XSTS returned no user hash".into()))?;
    let xuid = xsts["DisplayClaims"]["xui"][0]["xid"].as_str().unwrap_or("").to_string();
    // Minecraft services.
    let mc: serde_json::Value = {
        let r = core.http.post(MC_LOGIN).json(&json!({"identityToken": format!("XBL3.0 x={uhs};{xsts_token}")})).send().await?;
        let status = r.status();
        if status.as_u16() == 403 {
            return Err(Error::Auth(
                "Minecraft services refused this application. The configured client ID has not been approved for Minecraft API access".into(),
            ));
        }
        if !status.is_success() {
            return Err(Error::Auth(format!("Minecraft login failed (HTTP {})", status.as_u16())));
        }
        r.json().await?
    };
    let access = mc["access_token"].as_str().ok_or_else(|| Error::Auth("Minecraft returned no access token".into()))?.to_string();
    let expires_in = mc["expires_in"].as_i64().unwrap_or(86400);
    // Ownership verification.
    let ent: serde_json::Value = core.http.get(MC_ENTITLEMENTS).bearer_auth(&access).send().await?.json().await.unwrap_or_default();
    let has_entitlement = ent["items"]
        .as_array()
        .is_some_and(|items| items.iter().any(|i| matches!(i["name"].as_str(), Some("product_minecraft") | Some("game_minecraft"))));
    let pr = core.http.get(MC_PROFILE).bearer_auth(&access).send().await?;
    let profile = if pr.status().as_u16() == 404 { None } else { Some(crate::net::check(pr).await?.json::<Profile>().await?) };
    // A Java profile exists for owners and Game Pass members. Entitlements without a profile
    // (license but no username chosen yet) still cannot join the game with an identity.
    if has_entitlement && profile.is_none() {
        tracing::info!("account has a license but no Minecraft profile yet");
    }
    let owns = profile.is_some();
    Ok(McSession { access_token: access, expires_at: now() + expires_in, xuid, profile, owns })
}

fn store_account(core: &Core, s: &McSession, refresh: &str) -> Result<Account> {
    let (uuid, name, skin, cape) = match &s.profile {
        Some(p) => (
            p.id.clone(),
            p.name.clone(),
            p.skins.iter().find(|k| k.state == "ACTIVE").or(p.skins.first()).map(|k| k.url.clone()),
            p.capes.iter().find(|k| k.state == "ACTIVE").map(|k| k.url.clone()),
        ),
        // No Java profile: the account can only play the demo.
        None => (format!("demo-{}", &crate::fsutil::sha1_bytes(refresh.as_bytes())[..12]), "Player".into(), None, None),
    };
    core.secrets.set(&format!("msa-refresh:{uuid}"), refresh)?;
    core.secrets.set(&format!("mc-token:{uuid}"), &s.access_token)?;
    if !s.xuid.is_empty() {
        let _ = core.db.kv_set(&format!("xuid:{uuid}"), &s.xuid);
    }
    let t = now();
    core.db.with_tx(|tx| {
        tx.execute("UPDATE accounts SET active=0", [])?;
        tx.execute(
            "INSERT INTO accounts(uuid,name,skin_url,cape_url,owns_game,added_at,last_used,active,access_expires_at)
             VALUES(?1,?2,?3,?4,?5,?6,?6,1,?7)
             ON CONFLICT(uuid) DO UPDATE SET name=excluded.name, skin_url=excluded.skin_url, cape_url=excluded.cape_url,
               owns_game=excluded.owns_game, active=1, access_expires_at=excluded.access_expires_at",
            rusqlite::params![uuid, name, skin, cape, s.owns as i64, t, s.expires_at],
        )
    })?;
    core.sink.emit(Event::AccountsChanged);
    get(core, &uuid)
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<Account> {
    Ok(Account {
        uuid: r.get(0)?,
        name: r.get(1)?,
        skin_url: r.get(2)?,
        cape_url: r.get(3)?,
        owns_game: r.get::<_, i64>(4)? != 0,
        added_at: r.get(5)?,
        last_used: r.get(6)?,
        active: r.get::<_, i64>(7)? != 0,
        access_expires_at: r.get(8)?,
        kind: r.get(9)?,
    })
}

const COLS: &str = "uuid,name,skin_url,cape_url,owns_game,added_at,last_used,active,access_expires_at,kind";

// ---------------------------------------------------------------- offline profiles
//
// Offline profiles play without contacting Minecraft services (LAN, single player, servers in
// offline mode). They are not a way around buying the game: Vesper only creates or launches one
// while a Microsoft account that owns Minecraft: Java Edition is signed in, the same rule other
// established launchers apply.

/// True when a signed-in Microsoft account has a Java Edition profile (verified ownership).
pub fn has_licensed_account(core: &Core) -> Result<bool> {
    Ok(core.db.with(|c| {
        c.query_row("SELECT EXISTS(SELECT 1 FROM accounts WHERE kind='msa' AND owns_game=1)", [], |r| r.get::<_, i64>(0))
    })? != 0)
}

fn require_license(core: &Core) -> Result<()> {
    if has_licensed_account(core)? {
        return Ok(());
    }
    Err(Error::Auth(
        "offline profiles unlock after you sign in with a Microsoft account that owns Minecraft: Java Edition".into(),
    ))
}

/// Validate a player name the way the game does: 3-16 letters, digits or underscores.
pub fn valid_player_name(name: &str) -> bool {
    (3..=16).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// The UUID the game itself gives an offline player: Java's `UUID.nameUUIDFromBytes("OfflinePlayer:" + name)`.
pub fn offline_uuid(name: &str) -> String {
    use md5::{Digest, Md5};
    let mut b: [u8; 16] = Md5::digest(format!("OfflinePlayer:{name}").as_bytes()).into();
    b[6] = (b[6] & 0x0f) | 0x30; // version 3
    b[8] = (b[8] & 0x3f) | 0x80; // IETF variant
    uuid::Uuid::from_bytes(b).simple().to_string()
}

/// Create (or re-select) an offline profile and make it the active account.
pub fn add_offline(core: &Core, name: &str) -> Result<Account> {
    let name = name.trim();
    if !valid_player_name(name) {
        return Err(Error::Invalid("player names use 3 to 16 letters, numbers or underscores".into()));
    }
    require_license(core)?;
    let uuid = offline_uuid(name);
    let t = now();
    core.db.with_tx(|tx| {
        tx.execute("UPDATE accounts SET active=0", [])?;
        tx.execute(
            "INSERT INTO accounts(uuid,name,skin_url,cape_url,owns_game,added_at,last_used,active,access_expires_at,kind)
             VALUES(?1,?2,NULL,NULL,0,?3,NULL,1,0,'offline')
             ON CONFLICT(uuid) DO UPDATE SET active=1",
            rusqlite::params![uuid, name, t],
        )
    })?;
    core.sink.emit(Event::AccountsChanged);
    get(core, &uuid)
}

pub fn list(core: &Core) -> Result<Vec<Account>> {
    core.db.with(|c| {
        let mut st = c.prepare(&format!("SELECT {COLS} FROM accounts ORDER BY active DESC, last_used DESC"))?;
        st.query_map([], row)?.collect()
    })
}

pub fn get(core: &Core, uuid: &str) -> Result<Account> {
    core.db
        .with(|c| c.query_row(&format!("SELECT {COLS} FROM accounts WHERE uuid=?1"), [uuid], row))
        .map_err(|_| Error::NotFound("account".into()))
}

pub fn set_active(core: &Core, uuid: &str) -> Result<()> {
    get(core, uuid)?;
    core.db.with_tx(|tx| {
        tx.execute("UPDATE accounts SET active=0", [])?;
        tx.execute("UPDATE accounts SET active=1 WHERE uuid=?1", [uuid])
    })?;
    core.sink.emit(Event::AccountsChanged);
    Ok(())
}

pub fn remove(core: &Core, uuid: &str) -> Result<()> {
    core.secrets.delete(&format!("msa-refresh:{uuid}"))?;
    core.secrets.delete(&format!("mc-token:{uuid}"))?;
    let _ = core.db.kv_delete(&format!("xuid:{uuid}"));
    core.db.with(|c| c.execute("DELETE FROM accounts WHERE uuid=?1", [uuid]))?;
    // Promote another account if the active one was removed.
    core.db.with(|c| {
        c.execute(
            "UPDATE accounts SET active=1 WHERE uuid=(SELECT uuid FROM accounts ORDER BY last_used DESC LIMIT 1) AND NOT EXISTS(SELECT 1 FROM accounts WHERE active=1)",
            [],
        )
    })?;
    core.sink.emit(Event::AccountsChanged);
    Ok(())
}

/// Refresh tokens for an account using its stored refresh token.
pub async fn refresh(core: &Core, uuid: &str) -> Result<Account> {
    let acc = get(core, uuid)?;
    if acc.kind == KIND_OFFLINE {
        // Nothing to refresh; report whether it can still be used.
        require_license(core)?;
        return Ok(acc);
    }
    let cid = client_id(core)?;
    let rt = core
        .secrets
        .get(&format!("msa-refresh:{uuid}"))?
        .ok_or_else(|| Error::Auth("no stored credentials for this account; sign in again".into()))?;
    let resp = core
        .http
        .post(MS_TOKEN)
        .form(&[("grant_type", "refresh_token"), ("client_id", cid.as_str()), ("refresh_token", rt.as_str()), ("scope", SCOPE)])
        .send()
        .await?;
    if !resp.status().is_success() {
        return Err(Error::Auth("the saved Microsoft session expired; sign in again".into()));
    }
    let ms: MsToken = resp.json().await?;
    let session = minecraft_chain(core, &ms.access_token).await?;
    let new_rt = ms.refresh_token.unwrap_or(rt);
    if let Some(p) = &session.profile
        && p.id != uuid
        && !uuid.starts_with("demo-")
    {
        return Err(Error::Auth("the refreshed session belongs to a different profile".into()));
    }
    store_account(core, &session, &new_rt)
}

/// Credentials for launching with the active account; refreshes when close to expiry.
/// Returns (auth, owns_game). Accounts without ownership launch the official demo.
pub async fn launch_auth(core: &Core) -> Result<(LaunchAuth, bool)> {
    let acc = list(core)?
        .into_iter()
        .find(|a| a.active)
        .ok_or_else(|| Error::Auth("sign in with a Microsoft account to play".into()))?;
    if acc.kind == KIND_OFFLINE {
        require_license(core)?;
        core.db.with(|c| c.execute("UPDATE accounts SET last_used=?1 WHERE uuid=?2", rusqlite::params![now(), acc.uuid]))?;
        let auth = LaunchAuth { name: acc.name.clone(), uuid: acc.uuid.clone(), access_token: "0".into(), xuid: String::new(), user_type: "legacy".into() };
        return Ok((auth, true));
    }
    let acc = if acc.access_expires_at - now() < 300 { refresh(core, &acc.uuid).await? } else { acc };
    let token = core
        .secrets
        .get(&format!("mc-token:{}", acc.uuid))?
        .ok_or_else(|| Error::Auth("stored session missing; sign in again".into()))?;
    core.db.with(|c| c.execute("UPDATE accounts SET last_used=?1 WHERE uuid=?2", rusqlite::params![now(), acc.uuid]))?;
    let xuid = core.db.kv_get(&format!("xuid:{}", acc.uuid))?.unwrap_or_default();
    let uuid = if acc.uuid.starts_with("demo-") { uuid::Uuid::new_v4().simple().to_string() } else { acc.uuid.clone() };
    Ok((LaunchAuth { name: acc.name.clone(), uuid, access_token: token, xuid, user_type: "msa".into() }, acc.owns_game))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthCheck {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

/// Authentication diagnostics: configuration, secret storage, connectivity, token state.
pub async fn diagnostics(core: &Core) -> Vec<AuthCheck> {
    let mut out = Vec::new();
    let cid = core.settings.read().msa_client_id.clone();
    out.push(AuthCheck {
        name: "Client ID".into(),
        ok: !cid.is_empty(),
        detail: if cid.is_empty() { "not configured".into() } else { format!("{}…", &cid[..8.min(cid.len())]) },
    });
    let backend = core.secrets.backend();
    out.push(AuthCheck {
        name: "Credential storage".into(),
        ok: true,
        detail: if backend == "keychain" { "system keychain".into() } else { "restricted file (no keychain available)".into() },
    });
    for (name, url) in [
        ("Microsoft login", "https://login.microsoftonline.com/"),
        ("Xbox Live", "https://user.auth.xboxlive.com/"),
        ("Minecraft services", "https://api.minecraftservices.com/"),
    ] {
        let started = Instant::now();
        let res = core.http.head(url).timeout(Duration::from_secs(8)).send().await;
        out.push(AuthCheck {
            name: name.into(),
            ok: res.is_ok(),
            detail: match res {
                Ok(r) => format!("reachable (HTTP {}, {} ms)", r.status().as_u16(), started.elapsed().as_millis()),
                Err(e) => format!("unreachable: {e}"),
            },
        });
    }
    if let Ok(accs) = list(core) {
        let licensed = has_licensed_account(core).unwrap_or(false);
        for a in accs {
            if a.kind == KIND_OFFLINE {
                out.push(AuthCheck {
                    name: format!("Offline profile {}", a.name),
                    ok: licensed,
                    detail: if licensed {
                        "ready: single player, LAN and offline-mode servers".into()
                    } else {
                        "locked until a Microsoft account that owns the game is signed in".into()
                    },
                });
                continue;
            }
            let has_rt = core.secrets.get(&format!("msa-refresh:{}", a.uuid)).ok().flatten().is_some();
            let left = a.access_expires_at - now();
            out.push(AuthCheck {
                name: format!("Account {}", a.name),
                ok: has_rt,
                detail: if !has_rt {
                    "stored credentials missing — sign in again".into()
                } else if left > 0 {
                    format!("token valid for {} min{}", left / 60, if a.owns_game { "" } else { " (demo only: no game license)" })
                } else {
                    "token expired — will refresh on next launch".into()
                },
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn offline_uuid_matches_the_game() {
        // The game's own offline UUID for "Notch" (UUID.nameUUIDFromBytes("OfflinePlayer:Notch")).
        assert_eq!(offline_uuid("Notch"), "b50ad385829d3141a2167e7d7539ba7f");
    }

    #[test]
    fn player_names() {
        assert!(valid_player_name("Steve_123"));
        assert!(!valid_player_name("ab"));
        assert!(!valid_player_name("seventeen_chars_x"));
        assert!(!valid_player_name("bad name"));
        assert!(!valid_player_name("ñandú"));
    }

    #[test]
    fn offline_profiles_need_a_licensed_microsoft_account() {
        let t = tempfile::tempdir().unwrap();
        let core = Core::new(crate::paths::Paths::at(t.path()), Arc::new(crate::events::NullSink)).unwrap();
        assert!(add_offline(&core, "Builder").is_err());
        // A Microsoft account without the game (demo) does not unlock them either.
        core.db
            .with(|c| c.execute("INSERT INTO accounts(uuid,name,owns_game,added_at,active,access_expires_at) VALUES('demo-x','Player',0,0,1,0)", []))
            .unwrap();
        assert!(add_offline(&core, "Builder").is_err());
        core.db
            .with(|c| c.execute("INSERT INTO accounts(uuid,name,owns_game,added_at,active,access_expires_at) VALUES('abc','Owner',1,0,0,0)", []))
            .unwrap();
        let a = add_offline(&core, "Builder").unwrap();
        assert_eq!(a.kind, KIND_OFFLINE);
        assert!(a.active && !a.owns_game);
        assert_eq!(list(&core).unwrap().iter().filter(|a| a.active).count(), 1);
        // Adding the same name again re-selects it instead of duplicating it.
        add_offline(&core, "Builder").unwrap();
        assert_eq!(list(&core).unwrap().len(), 3);
        // Signing the owner out locks the profile again.
        core.db.with(|c| c.execute("DELETE FROM accounts WHERE uuid='abc'", [])).unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        assert!(rt.block_on(launch_auth(&core)).is_err());
    }
}
