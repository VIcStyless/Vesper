//! Building the Java command line for a resolved version.
use super::install::Installed;
use super::version::{Argument, Features, Platform, rules_allow};
use crate::error::{Error, Result};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct LaunchAuth {
    pub name: String,
    pub uuid: String,
    pub access_token: String,
    pub xuid: String,
    pub user_type: String,
}

#[derive(Debug, Clone)]
pub enum QuickPlay {
    Singleplayer(String),
    Multiplayer(String),
}

#[derive(Debug, Clone)]
pub struct CommandSpec<'a> {
    pub installed: &'a Installed,
    pub platform: &'a Platform,
    pub libraries_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub game_assets: PathBuf,
    pub game_dir: PathBuf,
    pub natives_dir: PathBuf,
    pub min_memory_mb: u32,
    pub max_memory_mb: u32,
    pub extra_jvm: Vec<String>,
    pub extra_game: Vec<String>,
    pub resolution: Option<(u32, u32)>,
    pub quick_play: Option<QuickPlay>,
    pub demo: bool,
    pub auth: LaunchAuth,
    pub launcher_version: String,
}

/// Feature flags used when evaluating argument rules.
pub fn features_for(demo: bool, resolution: bool, quick_play: Option<&QuickPlay>, supports_quick_play: bool) -> Features {
    let mut f = Features::new();
    if demo {
        f.insert("is_demo_user".into());
    }
    if resolution {
        f.insert("has_custom_resolution".into());
    }
    if supports_quick_play && let Some(q) = quick_play {
        f.insert("has_quick_plays_support".into());
        f.insert(
            match q {
                QuickPlay::Singleplayer(_) => "is_quick_play_singleplayer",
                QuickPlay::Multiplayer(_) => "is_quick_play_multiplayer",
            }
            .into(),
        );
    }
    f
}

pub fn supports_quick_play(inst: &Installed) -> bool {
    inst.version.arguments.as_ref().is_some_and(|a| {
        a.game.iter().any(|arg| match arg {
            Argument::Conditional { value, .. } => value.to_vec().iter().any(|s| s.contains("quickPlayMultiplayer")),
            Argument::Plain(s) => s.contains("quickPlayMultiplayer"),
        })
    })
}

