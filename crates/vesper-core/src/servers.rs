//! Server manager: global server library (collections, notes, history), per-instance
//! servers.dat editing, and Server List Ping status/latency checks (with SRV lookup).
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::fsutil;
use crate::instance;
use fastnbt::Value;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub name: String,
    pub address: String,
    pub collection: String,
    pub notes: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub created_at: i64,
    pub last_joined: Option<i64>,
    pub last_status: Option<ServerStatus>,
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub online: bool,
    pub latency_ms: Option<u64>,
    pub version: Option<String>,
    pub protocol: Option<i64>,
    pub players_online: Option<i64>,
    pub players_max: Option<i64>,
    pub player_sample: Vec<String>,
    pub motd: String,
    pub favicon: Option<String>,
    pub modded: Option<String>,
    pub error: Option<String>,
    pub checked_at: i64,
}

fn validate_address(addr: &str) -> Result<()> {
    let a = addr.trim();
    if a.is_empty() || a.len() > 255 || a.chars().any(|c| c.is_whitespace() || c == '/' || c == '\\') {
        return Err(Error::invalid("invalid server address"));
    }
    Ok(())
}

pub fn split_address(addr: &str) -> (String, Option<u16>) {
    let a = addr.trim();
    if let Some(rest) = a.strip_prefix('[')
        && let Some((host, port)) = rest.split_once(']')
    {
        return (host.to_string(), port.trim_start_matches(':').parse().ok());
    }
    match a.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') => match p.parse() {
            Ok(port) => (h.to_string(), Some(port)),
            Err(_) => (a.to_string(), None),
        },
        _ => (a.to_string(), None),
    }
}

// ---------------------------------------------------------------------------
// Server List Ping

fn write_varint(buf: &mut Vec<u8>, mut v: i32) {
    loop {
        let mut b = (v as u32 & 0x7f) as u8;
        v = ((v as u32) >> 7) as i32;
        if v != 0 {
            b |= 0x80;
        }
        buf.push(b);
        if v == 0 {
            break;
        }
    }
}

async fn read_varint<R: AsyncReadExt + Unpin>(r: &mut R) -> Result<i32> {
    let mut out = 0i32;
    for i in 0..5 {
        let b = r.read_u8().await?;
        out |= ((b & 0x7f) as i32) << (7 * i);
        if b & 0x80 == 0 {
            return Ok(out);
        }
    }
    Err(Error::invalid("VarInt too long"))
}

fn packet(id: i32, body: &[u8]) -> Vec<u8> {
    let mut inner = Vec::new();
    write_varint(&mut inner, id);
    inner.extend_from_slice(body);
    let mut out = Vec::new();
    write_varint(&mut out, inner.len() as i32);
    out.extend(inner);
    out
}

async fn resolve(host: &str, port: Option<u16>) -> (String, u16) {
    if let Some(p) = port {
        return (host.to_string(), p);
    }
    if host.parse::<std::net::IpAddr>().is_err()
        && let Ok(resolver) = hickory_resolver::Resolver::builder_tokio().map(|b| b.build())
        && let Ok(srv) = resolver.srv_lookup(format!("_minecraft._tcp.{host}.")).await
        && let Some(rec) = srv.iter().next()
    {
        return (rec.target().to_utf8().trim_end_matches('.').to_string(), rec.port());
    }
    (host.to_string(), 25565)
}

pub async fn ping(address: &str) -> ServerStatus {
    match ping_inner(address).await {
        Ok(s) => s,
        Err(e) => ServerStatus { online: false, error: Some(e.to_string()), checked_at: now(), ..Default::default() },
    }
}

