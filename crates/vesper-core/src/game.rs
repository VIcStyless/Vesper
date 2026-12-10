//! Launching and supervising game processes: natives, command line, logs, sessions, crashes.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::events::Event;
use crate::minecraft::launch::{self, CommandSpec, QuickPlay};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};

const LOG_CAPACITY: usize = 8000;

pub struct RunningGame {
    pub instance_id: String,
    pub pid: Option<u32>,
    pub started_at: i64,
    pub logs: VecDeque<String>,
    pub stop_requested: bool,
    kill: Option<tokio::sync::oneshot::Sender<()>>,
}

#[derive(Default)]
pub struct GameManager {
    running: Mutex<HashMap<String, Arc<Mutex<RunningGame>>>>,
    /// Logs of the most recent finished run per instance (for the log viewer and diagnostics).
    last_logs: Mutex<HashMap<String, Vec<String>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInfo {
    pub instance_id: String,
    pub pid: Option<u32>,
    pub started_at: i64,
}

impl GameManager {
    pub fn is_running(&self, id: &str) -> bool {
        self.running.lock().contains_key(id)
    }
    pub fn list(&self) -> Vec<RunningInfo> {
        self.running
            .lock()
            .values()
            .map(|g| {
                let g = g.lock();
                RunningInfo { instance_id: g.instance_id.clone(), pid: g.pid, started_at: g.started_at }
            })
            .collect()
    }
    pub fn logs(&self, id: &str) -> Vec<String> {
        if let Some(g) = self.running.lock().get(id) {
            return g.lock().logs.iter().cloned().collect();
        }
        self.last_logs.lock().get(id).cloned().unwrap_or_default()
    }
    pub fn stop(&self, id: &str) -> bool {
        if let Some(g) = self.running.lock().get(id) {
            let mut g = g.lock();
            g.stop_requested = true;
            if let Some(k) = g.kill.take() {
                let _ = k.send(());
                return true;
            }
        }
        false
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LaunchOptions {
    pub server: Option<String>,
    pub world: Option<String>,
    pub verify: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchResult {
    pub instance_id: String,
    pub pid: Option<u32>,
    pub demo: bool,
    pub java: String,
    pub command_preview: String,
}

fn emit_state(core: &Core, id: &str, state: &str, exit_code: Option<i32>, crash_id: Option<String>) {
    core.sink.emit(Event::GameState { instance_id: id.to_string(), state: state.into(), exit_code, crash_id });
}

/// Extract native libraries for this run into a fresh directory.
pub fn extract_natives(installed: &crate::minecraft::install::Installed, dir: &Path) -> Result<()> {
    if dir.exists() {
        std::fs::remove_dir_all(dir)?;
    }
    std::fs::create_dir_all(dir)?;
    for lib in installed.libraries.iter().filter(|l| l.native) {
        let file = std::fs::File::open(&lib.path).map_err(|e| Error::other(format!("native library {}: {e}", lib.path.display())))?;
        let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            let name = entry.name().replace('\\', "/");
            if entry.is_dir() || name.starts_with("META-INF/") || lib.exclude.iter().any(|ex| name.starts_with(ex.as_str())) {
                continue;
            }
            let lower = name.to_ascii_lowercase();
            if !(lower.ends_with(".so") || lower.ends_with(".dll") || lower.ends_with(".dylib") || lower.ends_with(".jnilib") || lower.contains(".so.")) {
                continue;
            }
            // Flatten: LWJGL looks for natives directly in java.library.path.
            let Some(fname) = Path::new(&name).file_name() else { continue };
            let out = dir.join(fname);
            let mut f = std::fs::File::create(&out)?;
            std::io::copy(&mut entry, &mut f)?;
        }
    }
    Ok(())
}

/// Converts Minecraft's log4j XMLLayout stdout (used with Mojang's logging configs) into
/// readable "[HH:MM:SS] [thread/LEVEL]: message" lines. Plain lines pass through unchanged.
#[derive(Default)]
pub struct Log4jXml {
    buf: Option<String>,
}

impl Log4jXml {
    pub fn feed(&mut self, line: String) -> Vec<String> {
        let trimmed = line.trim_start();
        if self.buf.is_none() {
            if trimmed.starts_with("<log4j:Event ") {
                self.buf = Some(String::new());
            } else {
                return vec![line];
            }
        }
        let buf = self.buf.as_mut().expect("buffer");
        buf.push_str(&line);
        buf.push('\n');
        if !trimmed.contains("</log4j:Event>") {
            if buf.len() > 2_000_000 {
                return vec![self.buf.take().unwrap_or_default()];
            }
            return vec![];
        }
        let ev = self.buf.take().unwrap_or_default();
        Self::render(&ev)
    }

    fn attr<'a>(ev: &'a str, name: &str) -> &'a str {
        let key = format!("{name}=\"");
        ev.find(&key).and_then(|i| ev[i + key.len()..].split('"').next()).unwrap_or("")
    }