fn substitute(s: &str, vars: &HashMap<&str, String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        match after.find('}') {
            Some(end) => {
                let key = &after[..end];
                match vars.get(key) {
                    Some(v) => out.push_str(v),
                    None => {
                        out.push_str("${");
                        out.push_str(key);
                        out.push('}');
                    }
                }
                rest = &after[end + 1..];
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

fn expand(args: &[Argument], p: &Platform, f: &Features, vars: &HashMap<&str, String>) -> Vec<String> {
    let mut out = Vec::new();
    for a in args {
        match a {
            Argument::Plain(s) => out.push(substitute(s, vars)),
            Argument::Conditional { rules, value } => {
                if rules_allow(Some(rules), p, f) {
                    out.extend(value.to_vec().iter().map(|s| substitute(s, vars)));
                }
            }
        }
    }
    out
}

pub fn build_classpath(inst: &Installed, sep: &str) -> Result<String> {
    let mut parts: Vec<String> = Vec::new();
    for lib in inst.libraries.iter().filter(|l| l.classpath) {
        if !lib.path.exists() {
            return Err(Error::NotFound(format!("library {}", lib.path.display())));
        }
        let s = lib.path.to_string_lossy().to_string();
        if !parts.contains(&s) {
            parts.push(s);
        }
    }
    parts.push(inst.client_jar.to_string_lossy().to_string());
    Ok(parts.join(sep))
}

/// Returns (jvm_args, main_class, game_args).
pub fn build_command(spec: &CommandSpec) -> Result<(Vec<String>, String, Vec<String>)> {
    let inst = spec.installed;
    let v = &inst.version;
    let p = spec.platform;
    let sep = p.classpath_separator();
    let qp_support = supports_quick_play(inst);
    let features = features_for(spec.demo, spec.resolution.is_some(), spec.quick_play.as_ref(), qp_support);
    let classpath = build_classpath(inst, sep)?;
    let s = |p: &Path| p.to_string_lossy().to_string();

    let mut vars: HashMap<&str, String> = HashMap::new();
    vars.insert("auth_player_name", spec.auth.name.clone());
    vars.insert("version_name", v.id.clone());
    vars.insert("game_directory", s(&spec.game_dir));
    vars.insert("assets_root", s(&spec.assets_dir));
    vars.insert("game_assets", s(&spec.game_assets));
    vars.insert("assets_index_name", inst.asset_index_id.clone());
    vars.insert("auth_uuid", spec.auth.uuid.replace('-', ""));
    vars.insert("auth_access_token", spec.auth.access_token.clone());
    vars.insert("auth_session", format!("token:{}:{}", spec.auth.access_token, spec.auth.uuid.replace('-', "")));
    vars.insert("auth_xuid", spec.auth.xuid.clone());
    vars.insert("clientid", String::new());
    vars.insert("user_type", spec.auth.user_type.clone());
    vars.insert("user_properties", "{}".into());
    vars.insert("version_type", if v.kind.is_empty() { "release".into() } else { v.kind.clone() });
    vars.insert("natives_directory", s(&spec.natives_dir));
    vars.insert("launcher_name", "vesper".into());
    vars.insert("launcher_version", spec.launcher_version.clone());
    vars.insert("classpath", classpath.clone());
    vars.insert("classpath_separator", sep.into());
    vars.insert("library_directory", s(&spec.libraries_dir));
    if let Some((w, h)) = spec.resolution {
        vars.insert("resolution_width", w.to_string());
        vars.insert("resolution_height", h.to_string());
    }
    match &spec.quick_play {
        Some(QuickPlay::Singleplayer(w)) => {
            vars.insert("quickPlaySingleplayer", w.clone());
        }
        Some(QuickPlay::Multiplayer(a)) => {
            vars.insert("quickPlayMultiplayer", a.clone());
        }
        None => {}
    }
    vars.insert("quickPlayPath", s(&spec.game_dir.join("quickPlay").join("log.json")));

    let mut jvm: Vec<String> = Vec::new();
    jvm.push(format!("-Xms{}M", spec.min_memory_mb.min(spec.max_memory_mb)));
    jvm.push(format!("-Xmx{}M", spec.max_memory_mb));
    match v.arguments.as_ref().filter(|a| !a.jvm.is_empty()) {
        Some(a) => jvm.extend(expand(&a.jvm, p, &features, &vars)),
        None => {
            if p.os == "osx" {
                jvm.push("-XstartOnFirstThread".into());
            }
            if p.os == "windows" {
                jvm.push("-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe_minecraft.exe.heapdump".into());
            }
            jvm.push(format!("-Djava.library.path={}", s(&spec.natives_dir)));
            jvm.push("-Dminecraft.launcher.brand=vesper".into());
            jvm.push(format!("-Dminecraft.launcher.version={}", spec.launcher_version));
            jvm.push("-cp".into());
            jvm.push(classpath.clone());
        }
    }
    // Defense in depth against Log4Shell for old versions, plus Mojang's patched config.
    jvm.push("-Dlog4j2.formatMsgNoLookups=true".into());
    if let Some((arg, path)) = &inst.log_config {
        jvm.push(arg.replace("${path}", &s(path)));
    }
    jvm.extend(spec.extra_jvm.iter().cloned());

    let mut game: Vec<String> = match (&v.arguments, &v.minecraft_arguments) {
        (_, Some(legacy)) => legacy.split_whitespace().map(|a| substitute(a, &vars)).collect(),
        (Some(a), None) => expand(&a.game, p, &features, &vars),
        (None, None) => return Err(Error::invalid("version has no game arguments")),
    };
    // Legacy versions: resolution/demo/server flags are not part of their argument templates.
    if v.minecraft_arguments.is_some() {
        if let Some((w, h)) = spec.resolution {
            game.extend(["--width".into(), w.to_string(), "--height".into(), h.to_string()]);
        }
        if spec.demo {
            game.push("--demo".into());
        }
    }
    if !qp_support && let Some(QuickPlay::Multiplayer(addr)) = &spec.quick_play {
        let (host, port) = match addr.rsplit_once(':') {
            Some((h, p)) if p.parse::<u16>().is_ok() => (h.to_string(), p.to_string()),
            _ => (addr.clone(), "25565".into()),
        };
        game.extend(["--server".into(), host, "--port".into(), port]);
    }
    game.extend(spec.extra_game.iter().cloned());

    if v.main_class.is_empty() {
        return Err(Error::invalid("version has no main class"));
    }
    Ok((jvm, v.main_class.clone(), game))
}

/// Render a command for logs with secrets removed.
pub fn redacted(args: &[String], token: &str) -> String {
    args.iter()
        .map(|a| if !token.is_empty() && a.contains(token) { a.replace(token, "<redacted>") } else { a.clone() })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn substitution() {
        let mut vars = HashMap::new();
        vars.insert("a", "1".to_string());
        assert_eq!(substitute("x${a}y${b}z", &vars), "x1y${b}z");
        assert_eq!(substitute("${a", &vars), "${a");
    }
}
