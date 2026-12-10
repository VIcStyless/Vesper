//! Automation engine: user-defined rules (trigger → conditions → actions), a scheduler tick,
//! run history, and the confirm-first cleanup tool.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::events::Event;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    BeforeLaunch,
    Exited,
    Crashed,
    BeforeUpdate,
    LauncherStarted,
    Schedule,
}

impl Trigger {
    pub fn key(&self) -> &'static str {
        match self {
            Trigger::BeforeLaunch => "beforeLaunch",
            Trigger::Exited => "exited",
            Trigger::Crashed => "crashed",
            Trigger::BeforeUpdate => "beforeUpdate",
            Trigger::LauncherStarted => "launcherStarted",
            Trigger::Schedule => "schedule",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerDef {
    pub kind: String,
    #[serde(default)]
    pub interval_minutes: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Condition {
    /// instance | loader | tag | group | minecraft
    pub kind: String,
    pub value: String,
    #[serde(default)]
    pub negate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    /// snapshot | notify | checkUpdates | analyze | organizeScreenshots | cleanupScan | launch | checkMinecraft | identifyContent
    pub kind: String,
    #[serde(default)]
    pub params: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    pub trigger: TriggerDef,
    #[serde(default)]
    pub conditions: Vec<Condition>,
    pub actions: Vec<Action>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub last_run_at: Option<i64>,
}
fn yes() -> bool {
    true
}

const TRIGGERS: &[&str] = &["beforeLaunch", "exited", "crashed", "beforeUpdate", "launcherStarted", "schedule"];
const ACTIONS: &[&str] = &["snapshot", "notify", "checkUpdates", "analyze", "organizeScreenshots", "cleanupScan", "launch", "checkMinecraft", "identifyContent"];

fn validate(a: &Automation) -> Result<()> {
    if a.name.trim().is_empty() {
        return Err(Error::invalid("automation name required"));
    }
    if !TRIGGERS.contains(&a.trigger.kind.as_str()) {
        return Err(Error::invalid(format!("unknown trigger {}", a.trigger.kind)));
    }
    if a.trigger.kind == "schedule" && a.trigger.interval_minutes.unwrap_or(0) < 5 {
        return Err(Error::invalid("scheduled automations must run at most every 5 minutes"));
    }
    if a.actions.is_empty() {
        return Err(Error::invalid("add at least one action"));
    }
    for act in &a.actions {
        if !ACTIONS.contains(&act.kind.as_str()) {
            return Err(Error::invalid(format!("unknown action {}", act.kind)));
        }
        if act.kind == "launch" && !matches!(a.trigger.kind.as_str(), "launcherStarted" | "schedule") {
            return Err(Error::invalid("the launch action is only available for launcher-start and scheduled triggers"));
        }
    }
    Ok(())
}

pub fn list(core: &Core) -> Result<Vec<Automation>> {
    core.db.with(|c| {
        let mut st = c.prepare("SELECT id,name,enabled,definition,created_at,last_run_at FROM automations ORDER BY created_at")?;
        let rows = st.query_map([], |r| {
            let def: String = r.get(3)?;
            let mut a: Automation = serde_json::from_str(&def).map_err(|e| rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(e)))?;
            a.id = r.get(0)?;
            a.name = r.get(1)?;
            a.enabled = r.get::<_, i64>(2)? != 0;
            a.created_at = r.get(4)?;
            a.last_run_at = r.get(5)?;
            Ok(a)
        })?;
        rows.collect()
    })
}

pub fn save(core: &Core, mut a: Automation) -> Result<Automation> {
    validate(&a)?;
    if a.id.is_empty() {
        a.id = uuid::Uuid::new_v4().to_string();
        a.created_at = now();
    }
    let def = serde_json::to_string(&a)?;
    core.db.with(|c| {
        c.execute(
            "INSERT INTO automations(id,name,enabled,definition,created_at) VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, enabled=excluded.enabled, definition=excluded.definition",
            rusqlite::params![a.id, a.name, a.enabled as i64, def, a.created_at],
        )
    })?;
    Ok(a)
}

pub fn delete(core: &Core, id: &str) -> Result<()> {
    core.db.with(|c| c.execute("DELETE FROM automations WHERE id=?1", [id]))?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub automation_id: String,
    pub ran_at: i64,
    pub trigger: String,
    pub ok: bool,
    pub message: String,
}

pub fn history(core: &Core, limit: u32) -> Result<Vec<Run>> {
    core.db.with(|c| {
        let mut st = c.prepare("SELECT automation_id,ran_at,trigger,ok,message FROM automation_runs ORDER BY ran_at DESC LIMIT ?1")?;
        st.query_map([limit], |r| Ok(Run { automation_id: r.get(0)?, ran_at: r.get(1)?, trigger: r.get(2)?, ok: r.get::<_, i64>(3)? != 0, message: r.get(4)? }))?.collect()
    })
}

/// Built-in templates the UI offers as starting points.
pub fn templates() -> Vec<Automation> {
    let a = |name: &str, trigger: &str, interval: Option<u32>, actions: Vec<(&str, Vec<(&str, &str)>)>| Automation {
        id: String::new(),
        name: name.into(),
        enabled: true,
        trigger: TriggerDef { kind: trigger.into(), interval_minutes: interval },
        conditions: vec![],
        actions: actions
            .into_iter()
            .map(|(k, p)| Action { kind: k.into(), params: p.into_iter().map(|(a, b)| (a.to_string(), b.to_string())).collect() })
            .collect(),
        created_at: 0,
        last_run_at: None,
    };
    vec![
        a("Back up before updating content", "beforeUpdate", None, vec![("snapshot", vec![("label", "Before update")])]),
        a("Daily mod update check", "schedule", Some(1440), vec![("checkUpdates", vec![])]),
        a("Check for new Minecraft versions", "schedule", Some(360), vec![("checkMinecraft", vec![])]),
        a("Organize screenshots after playing", "exited", None, vec![("organizeScreenshots", vec![])]),
        a("Diagnose after a crash", "crashed", None, vec![("analyze", vec![]), ("notify", vec![("title", "Conflict analysis finished"), ("body", "Open the instance to see the report.")])]),
        a("Weekly cleanup suggestion", "schedule", Some(10080), vec![("cleanupScan", vec![])]),
    ]
}

fn conditions_hold(core: &Core, a: &Automation, instance_id: Option<&str>) -> bool {
    for c in &a.conditions {
        let inst = instance_id.and_then(|i| crate::instance::load(core, i).ok());
        let ok = match c.kind.as_str() {
            "instance" => instance_id == Some(c.value.as_str()),
            "loader" => inst.as_ref().is_some_and(|i| i.loader.as_str() == c.value),
            "tag" => inst.as_ref().is_some_and(|i| i.tags.iter().any(|t| t == &c.value)),
            "group" => inst.as_ref().is_some_and(|i| i.group == c.value),
            "minecraft" => inst.as_ref().is_some_and(|i| i.minecraft == c.value),
            _ => false,
        };
        if ok == c.negate {
            return false;
        }
    }
    true
}

async fn run_action(core: &Core, act: &Action, instance_id: Option<&str>) -> Result<String> {
    let p = |k: &str| act.params.get(k).cloned().unwrap_or_default();
    let target = act.params.get("instance").cloned().filter(|s| !s.is_empty()).or_else(|| instance_id.map(|s| s.to_string()));
    match act.kind.as_str() {
        "snapshot" => {
            let id = target.ok_or_else(|| Error::invalid("no instance for snapshot"))?;
            let s = crate::snapshot::create(core, &id, &if p("label").is_empty() { "Automation".into() } else { p("label") }, "auto", p("worlds") == "true").await?;
            Ok(format!("snapshot {} created", s.id))
        }
        "notify" => {
            crate::notify::push(core, "automation", "info", &p("title"), &p("body"), instance_id.map(|i| format!("instance:{i}")));
            Ok("notification sent".into())
        }
        "checkUpdates" => {
            let ids: Vec<String> = match target {
                Some(t) => vec![t],
                None => crate::instance::list(core)?.into_iter().filter(|i| !i.archived).map(|i| i.id).collect(),
            };
            let mut total = 0;
            for id in &ids {
                let ups = crate::content::check_updates(core, id).await.unwrap_or_default();
                if !ups.is_empty() {
                    total += ups.len();
                    crate::notify::push(core, "update", "info", &format!("{} update(s) available", ups.len()), &format!("Instance {id}"), Some(format!("instance:{id}")));
                }
            }
            Ok(format!("{total} update(s) across {} instance(s)", ids.len()))
        }
        "analyze" => {
            let id = target.ok_or_else(|| Error::invalid("no instance to analyze"))?;
            let r = crate::analyzer::analyze(core, &id)?;
            let errors = r.issues.iter().filter(|i| i.severity == "error").count();
            if errors > 0 {
                crate::notify::push(core, "content", "warning", &format!("{errors} mod problem(s) found"), &r.issues[0].title, Some(format!("instance:{id}")));
            }
            Ok(format!("{} issue(s)", r.issues.len()))
        }
        "organizeScreenshots" => {
            let ids: Vec<String> = match target {
                Some(t) => vec![t],
                None => crate::instance::list(core)?.into_iter().map(|i| i.id).collect(),
            };
            let mut moved = 0;
            for id in ids {
                moved += organize_screenshots(core, &id)?;
            }
            Ok(format!("{moved} screenshot(s) organized"))
        }
        "cleanupScan" => {
            let s = cleanup_scan(core)?;
            if s.total_bytes > 50 * 1024 * 1024 {
                crate::notify::push(
                    core,
                    "automation",
                    "info",
                    "Cleanup available",
                    &format!("{} MB of temporary files can be removed. Review and confirm in Tools → Cleanup.", s.total_bytes / 1_048_576),
                    Some("tool:cleanup".into()),
                );
            }
            Ok(format!("{} MB reclaimable", s.total_bytes / 1_048_576))
        }
        "launch" => {
            let id = target.ok_or_else(|| Error::invalid("no instance to launch"))?;
            core.request_launch(&id)?;
            Ok(format!("launch of {id} requested"))
        }
        "checkMinecraft" => {
            let m = crate::minecraft::manifest::fetch(&core.http, &core.paths, true).await?;
            let seen = core.db.kv_get("last-seen-release")?.unwrap_or_default();
            let seen_snap = core.db.kv_get("last-seen-snapshot")?.unwrap_or_default();
            let mut msg = format!("latest {} / {}", m.latest.release, m.latest.snapshot);
            if !seen.is_empty() && seen != m.latest.release {
                crate::notify::push(core, "update", "success", &format!("Minecraft {} is out", m.latest.release), "A new release is available to install.", None);
                msg.push_str(" (new release)");
            }
            if !seen_snap.is_empty() && seen_snap != m.latest.snapshot && core.settings().show_snapshots {
                crate::notify::push(core, "update", "info", &format!("Snapshot {} is out", m.latest.snapshot), "", None);
            }
            core.db.kv_set("last-seen-release", &m.latest.release)?;
            core.db.kv_set("last-seen-snapshot", &m.latest.snapshot)?;
            Ok(msg)
        }
        "identifyContent" => {
            let id = target.ok_or_else(|| Error::invalid("no instance"))?;
            Ok(format!("{} file(s) identified", crate::content::identify(core, &id).await?))
        }
        other => Err(Error::invalid(format!("unknown action {other}"))),
    }
}

/// Fire every enabled automation matching the trigger.
pub async fn fire(core: &Core, trigger: Trigger, instance_id: Option<&str>) {
    let Ok(all) = list(core) else { return };
    for a in all.into_iter().filter(|a| a.enabled && a.trigger.kind == trigger.key()) {
        run_one(core, &a, trigger.key(), instance_id).await;
    }
}

pub async fn run_one(core: &Core, a: &Automation, trigger: &str, instance_id: Option<&str>) -> (bool, String) {
    if !conditions_hold(core, a, instance_id) {
        return (true, "conditions not met".into());
    }
    let mut ok = true;
    let mut messages = Vec::new();
    for act in &a.actions {
        match run_action(core, act, instance_id).await {
            Ok(m) => messages.push(m),
            Err(e) => {
                ok = false;
                messages.push(format!("{} failed: {e}", act.kind));
                break;
            }
        }
    }
    let message = messages.join("; ");
    let _ = core.db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO automation_runs(automation_id,ran_at,trigger,ok,message) VALUES(?1,?2,?3,?4,?5)",
            rusqlite::params![a.id, now(), trigger, ok as i64, message],
        )?;
        tx.execute("UPDATE automations SET last_run_at=?1 WHERE id=?2", rusqlite::params![now(), a.id])?;
        tx.execute("DELETE FROM automation_runs WHERE id NOT IN (SELECT id FROM automation_runs ORDER BY ran_at DESC LIMIT 1000)", [])
    });
    if !ok {
        crate::notify::push(core, "automation", "error", &format!("Automation “{}” failed", a.name), &message, None);
    }
    core.sink.emit(Event::AutomationRan { automation_id: a.id.clone(), ok, message: message.clone() });
    (ok, message)
}