    fn cdata<'a>(ev: &'a str, tag: &str) -> Option<&'a str> {
        let open = format!("<log4j:{tag}><![CDATA[");
        let start = ev.find(&open)? + open.len();
        let end = ev[start..].find("]]></log4j:")? + start;
        Some(&ev[start..end])
    }

    fn render(ev: &str) -> Vec<String> {
        let ts: i64 = Self::attr(ev, "timestamp").parse().unwrap_or(0);
        let time = chrono::DateTime::from_timestamp_millis(ts)
            .map(|t| t.with_timezone(&chrono::Local).format("%H:%M:%S").to_string())
            .unwrap_or_default();
        let level = Self::attr(ev, "level");
        let thread = Self::attr(ev, "thread");
        let msg = Self::cdata(ev, "Message").unwrap_or("");
        let mut out: Vec<String> = Vec::new();
        for (i, l) in msg.lines().enumerate() {
            if i == 0 {
                out.push(format!("[{time}] [{thread}/{level}]: {l}"));
            } else {
                out.push(l.to_string());
            }
        }
        if out.is_empty() {
            out.push(format!("[{time}] [{thread}/{level}]: "));
        }
        if let Some(t) = Self::cdata(ev, "Throwable") {
            out.extend(t.lines().map(|l| l.to_string()));
        }
        out
    }
}

fn split_args(s: &str) -> Vec<String> {
    // Shell-like split supporting double/single quotes.
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut has = false;
    for c in s.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), c) => cur.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                has = true
            }
            (None, c) if c.is_whitespace() => {
                if has || !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                    has = false;
                }
            }
            (None, c) => cur.push(c),
        }
    }
    if has || !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn which(bin: &str) -> Option<std::path::PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(bin)).find(|p| p.is_file())
}

/// Launch an instance. Returns once the process has started; supervision continues in the background.
pub async fn launch(core: Arc<Core>, instance_id: &str, opts: LaunchOptions) -> Result<LaunchResult> {
    if core.games.is_running(instance_id) {
        return Err(Error::invalid("this instance is already running"));
    }
    let mut inst = crate::instance::load(&core, instance_id)?;
    emit_state(&core, instance_id, "preparing", None, None);
    let res = launch_inner(core.clone(), &mut inst, opts).await;
    if let Err(e) = &res {
        emit_state(&core, instance_id, "failed", None, None);
        crate::notify::push(&core, "crash", "error", &format!("Could not launch {}", inst.name), &e.to_string(), Some(format!("instance:{instance_id}")));
    }
    res
}