async fn ping_inner(address: &str) -> Result<ServerStatus> {
    validate_address(address)?;
    let (host, port) = split_address(address);
    let (target, port) = resolve(&host, port).await;
    let mut stream = tokio::time::timeout(Duration::from_secs(6), tokio::net::TcpStream::connect((target.as_str(), port)))
        .await
        .map_err(|_| Error::other("connection timed out"))??;
    let _ = stream.set_nodelay(true);
    let mut hs = Vec::new();
    write_varint(&mut hs, -1);
    write_varint(&mut hs, host.len() as i32);
    hs.extend_from_slice(host.as_bytes());
    hs.extend_from_slice(&port.to_be_bytes());
    write_varint(&mut hs, 1);
    stream.write_all(&packet(0, &hs)).await?;
    stream.write_all(&packet(0, &[])).await?;
    let json = tokio::time::timeout(Duration::from_secs(6), async {
        let _len = read_varint(&mut stream).await?;
        let id = read_varint(&mut stream).await?;
        if id != 0 {
            return Err(Error::invalid("unexpected status packet"));
        }
        let slen = read_varint(&mut stream).await?;
        if !(0..=2_000_000).contains(&slen) {
            return Err(Error::invalid("status response too large"));
        }
        let mut buf = vec![0u8; slen as usize];
        stream.read_exact(&mut buf).await?;
        Ok::<_, Error>(String::from_utf8_lossy(&buf).to_string())
    })
    .await
    .map_err(|_| Error::other("status response timed out"))??;
    // Latency via ping/pong.
    let started = Instant::now();
    let mut latency = None;
    if stream.write_all(&packet(1, &(now()).to_be_bytes())).await.is_ok()
        && let Ok(Ok(_)) = tokio::time::timeout(Duration::from_secs(4), async {
            let _len = read_varint(&mut stream).await?;
            let _id = read_varint(&mut stream).await?;
            stream.read_i64().await?;
            Ok::<_, Error>(())
        })
        .await
    {
        latency = Some(started.elapsed().as_millis() as u64);
    }
    let v: serde_json::Value = serde_json::from_str(&json)?;
    let favicon = v["favicon"].as_str().filter(|s| s.starts_with("data:image/png;base64,") && s.len() < 200_000).map(|s| s.to_string());
    let modded = if v.get("forgeData").is_some() || v.get("modinfo").is_some() {
        Some("Forge/NeoForge".to_string())
    } else if v["version"]["name"].as_str().is_some_and(|n| n.to_lowercase().contains("fabric")) {
        Some("Fabric".to_string())
    } else {
        None
    };
    Ok(ServerStatus {
        online: true,
        latency_ms: latency,
        version: v["version"]["name"].as_str().map(|s| s.to_string()),
        protocol: v["version"]["protocol"].as_i64(),
        players_online: v["players"]["online"].as_i64(),
        players_max: v["players"]["max"].as_i64(),
        player_sample: v["players"]["sample"].as_array().into_iter().flatten().filter_map(|p| p["name"].as_str().map(|s| s.to_string())).take(12).collect(),
        motd: crate::content::text_component_plain(&v["description"]),
        favicon,
        modded,
        error: None,
        checked_at: now(),
    })
}

// ---------------------------------------------------------------------------
// Library

fn row(r: &rusqlite::Row) -> rusqlite::Result<Server> {
    Ok(Server {
        id: r.get(0)?,
        name: r.get(1)?,
        address: r.get(2)?,
        collection: r.get(3)?,
        notes: r.get(4)?,
        tags: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default(),
        favorite: r.get::<_, i64>(6)? != 0,
        created_at: r.get(7)?,
        last_joined: r.get(8)?,
        last_status: r.get::<_, Option<String>>(9)?.and_then(|s| serde_json::from_str(&s).ok()),
        icon: r.get(10)?,
    })
}