/// Called every minute by the shell: scheduled automations and scheduled instance backups.
pub async fn tick(core: &Core) {
    let t = now();
    if let Ok(all) = list(core) {
        for a in all.into_iter().filter(|a| a.enabled && a.trigger.kind == "schedule") {
            let interval = a.trigger.interval_minutes.unwrap_or(60).max(5) as i64 * 60;
            if t - a.last_run_at.unwrap_or(a.created_at) >= interval {
                run_one(core, &a, "schedule", None).await;
            }
        }
    }
    if let Ok(insts) = crate::instance::list(core) {
        for i in insts.into_iter().filter(|i| i.backups.interval_hours > 0 && !i.archived) {
            if core.games.is_running(&i.id) {
                continue;
            }
            let key = format!("last-scheduled-backup:{}", i.id);
            let last: i64 = core.db.kv_get(&key).ok().flatten().and_then(|s| s.parse().ok()).unwrap_or(0);
            if t - last >= i.backups.interval_hours as i64 * 3600 {
                let _ = core.db.kv_set(&key, &t.to_string());
                if let Err(e) = crate::snapshot::create(core, &i.id, "Scheduled backup", "scheduled", i.backups.include_worlds).await {
                    crate::notify::push(core, "backup", "error", "Scheduled backup failed", &format!("{}: {e}", i.name), Some(format!("instance:{}", i.id)));
                }
            }
        }
    }
}