async fn launch_inner(core: Arc<Core>, inst: &mut crate::instance::Instance, opts: LaunchOptions) -> Result<LaunchResult> {
    let id = inst.id.clone();
    let settings = core.settings();

    // Account first: no point downloading gigabytes if the user is not signed in.
    let (auth, owns) = crate::accounts::launch_auth(&core).await?;
    let demo = !owns;

    crate::automation::fire(&core, crate::automation::Trigger::BeforeLaunch, Some(&id)).await;
    if inst.backups.before_launch {
        let _ = crate::snapshot::create(&core, &id, "Before launch", "auto", inst.backups.include_worlds).await;
    }

    let installed = crate::instance::ensure_installed(&core, inst, opts.verify).await?;
    let game_dir = crate::instance::game_dir(&core, &id)?;
    std::fs::create_dir_all(&game_dir)?;

    // Java selection.
    let (major, component) = crate::minecraft::version::required_java(&installed.version);
    let java = match &inst.java.path {
        Some(p) if !p.is_empty() => {
            let path = std::path::PathBuf::from(p);
            if !path.is_file() {
                return Err(Error::NotFound(format!("configured Java executable {p}")));
            }
            path
        }
        _ => {
            let installs = crate::java::detect(&core).await;
            match crate::java::pick(&installs, major) {
                Some(j) => std::path::PathBuf::from(j.path),
                None if settings.java_auto_download => std::path::PathBuf::from(crate::java::install_runtime(&core, &component, major).await?.path),
                None => {
                    return Err(Error::NotFound(format!(
                        "a Java {major} runtime (enable automatic Java downloads or install one in the Java manager)"
                    )));
                }
            }
        }
    };
    let java = crate::java::launch_binary(&java);

    let natives = core.paths.natives_root().join(&id);
    {
        let installed = installed.clone();
        let natives = natives.clone();
        tokio::task::spawn_blocking(move || extract_natives(&installed, &natives)).await??;
    }
    let game_assets = crate::minecraft::install::prepare_virtual_assets(&core, &installed, &game_dir)?;

    let max_mem = inst.java.max_memory_mb.unwrap_or(settings.default_memory_mb);
    let min_mem = inst.java.min_memory_mb.unwrap_or((max_mem / 4).max(512));
    let mut extra_jvm = Vec::new();
    if let Some(profile) = inst.performance_profile.as_deref().and_then(crate::perf::profile) {
        extra_jvm.extend(profile.jvm_args.iter().map(|s| s.to_string()));
    }
    extra_jvm.extend(split_args(&settings.default_jvm_args));
    extra_jvm.extend(split_args(&inst.java.jvm_args));
    let mut extra_game = split_args(&inst.java.game_args);
    if inst.window.fullscreen {
        extra_game.push("--fullscreen".into());
    }
    let resolution = if inst.window.fullscreen {
        None
    } else {
        Some((inst.window.width.unwrap_or(settings.default_width), inst.window.height.unwrap_or(settings.default_height)))
    };
    let quick_play = match (&opts.server, &opts.world) {
        (Some(s), _) if !s.trim().is_empty() => Some(QuickPlay::Multiplayer(s.trim().to_string())),
        (_, Some(w)) if !w.trim().is_empty() => Some(QuickPlay::Singleplayer(w.trim().to_string())),
        _ => None,
    };

    let spec = CommandSpec {
        installed: &installed,
        platform: &core.platform,
        libraries_dir: core.paths.libraries(),
        assets_dir: core.paths.assets(),
        game_assets,
        game_dir: game_dir.clone(),
        natives_dir: natives.clone(),
        min_memory_mb: min_mem,
        max_memory_mb: max_mem,
        extra_jvm,
        extra_game,
        resolution,
        quick_play,
        demo,
        auth: auth.clone(),
        launcher_version: crate::VERSION.into(),
    };
    let (jvm, main, game) = launch::build_command(&spec)?;
    let mut args: Vec<String> = jvm;
    args.push(main);
    args.extend(game);

    // Wrapper (gamemoderun, mangohud, prime-run, …).
    let mut wrapper = split_args(&inst.java.wrapper);
    if wrapper.is_empty() && settings.launch_with_gamemode && which("gamemoderun").is_some() {
        wrapper.push("gamemoderun".into());
    }
    let (program, full_args) = if wrapper.is_empty() {
        (java.to_string_lossy().to_string(), args.clone())
    } else {
        let mut a = wrapper[1..].to_vec();
        a.push(java.to_string_lossy().to_string());
        a.extend(args.clone());
        (wrapper[0].clone(), a)
    };
    let preview = format!("{} {}", program, launch::redacted(&full_args, &auth.access_token));
    tracing::info!("launching {id}: {}", preview);

    let mut cmd = tokio::process::Command::new(&program);
    cmd.args(&full_args)
        .current_dir(&game_dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(false);
    for (k, v) in &inst.java.env {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().map_err(|e| Error::other(format!("failed to start {program}: {e}")))?;
    let pid = child.id();

    let started = now();
    let session_id: i64 = core.db.with(|c| {
        c.execute("INSERT INTO sessions(instance_id, started_at) VALUES(?1, ?2)", rusqlite::params![id, started])?;
        Ok(c.last_insert_rowid())
    })?;
    inst.last_played = Some(started);
    crate::instance::save(&core, inst)?;

    let (kill_tx, kill_rx) = tokio::sync::oneshot::channel::<()>();
    let running = Arc::new(Mutex::new(RunningGame {
        instance_id: id.clone(),
        pid,
        started_at: started,
        logs: VecDeque::with_capacity(1024),
        stop_requested: false,
        kill: Some(kill_tx),
    }));
    core.games.running.lock().insert(id.clone(), running.clone());
    emit_state(&core, &id, "running", None, None);

    // Log pumps: batch lines to the UI every 150 ms.
    let (line_tx, mut line_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let token = auth.access_token.clone();
    for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)].into_iter().flatten() {
        let tx = line_tx.clone();
        let token = token.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stream).lines();
            let mut parser = Log4jXml::default();
            while let Ok(Some(mut line)) = lines.next_line().await {
                if !token.is_empty() && line.contains(&token) {
                    line = line.replace(&token, "<redacted>");
                }
                for out in parser.feed(line) {
                    if tx.send(out).is_err() {
                        return;
                    }
                }
            }
        });
    }
    drop(line_tx);
    {
        let core = core.clone();
        let running = running.clone();
        let id = id.clone();
        tokio::spawn(async move {
            let mut batch = Vec::new();
            loop {
                tokio::select! {
                    l = line_rx.recv() => match l {
                        Some(l) => {
                            {
                                let mut g = running.lock();
                                if g.logs.len() >= LOG_CAPACITY { g.logs.pop_front(); }
                                g.logs.push_back(l.clone());
                            }
                            batch.push(l);
                            if batch.len() >= 200 {
                                core.sink.emit(Event::GameLog { instance_id: id.clone(), lines: std::mem::take(&mut batch) });
                            }
                        }
                        None => break,
                    },
                    _ = tokio::time::sleep(std::time::Duration::from_millis(150)), if !batch.is_empty() => {
                        core.sink.emit(Event::GameLog { instance_id: id.clone(), lines: std::mem::take(&mut batch) });
                    }
                }
            }
            if !batch.is_empty() {
                core.sink.emit(Event::GameLog { instance_id: id.clone(), lines: batch });
            }
        });
    }

    // Supervisor.
    {
        let core = core.clone();
        let id = id.clone();
        let name = inst.name.clone();
        tokio::spawn(async move {
            let status = tokio::select! {
                s = child.wait() => s.ok(),
                _ = kill_rx => {
                    let _ = child.kill().await;
                    child.wait().await.ok()
                }
            };
            // Give log pumps a moment to drain.
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            let code = status.and_then(|s| s.code());
            let (logs, stop_requested) = {
                let g = running.lock();
                (g.logs.iter().cloned().collect::<Vec<_>>(), g.stop_requested)
            };
            core.games.running.lock().remove(&id);
            core.games.last_logs.lock().insert(id.clone(), logs.clone());
            let crashed = !stop_requested && code != Some(0);
            let _ = core.db.with(|c| {
                c.execute(
                    "UPDATE sessions SET ended_at=?1, exit_code=?2, crashed=?3 WHERE id=?4",
                    rusqlite::params![now(), code, crashed as i64, session_id],
                )
            });
            let mut crash_id = None;
            if crashed {
                match crate::crash::analyze_and_store(&core, &id, code, &logs) {
                    Ok(report) => {
                        crate::notify::push(
                            &core,
                            "crash",
                            "error",
                            &format!("{name} crashed"),
                            &report.summary,
                            Some(format!("crash:{}", report.id)),
                        );
                        crash_id = Some(report.id);
                    }
                    Err(e) => tracing::error!("crash analysis failed: {e}"),
                }
                crate::automation::fire(&core, crate::automation::Trigger::Crashed, Some(&id)).await;
            }
            crate::automation::fire(&core, crate::automation::Trigger::Exited, Some(&id)).await;
            emit_state(&core, &id, if crashed { "crashed" } else { "exited" }, code, crash_id);
            core.sink.emit(Event::InstancesChanged { id: Some(id.clone()) });
        });
    }

    Ok(LaunchResult { instance_id: id, pid, demo, java: java.to_string_lossy().to_string(), command_preview: preview })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn log4j_xml() {
        let mut p = Log4jXml::default();
        assert_eq!(p.feed("plain line".into()), vec!["plain line"]);
        assert!(p.feed(r#"<log4j:Event logger="x" timestamp="1700000000000" level="INFO" thread="main">"#.into()).is_empty());
        assert!(p.feed("  <log4j:Message><![CDATA[Hello".into()).is_empty());
        assert!(p.feed("second]]></log4j:Message>".into()).is_empty());
        let out = p.feed("</log4j:Event>".into());
        assert!(out[0].ends_with("[main/INFO]: Hello"));
        assert_eq!(out[1], "second");
    }
    #[test]
    fn args_split() {
        assert_eq!(split_args(r#"-Xss2M "-Dfoo=a b" '-Dx=1'"#), vec!["-Xss2M", "-Dfoo=a b", "-Dx=1"]);
        assert!(split_args("   ").is_empty());
    }
}