pub fn list(core: &Core) -> Result<Vec<Server>> {
    core.db.with(|c| {
        let mut st = c.prepare("SELECT id,name,address,collection,notes,tags,favorite,created_at,last_joined,last_status,icon FROM servers ORDER BY favorite DESC, COALESCE(last_joined, created_at) DESC")?;
        st.query_map([], row)?.collect()
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub address: String,
    #[serde(default)]
    pub collection: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub favorite: bool,
}

pub fn upsert(core: &Core, s: ServerInput) -> Result<Server> {
    validate_address(&s.address)?;
    if s.name.trim().is_empty() || s.name.len() > 100 {
        return Err(Error::invalid("server name must be 1–100 characters"));
    }
    let id = s.id.clone().filter(|i| !i.is_empty()).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    core.db.with(|c| {
        c.execute(
            "INSERT INTO servers(id,name,address,collection,notes,tags,favorite,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,address=excluded.address,collection=excluded.collection,notes=excluded.notes,tags=excluded.tags,favorite=excluded.favorite",
            rusqlite::params![id, s.name.trim(), s.address.trim(), s.collection.trim(), s.notes, serde_json::to_string(&s.tags).unwrap_or("[]".into()), s.favorite as i64, now()],
        )
    })?;
    get(core, &id)
}

pub fn get(core: &Core, id: &str) -> Result<Server> {
    core.db
        .with(|c| c.query_row("SELECT id,name,address,collection,notes,tags,favorite,created_at,last_joined,last_status,icon FROM servers WHERE id=?1", [id], row))
        .map_err(|_| Error::NotFound("server".into()))
}

pub fn delete(core: &Core, id: &str) -> Result<()> {
    core.db.with_tx(|tx| {
        tx.execute("DELETE FROM servers WHERE id=?1", [id])?;
        tx.execute("DELETE FROM server_history WHERE server_id=?1", [id])
    })?;
    Ok(())
}

pub fn mark_joined(core: &Core, id: &str) -> Result<()> {
    core.db.with(|c| c.execute("UPDATE servers SET last_joined=?1 WHERE id=?2", rusqlite::params![now(), id]))?;
    Ok(())
}

/// Ping a saved server and record the result in its history.
pub async fn check(core: &Core, id: &str) -> Result<Server> {
    let s = get(core, id)?;
    let status = ping(&s.address).await;
    core.db.with_tx(|tx| {
        tx.execute(
            "UPDATE servers SET last_status=?1, icon=COALESCE(?2, icon) WHERE id=?3",
            rusqlite::params![serde_json::to_string(&status).unwrap_or_default(), status.favicon, id],
        )?;
        tx.execute(
            "INSERT INTO server_history(server_id,checked_at,online,players,latency_ms) VALUES(?1,?2,?3,?4,?5)",
            rusqlite::params![id, status.checked_at, status.online as i64, status.players_online, status.latency_ms.map(|l| l as i64)],
        )?;
        tx.execute("DELETE FROM server_history WHERE server_id=?1 AND checked_at < ?2", rusqlite::params![id, now() - 30 * 86400])
    })?;
    get(core, id)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub checked_at: i64,
    pub online: bool,
    pub players: Option<i64>,
    pub latency_ms: Option<i64>,
}

pub fn history(core: &Core, id: &str) -> Result<Vec<HistoryPoint>> {
    core.db.with(|c| {
        let mut st = c.prepare("SELECT checked_at,online,players,latency_ms FROM server_history WHERE server_id=?1 ORDER BY checked_at DESC LIMIT 200")?;
        st.query_map([id], |r| Ok(HistoryPoint { checked_at: r.get(0)?, online: r.get::<_, i64>(1)? != 0, players: r.get(2)?, latency_ms: r.get(3)? }))?.collect()
    })
}

// ---------------------------------------------------------------------------
// servers.dat

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatServer {
    pub name: String,
    pub ip: String,
    pub icon: Option<String>,
    pub hidden: bool,
}

fn dat_path(core: &Core, inst: &str) -> Result<std::path::PathBuf> {
    Ok(instance::game_dir(core, inst)?.join("servers.dat"))
}

fn read_dat_value(core: &Core, inst: &str) -> Result<Value> {
    let p = dat_path(core, inst)?;
    if !p.exists() {
        return Ok(Value::Compound(HashMap::from([("servers".to_string(), Value::List(vec![]))])));
    }
    Ok(fastnbt::from_bytes(&std::fs::read(p)?)?)
}

pub fn read_dat(core: &Core, inst: &str) -> Result<Vec<DatServer>> {
    let v = read_dat_value(core, inst)?;
    let mut out = Vec::new();
    if let Value::Compound(m) = v
        && let Some(Value::List(list)) = m.get("servers")
    {
        for s in list {
            if let Value::Compound(c) = s {
                let get = |k: &str| match c.get(k) {
                    Some(Value::String(s)) => Some(s.clone()),
                    _ => None,
                };
                out.push(DatServer {
                    name: get("name").unwrap_or_default(),
                    ip: get("ip").unwrap_or_default(),
                    icon: get("icon").map(|i| format!("data:image/png;base64,{i}")),
                    hidden: matches!(c.get("hidden"), Some(Value::Byte(1))),
                });
            }
        }
    }
    Ok(out)
}

pub fn write_dat(core: &Core, inst: &str, servers: &[DatServer]) -> Result<()> {
    if core.games.is_running(inst) {
        return Err(Error::invalid("the game rewrites servers.dat while running; stop it first"));
    }
    let list = servers
        .iter()
        .map(|s| {
            validate_address(&s.ip)?;
            let mut c = HashMap::new();
            c.insert("name".to_string(), Value::String(s.name.clone()));
            c.insert("ip".to_string(), Value::String(s.ip.trim().to_string()));
            if let Some(icon) = s.icon.as_ref().and_then(|i| i.strip_prefix("data:image/png;base64,")) {
                c.insert("icon".to_string(), Value::String(icon.to_string()));
            }
            if s.hidden {
                c.insert("hidden".to_string(), Value::Byte(1));
            }
            Ok(Value::Compound(c))
        })
        .collect::<Result<Vec<_>>>()?;
    let root = Value::Compound(HashMap::from([("servers".to_string(), Value::List(list))]));
    let p = dat_path(core, inst)?;
    if p.exists() {
        let _ = std::fs::copy(&p, p.with_extension("dat_old"));
    }
    fsutil::atomic_write(&p, &fastnbt::to_bytes(&root)?)
}

/// Add a library server to an instance's in-game list (no duplicates).
pub fn add_to_instance(core: &Core, inst: &str, server_id: &str) -> Result<()> {
    let s = get(core, server_id)?;
    let mut list = read_dat(core, inst)?;
    if list.iter().any(|d| d.ip.eq_ignore_ascii_case(&s.address)) {
        return Ok(());
    }
    list.push(DatServer { name: s.name, ip: s.address, icon: s.icon, hidden: false });
    write_dat(core, inst, &list)
}

/// Import every server from an instance's servers.dat into the library.
pub fn import_from_instance(core: &Core, inst: &str, collection: &str) -> Result<usize> {
    let existing: Vec<String> = list(core)?.into_iter().map(|s| s.address.to_lowercase()).collect();
    let mut n = 0;
    for d in read_dat(core, inst)? {
        if d.ip.is_empty() || existing.contains(&d.ip.to_lowercase()) {
            continue;
        }
        upsert(core, ServerInput { id: None, name: if d.name.is_empty() { d.ip.clone() } else { d.name }, address: d.ip, collection: collection.into(), notes: String::new(), tags: vec![], favorite: false })?;
        n += 1;
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn addresses() {
        assert_eq!(split_address("mc.example.com"), ("mc.example.com".into(), None));
        assert_eq!(split_address("mc.example.com:25570"), ("mc.example.com".into(), Some(25570)));
        assert_eq!(split_address("[::1]:25565"), ("::1".into(), Some(25565)));
        assert!(validate_address("bad address").is_err());
    }
    #[test]
    fn varints() {
        let mut b = Vec::new();
        write_varint(&mut b, 300);
        assert_eq!(b, vec![0xac, 0x02]);
        let mut b = Vec::new();
        write_varint(&mut b, -1);
        assert_eq!(b, vec![0xff, 0xff, 0xff, 0xff, 0x0f]);
    }
    #[tokio::test]
    async fn ping_closed_port_reports_offline() {
        let s = ping("127.0.0.1:1").await;
        assert!(!s.online);
        assert!(s.error.is_some());
    }
}