/// Move loose screenshots into YYYY-MM folders.
pub fn organize_screenshots(core: &Core, inst: &str) -> Result<usize> {
    let dir = crate::instance::game_dir(core, inst)?.join("screenshots");
    let mut n = 0;
    for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        let p = e.path();
        if !p.is_file() || p.extension().is_none_or(|x| x != "png") {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        // Minecraft names screenshots "YYYY-MM-DD_HH.MM.SS.png".
        let folder = if name.len() >= 7 && name.as_bytes()[4] == b'-' && name[..4].chars().all(|c| c.is_ascii_digit()) {
            name[..7].to_string()
        } else {
            let t: chrono::DateTime<chrono::Local> = e.metadata()?.modified()?.into();
            t.format("%Y-%m").to_string()
        };
        let target = dir.join(&folder);
        std::fs::create_dir_all(&target)?;
        std::fs::rename(&p, target.join(&name))?;
        n += 1;
    }
    Ok(n)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupItem {
    pub id: String,
    pub label: String,
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupScan {
    pub items: Vec<CleanupItem>,
    pub total_bytes: u64,
}

/// List removable temporary data. Nothing is deleted until `cleanup_run` is confirmed.
pub fn cleanup_scan(core: &Core) -> Result<CleanupScan> {
    let mut items = Vec::new();
    let mut add = |id: &str, label: &str, path: std::path::PathBuf| {
        if path.exists() {
            let bytes = crate::fsutil::dir_size(&path);
            if bytes > 0 {
                items.push(CleanupItem { id: id.into(), label: label.into(), path: path.to_string_lossy().to_string(), bytes });
            }
        }
    };
    add("natives", "Extracted native libraries", core.paths.natives_root());
    add("installers", "Downloaded loader installers", core.paths.cache().join("installers"));
    let old_trash = core.paths.trash();
    add("trash", "Deleted instances, worlds and content (trash)", old_trash);
    if let Ok(insts) = crate::instance::list(core) {
        let mut logs = 0u64;
        for i in insts {
            if let Ok(gd) = crate::instance::game_dir(core, &i.id) {
                for sub in ["logs", "crash-reports"] {
                    for e in std::fs::read_dir(gd.join(sub)).into_iter().flatten().flatten() {
                        if e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|el| el.as_secs() > 30 * 86400) {
                            logs += e.metadata().map(|m| m.len()).unwrap_or(0);
                        }
                    }
                }
            }
        }
        if logs > 0 {
            items.push(CleanupItem { id: "old-logs".into(), label: "Game logs older than 30 days".into(), path: String::new(), bytes: logs });
        }
    }
    let total_bytes = items.iter().map(|i| i.bytes).sum();
    Ok(CleanupScan { items, total_bytes })
}

pub fn cleanup_run(core: &Core, ids: &[String]) -> Result<u64> {
    if ids.iter().any(|i| !["natives", "installers", "trash", "old-logs"].contains(&i.as_str())) {
        return Err(Error::invalid("unknown cleanup item"));
    }
    let mut freed = 0u64;
    let clear_dir = |p: std::path::PathBuf| -> Result<u64> {
        let size = crate::fsutil::dir_size(&p);
        for e in std::fs::read_dir(&p).into_iter().flatten().flatten() {
            let ep = e.path();
            if ep.is_dir() { std::fs::remove_dir_all(&ep)? } else { std::fs::remove_file(&ep)? }
        }
        Ok(size)
    };
    for id in ids {
        freed += match id.as_str() {
            "natives" => {
                if !core.games.list().is_empty() {
                    return Err(Error::invalid("close running games before clearing natives"));
                }
                clear_dir(core.paths.natives_root())?
            }
            "installers" => clear_dir(core.paths.cache().join("installers"))?,
            "trash" => clear_dir(core.paths.trash())?,
            "old-logs" => {
                let mut n = 0;
                for i in crate::instance::list(core)? {
                    let gd = crate::instance::game_dir(core, &i.id)?;
                    for sub in ["logs", "crash-reports"] {
                        for e in std::fs::read_dir(gd.join(sub)).into_iter().flatten().flatten() {
                            if e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|el| el.as_secs() > 30 * 86400) && e.path().is_file() {
                                n += e.metadata().map(|m| m.len()).unwrap_or(0);
                                std::fs::remove_file(e.path())?;
                            }
                        }
                    }
                }
                n
            }
            _ => 0,
        };
    }
    Ok(freed)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn templates_are_valid() {
        for t in templates() {
            validate(&t).unwrap();
        }
        let mut bad = templates().remove(0);
        bad.actions.push(Action { kind: "launch".into(), params: BTreeMap::new() });
        assert!(validate(&bad).is_err());
    }
}
