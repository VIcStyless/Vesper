//! Crash diagnostics: gathers logs/crash reports, matches known failure signatures, maps
//! evidence to suspect mods, and reports a confidence level that reflects the evidence.
use crate::Core;
use crate::db::now;
use crate::error::{Error, Result};
use crate::instance;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::LazyLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub id: String,
    pub title: String,
    pub what_happened: String,
    pub cause: String,
    pub suspects: Vec<String>,
    pub confidence: String, // high|medium|low
    pub fixes: Vec<String>,
    pub evidence: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelevantFile {
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashReport {
    pub id: String,
    pub instance_id: String,
    pub created_at: i64,
    pub exit_code: Option<i32>,
    pub summary: String,
    pub confidence: String,
    pub findings: Vec<Finding>,
    pub suspects: Vec<String>,
    pub files: Vec<RelevantFile>,
    pub exception: Option<String>,
    pub description: Option<String>,
    pub environment: Vec<(String, String)>,
    pub log_excerpt: Vec<String>,
}

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).expect("crash regex"));
    };
}

re!(OOM, r"java\.lang\.OutOfMemoryError: ?([^\r\n]*)");
re!(CLASS_VERSION, r"class file version (\d+)\.\d+\)?,? this version of the Java Runtime only recognizes class file versions up to (\d+)\.\d+");
re!(CLASS_VERSION2, r"UnsupportedClassVersionError:? ?([\w./$]+)? ?.*?(?:class file version|major version) (\d+)");
re!(FABRIC_MISSING, r"(?m)-\s*Mod '([^']+)' \(([^)]+)\)[^\n]*?requires[^\n]*? of (?:mod )?(?:'([^']+)'|([\w\-.]+))(?: \(([\w\-.]+)\))?[^\n]*?, which is missing");
re!(FABRIC_INCOMPAT, r"(?m)-\s*Mod '([^']+)' \(([^)]+)\)[^\n]*?is incompatible with[^\n]*? (?:mod )?'?([\w\-. ]+?)'?(?: \(([\w\-.]+)\))?[^\n]*?(?:,|$)");
re!(FABRIC_WRONG_VER, r"(?m)-\s*Mod '([^']+)' \(([^)]+)\)[^\n]*?requires (version [^\n]+?) of (?:mod )?'?([\w\-. ]+?)'?(?: \(([\w\-.]+)\))?, but only the wrong version is present");
re!(FORGE_MISSING, r"Mod ID: '([^']+)', Requested by: '([^']+)', Expected range: '([^']*)', Actual version: '([^']*)'");
re!(DUPLICATE, r"(?i)(?:duplicate mods?|DuplicateModsFoundException|Duplicate mod ID)[^\n]*");
re!(DUP_DETAIL, r"Mod ID: '([^']+)' from mod files: ([^\n]+)");
re!(MIXIN_MOD, r"(?:Mixin apply (?:for mod|failed for)|from mod) ([\w\-.]+)");
re!(MIXIN_CFG, r"([\w\-.]+\.mixins?\.json|mixins\.[\w\-.]+\.json)");
re!(MIXIN_ERR, r"(MixinApplyError|InvalidInjectionException|InvalidMixinException|MixinTransformerError|MixinTargetAlreadyLoadedException)");
re!(GRAPHICS, r"(?i)(Pixel format not accelerated|GLFW error (?:65542|65543|65544)[^\n]*|No OpenGL context|WGL: The driver does not appear to support OpenGL|GLX: Failed to create context[^\n]*|Failed to create (?:the )?window|Could not create context|libGL error[^\n]*|OpenGL 3\.2 or newer is required|Mesa[^\n]*not supported)");
re!(NATIVE, r"(UnsatisfiedLinkError[^\n]*|Failed to locate library: [^\n]+|no lwjgl[^\n]* in java\.library\.path)");
re!(HEAP_CFG, r"(Could not reserve enough space for (?:object heap|\d+KB object heap)|Invalid maximum heap size: [^\n]+|Invalid initial heap size: [^\n]+|Initial heap size set to a larger value than the maximum heap size)");
re!(VM_OPTION, r"(?:Unrecognized VM option '([^']+)'|Unrecognized option: (\S+)|Error: Could not create the Java Virtual Machine)");
re!(FATAL, r"A fatal error has been detected by the Java Runtime Environment");
re!(PROBLEM_FRAME, r"Problematic frame:\s*\n#\s*(?:C|J|V|j)\s+\[([^+\]]+)");
re!(CNF, r"(?:ClassNotFoundException|NoClassDefFoundError):? ([\w.$/]+)");
re!(NSM, r"(?:NoSuchMethodError|NoSuchFieldError|AbstractMethodError|IncompatibleClassChangeError):? ([^\n]+)");
re!(MODULE_RES, r"ResolutionException: Module ([\w.]+) reads (?:more than one module named|another module named) ([\w.]+)|Modules ([\w.]+) and ([\w.]+) export package ([\w.]+)");
re!(DESCRIPTION, r"(?m)^Description: (.+)$");
re!(SUSPECTED, r"(?m)^\s*Suspected Mods?(?:\(s\))?: (.+)$");
re!(EXCEPTION_LINE, r"(?m)^(?:Exception in thread \S+ |Caused by: |\s*)?((?:[a-z][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)(?::[^\n]*)?)$");
re!(FRAME, r"(?m)^\s+at ([\w$]+(?:\.[\w$]+)+)\(");

fn finding(id: &str, title: &str, what: &str, cause: &str, confidence: &str, fixes: &[&str], evidence: Vec<String>) -> Finding {
    Finding {
        id: id.into(),
        title: title.into(),
        what_happened: what.into(),
        cause: cause.into(),
        suspects: vec![],
        confidence: confidence.into(),
        fixes: fixes.iter().map(|s| s.to_string()).collect(),
        evidence: evidence.into_iter().map(|e| e.chars().take(300).collect()).collect(),
    }
}

fn java_for_class_version(v: u32) -> u32 {
    v.saturating_sub(44)
}

/// Context used to map evidence to installed mods.
#[derive(Default)]
pub struct ModContext {
    /// (mod id, display name, file name, mixin configs)
    pub mods: Vec<(String, String, String, Vec<String>)>,
}

impl ModContext {
    fn by_mixin(&self, cfg: &str) -> Option<String> {
        self.mods.iter().find(|m| m.3.iter().any(|c| c == cfg)).map(|m| format!("{} ({})", m.1, m.2))
    }
    fn by_id(&self, id: &str) -> Option<String> {
        self.mods.iter().find(|m| m.0 == id).map(|m| format!("{} ({})", m.1, m.2))
    }
    fn by_frame(&self, frame: &str) -> Option<String> {
        let parts: Vec<&str> = frame.split('.').collect();
        if parts.len() < 3 || matches!(parts[0], "java" | "jdk" | "sun" | "com" if parts[1] == "mojang") {
            return None;
        }
        if parts[0] == "net" && matches!(parts[1], "minecraft" | "minecraftforge" | "neoforged" | "fabricmc") {
            return None;
        }
        self.mods.iter().find(|m| m.0.len() >= 4 && parts.iter().take(4).any(|p| p.eq_ignore_ascii_case(&m.0))).map(|m| format!("{} ({})", m.1, m.2))
    }
}

/// Analyze log/crash text. Pure function (testable, also used for pasted logs).
pub fn analyze_text(text: &str, exit_code: Option<i32>, ctx: &ModContext) -> Vec<Finding> {
    let mut out: Vec<Finding> = Vec::new();

    if let Some(c) = OOM.captures(text) {
        let kind = c.get(1).map(|m| m.as_str().trim()).unwrap_or("");
        out.push(finding(
            "out-of-memory",
            "Java ran out of memory",
            &format!("The game threw OutOfMemoryError{}.", if kind.is_empty() { String::new() } else { format!(" ({kind})") }),
            if kind.contains("Metaspace") { "Class metadata space was exhausted; usually a very large modpack." } else { "The memory allocated to the game (maximum heap, -Xmx) was not enough for this world or modpack." },
            "high",
            &["Increase the instance's maximum memory (Instance → Settings → Java).", "Close other memory-heavy programs.", "If memory keeps growing over time, a mod may be leaking memory: check recent additions."],
            vec![c.get(0).map(|m| m.as_str().to_string()).unwrap_or_default()],
        ));
    }
    if let Some(c) = CLASS_VERSION.captures(text) {
        let need = java_for_class_version(c[1].parse().unwrap_or(0));
        let have = java_for_class_version(c[2].parse().unwrap_or(0));
        out.push(finding(
            "java-version",
            &format!("Java {need} required, Java {have} used"),
            "Code compiled for a newer Java could not be loaded.",
            &format!("The game, loader or a mod targets Java {need}, but the instance ran on Java {have}."),
            "high",
            &[&format!("Select Java {need} or newer for this instance (Java manager), or set Java to automatic."), "If only one mod needs the newer Java, it may be a build for a different Minecraft version."],
            vec![c[0].to_string()],
        ));
    } else if let Some(c) = CLASS_VERSION2.captures(text) {
        let need = java_for_class_version(c[2].parse().unwrap_or(0));
        out.push(finding(
            "java-version",
            &format!("A newer Java (Java {need}) is required"),
            "Code compiled for a newer Java could not be loaded.",
            "The selected Java runtime is older than what the game or a mod was built for.",
            "high",
            &["Set the instance's Java to automatic or pick a newer runtime in the Java manager."],
            vec![c[0].to_string()],
        ));
    }
    let missing: Vec<_> = FABRIC_MISSING.captures_iter(text).collect();
    if !missing.is_empty() {
        let mut f = finding(
            "missing-dependency",
            "Missing mod dependencies",
            "The mod loader refused to start because required mods are missing.",
            &missing
                .iter()
                .map(|c| {
                    let dep = c.get(5).or(c.get(4)).or(c.get(3)).map(|m| m.as_str()).unwrap_or("?");
                    format!("{} needs {}", &c[1], dep)
                })
                .collect::<Vec<_>>()
                .join("; "),
            "high",
            &["Install the missing mods (the analyzer can search for them).", "Or disable the mods that require them."],
            missing.iter().map(|c| c[0].to_string()).collect(),
        );
        f.suspects = missing.iter().map(|c| format!("{} ({})", &c[1], &c[2])).collect();
        out.push(f);
    }
    let wrong: Vec<_> = FABRIC_WRONG_VER.captures_iter(text).collect();
    if !wrong.is_empty() {
        let mut f = finding(
            "dependency-version",
            "Mod dependency version mismatch",
            "A required mod is installed but in a version the dependent mod does not accept.",
            &wrong.iter().map(|c| format!("{} requires {} of {}", &c[1], &c[3], &c[4])).collect::<Vec<_>>().join("; "),
            "high",
            &["Update (or downgrade) the dependency to the requested version.", "Use Check for updates in the Content tab."],
            wrong.iter().map(|c| c[0].to_string()).collect(),
        );
        f.suspects = wrong.iter().map(|c| format!("{} ({})", &c[1], &c[2])).collect();
        out.push(f);
    }
    let incompat: Vec<_> = FABRIC_INCOMPAT.captures_iter(text).collect();
    if !incompat.is_empty() {
        let mut f = finding(
            "incompatible-mods",
            "Incompatible mods installed together",
            "The loader found mods that declare themselves incompatible with each other.",
            &incompat.iter().map(|c| format!("{} is incompatible with {}", &c[1], c[3].trim())).collect::<Vec<_>>().join("; "),
            "high",
            &["Disable one mod from each incompatible pair."],
            incompat.iter().map(|c| c[0].to_string()).collect(),
        );
        f.suspects = incompat.iter().map(|c| format!("{} ({})", &c[1], &c[2])).collect();
        out.push(f);
    }
    let fm: Vec<_> = FORGE_MISSING.captures_iter(text).collect();
    if !fm.is_empty() {
        let mut f = finding(
            "missing-dependency",
            "Missing or unsupported mandatory dependencies",
            "Forge/NeoForge stopped loading because dependencies are missing or the wrong version.",
            &fm.iter()
                .map(|c| if &c[4] == "[MISSING]" { format!("{} needs {} {}", &c[2], &c[1], &c[3]) } else { format!("{} needs {} {} (found {})", &c[2], &c[1], &c[3], &c[4]) })
                .collect::<Vec<_>>()
                .join("; "),
            "high",
            &["Install or update the listed dependencies to a version within the expected range."],
            fm.iter().map(|c| c[0].to_string()).collect(),
        );
        f.suspects = fm.iter().map(|c| ctx.by_id(&c[2]).unwrap_or_else(|| c[2].to_string())).collect();
        out.push(f);
    }
    if DUPLICATE.is_match(text) || DUP_DETAIL.is_match(text) {
        let details: Vec<_> = DUP_DETAIL.captures_iter(text).collect();
        let mut f = finding(
            "duplicate-mods",
            "Duplicate mods",
            "The same mod is present more than once.",
            &if details.is_empty() { "Two jars provide the same mod id.".to_string() } else { details.iter().map(|c| format!("{} in {}", &c[1], &c[2])).collect::<Vec<_>>().join("; ") },
            "high",
            &["Keep only one copy (the newest) of each duplicated mod."],
            DUPLICATE.find_iter(text).take(3).map(|m| m.as_str().to_string()).collect(),
        );
        f.suspects = details.iter().map(|c| c[1].to_string()).collect();
        out.push(f);
    }
    if let Some(m) = MODULE_RES.captures(text) {
        out.push(finding(
            "module-conflict",
            "Two jars provide the same Java module/package",
            "The module system refused to start because packages are exported twice.",
            "Usually two copies of the same library or mod (different versions or file names).",
            "high",
            &["Look for duplicate or bundled copies of the named library/mod and keep one."],
            vec![m[0].to_string()],
        ));
    }
    if MIXIN_ERR.is_match(text) {
        let mut suspects: BTreeSet<String> = BTreeSet::new();
        for c in MIXIN_MOD.captures_iter(text) {
            suspects.insert(ctx.by_id(&c[1]).unwrap_or_else(|| c[1].to_string()));
        }
        for c in MIXIN_CFG.captures_iter(text).take(10) {
            if let Some(s) = ctx.by_mixin(&c[1]) {
                suspects.insert(s);
            }
        }
        let conf = if suspects.is_empty() { "medium" } else { "high" };
        let mut f = finding(
            "mixin-failure",
            "A mod failed to patch the game (mixin error)",
            "A mod's mixin could not be applied to the game code.",
            "The mod is built for another Minecraft/loader version, or two mods patch the same code in conflicting ways.",
            conf,
            &["Update the suspected mod, or check it supports this Minecraft version.", "Temporarily disable it to confirm."],
            MIXIN_ERR.find_iter(text).take(3).map(|m| m.as_str().to_string()).collect(),
        );
        f.suspects = suspects.into_iter().collect();
        out.push(f);
    }
    if let Some(m) = GRAPHICS.find(text) {
        out.push(finding(
            "graphics-driver",
            "Graphics driver / OpenGL problem",
            "The game could not create an OpenGL window or context.",
            "The GPU driver is missing, outdated, or the game started on a GPU without proper OpenGL support (e.g. the basic display adapter or a VM).",
            "high",
            &[
                "Install or update your GPU drivers from the vendor (NVIDIA, AMD, Intel).",
                "On laptops, run the game on the dedicated GPU.",
                "On Linux, check `glxinfo -B` shows your real GPU; install Mesa or the proprietary driver.",
            ],
            vec![m.as_str().to_string()],
        ));
    }
    if FATAL.is_match(text) {
        let frame = PROBLEM_FRAME.captures(text).map(|c| c[1].trim().to_string());
        let (cause, conf) = match frame.as_deref().map(|f| f.to_ascii_lowercase()) {
            Some(f) if f.contains("atio6axx") || f.contains("amdxx") || f.contains("radeon") => ("The AMD graphics driver crashed.".to_string(), "high"),
            Some(f) if f.contains("nvoglv") || f.contains("libnvidia") || f.contains("nvidia") => ("The NVIDIA graphics driver crashed.".to_string(), "high"),
            Some(f) if f.contains("ig") && f.contains("icd") => ("The Intel graphics driver crashed.".to_string(), "high"),
            Some(f) if f.contains("lwjgl") || f.contains("glfw") => ("A native library (LWJGL/GLFW) crashed.".to_string(), "medium"),
            Some(f) => (format!("Native code in {f} crashed."), "medium"),
            None => ("The JVM itself crashed in native code.".to_string(), "low"),
        };
        out.push(finding(
            "native-crash",
            "The Java runtime crashed (native crash)",
            "The JVM hit a fatal error outside Java code.",
            &cause,
            conf,
            &["Update your GPU drivers.", "Try a different Java runtime (Java manager).", "Remove shader packs or rendering mods temporarily.", "Inspect the hs_err_pid log listed below."],
            frame.into_iter().collect(),
        ));
    }
    if let Some(m) = NATIVE.find(text) {
        out.push(finding(
            "native-library",
            "Native library could not be loaded",
            "A required platform library (LWJGL, OpenAL, GLFW) failed to load.",
            "The natives do not match this OS/CPU architecture or are corrupted.",
            "medium",
            &["Repair the instance (Verify files) to re-download libraries.", "Make sure the Java runtime matches your CPU architecture (64-bit / ARM)."],
            vec![m.as_str().to_string()],
        ));
    }
    if let Some(m) = HEAP_CFG.find(text) {
        out.push(finding(
            "jvm-memory-config",
            "Invalid memory configuration",
            "Java refused to start with the configured memory settings.",
            "The requested heap is larger than available memory, min > max, or a 32-bit Java is used with a large heap.",
            "high",
            &["Lower the instance's maximum memory.", "Make sure minimum memory is not above maximum.", "Use a 64-bit Java."],
            vec![m.as_str().to_string()],
        ));
    }
    if let Some(c) = VM_OPTION.captures(text) {
        let opt = c.get(1).or(c.get(2)).map(|m| m.as_str().to_string());
        if opt.is_some() || c[0].contains("Could not create") {
            out.push(finding(
                "jvm-arguments",
                "Invalid JVM argument",
                "Java refused to start because of an argument it does not understand.",
                &match &opt {
                    Some(o) => format!("The option {o} is not supported by this Java version."),
                    None => "A custom JVM argument is invalid.".into(),
                },
                "high",
                &["Remove or fix custom JVM arguments in the instance settings and global settings.", "Some flags only exist on specific Java versions or vendors."],
                vec![c[0].to_string()],
            ));
        }
    }
    if let Some(c) = CNF.captures(text) {
        let cls = c[1].replace('/', ".");
        let broken_install = cls.starts_with("net.fabricmc.loader") || cls.starts_with("net.minecraftforge.bootstrap") || cls.starts_with("cpw.mods") || cls.starts_with("net.minecraft.client.main");
        let suspect = ctx.by_frame(&cls);
        let mut f = finding(
            "class-not-found",
            if broken_install { "Game or loader files are incomplete" } else { "A required class is missing" },
            &format!("Java could not find {cls}."),
            if broken_install { "Loader or game libraries are missing or corrupt." } else { "A mod depends on another mod or library that is missing, or on a different version of it." },
            if broken_install || suspect.is_some() { "medium" } else { "low" },
            if broken_install { &["Repair the instance (Verify files)."] } else { &["Install the mod's dependencies.", "Check the mod supports this Minecraft/loader version."] },
            vec![c[0].to_string()],
        );
        f.suspects = suspect.into_iter().collect();
        out.push(f);
    }
    if let Some(c) = NSM.captures(text) {
        let mut f = finding(
            "api-mismatch",
            "Mod and game/library versions do not match",
            "Code called a method or field that does not exist in the loaded version.",
            "A mod was built against a different version of Minecraft, the loader, or a library mod.",
            "medium",
            &["Update the suspected mod and its dependencies.", "Make sure every mod targets this exact Minecraft version."],
            vec![c[0].to_string()],
        );
        f.suspects = FRAME.captures_iter(text).filter_map(|fr| ctx.by_frame(&fr[1])).take(3).collect::<BTreeSet<_>>().into_iter().collect();
        out.push(f);
    }
    if let Some(c) = SUSPECTED.captures(text) {
        let list = c[1].trim().to_string();
        if !list.eq_ignore_ascii_case("none") && !list.contains("NO CLUE") {
            out.push(Finding {
                id: "suspected-mods".into(),
                title: "Mods named in the crash report".into(),
                what_happened: "The game's own crash report lists mods involved in the crashing code.".into(),
                cause: format!("Crash report suspects: {list}"),
                suspects: list.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
                confidence: "medium".into(),
                fixes: vec!["Update or temporarily disable these mods to confirm.".into()],
                evidence: vec![c[0].trim().to_string()],
            });
        }
    }
    if out.is_empty() {
        match exit_code {
            Some(137) | Some(-9) => out.push(finding(
                "killed",
                "The game process was killed",
                "The process ended with signal 9 (SIGKILL).",
                "On Linux this is commonly the kernel's out-of-memory killer when the system runs out of RAM.",
                "medium",
                &["Lower the instance's memory or close other applications.", "Check `journalctl -k | grep -i oom`."],
                vec![],
            )),
            Some(-1073741819) | Some(-1073740791) => out.push(finding(
                "native-crash",
                "The game crashed in native code (access violation)",
                "The process ended with a Windows access violation.",
                "Usually a graphics driver or overlay (recording/RGB/antivirus software) crashed inside the game process.",
                "medium",
                &["Update GPU drivers.", "Disable overlays (Discord, GeForce Experience, RivaTuner) and try again."],
                vec![],
            )),
            _ => {}
        }
    }
    // Generic fallback: report the top exception.
    if out.is_empty()
        && let Some(c) = EXCEPTION_LINE.captures(text)
    {
        let mut f = finding(
            "exception",
            "The game stopped with an exception",
            &format!("Unhandled exception: {}", c[1].chars().take(200).collect::<String>()),
            "The logs do not match a known failure pattern, so the cause cannot be determined with confidence.",
            "low",
            &["Check the stack trace below for mod package names.", "Disable recently added mods and retry.", "Share the exported diagnostics with the mod authors."],
            vec![c[1].to_string()],
        );
        f.suspects = FRAME.captures_iter(text).filter_map(|fr| ctx.by_frame(&fr[1])).take(3).collect::<BTreeSet<_>>().into_iter().collect();
        out.push(f);
    }
    out
}

fn mod_context(core: &Core, inst: &str) -> ModContext {
    let mut ctx = ModContext::default();
    if let Ok(gd) = instance::game_dir(core, inst)
        && let Ok(mods) = crate::modmeta::scan_mods(core, &gd.join("mods"))
    {
        for m in mods.into_iter().filter(|m| m.enabled) {
            if let Some(meta) = m.meta {
                ctx.mods.push((meta.id.clone(), meta.name.clone(), m.file_name.clone(), meta.mixins.clone()));
            }
        }
    }
    ctx
}

/// Collect evidence for the last run, analyze, and persist the report.
pub fn analyze_and_store(core: &Core, inst_id: &str, exit_code: Option<i32>, game_output: &[String]) -> Result<CrashReport> {
    let inst = instance::load(core, inst_id)?;
    let gd = instance::game_dir(core, inst_id)?;
    let since = std::time::SystemTime::now() - std::time::Duration::from_secs(3 * 3600);
    let mut text = game_output.join("\n");
    let mut files = Vec::new();
    let mut description = None;
    // Newest crash report from this session.
    if let Ok(rd) = std::fs::read_dir(gd.join("crash-reports")) {
        let newest = rd
            .flatten()
            .filter_map(|e| e.metadata().ok().and_then(|m| m.modified().ok()).map(|t| (t, e.path())))
            .filter(|(t, _)| *t > since)
            .max_by_key(|(t, _)| *t);
        if let Some((_, p)) = newest
            && let Ok(s) = std::fs::read_to_string(&p)
        {
            description = DESCRIPTION.captures(&s).map(|c| c[1].trim().to_string());
            text.push('\n');
            text.push_str(&s);
            files.push(RelevantFile { path: format!("crash-reports/{}", p.file_name().unwrap_or_default().to_string_lossy()), kind: "crash-report".into() });
        }
    }
    let latest = gd.join("logs/latest.log");
    if latest.exists() {
        if game_output.len() < 50
            && let Ok(s) = std::fs::read_to_string(&latest)
        {
            text.push('\n');
            text.push_str(&s);
        }
        files.push(RelevantFile { path: "logs/latest.log".into(), kind: "log".into() });
    }
    if let Ok(rd) = std::fs::read_dir(&gd) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("hs_err_pid") && e.metadata().ok().and_then(|m| m.modified().ok()).is_some_and(|t| t > since) {
                if let Ok(s) = std::fs::read_to_string(e.path()) {
                    text.push('\n');
                    text.push_str(&s.chars().take(20000).collect::<String>());
                }
                files.push(RelevantFile { path: n, kind: "jvm-crash".into() });
            }
        }
    }
    if gd.join("logs/debug.log").exists() {
        files.push(RelevantFile { path: "logs/debug.log".into(), kind: "log".into() });
    }
    let ctx = mod_context(core, inst_id);
    let findings = analyze_text(&text, exit_code, &ctx);
    let rank = |c: &str| match c {
        "high" => 3,
        "medium" => 2,
        _ => 1,
    };
    let best = findings.iter().max_by_key(|f| rank(&f.confidence));
    let confidence = best.map(|f| f.confidence.clone()).unwrap_or_else(|| "low".into());
    let summary = match best {
        Some(f) => f.title.clone(),
        None => format!("The game exited with code {} and the logs contain no recognizable error", exit_code.map(|c| c.to_string()).unwrap_or("unknown".into())),
    };
    let suspects: Vec<String> = findings.iter().flat_map(|f| f.suspects.clone()).collect::<BTreeSet<_>>().into_iter().collect();
    let exception = EXCEPTION_LINE.captures(&text).map(|c| c[1].to_string());
    let excerpt: Vec<String> = text
        .lines()
        .filter(|l| {
            let ll = l.to_ascii_lowercase();
            ll.contains("error") || ll.contains("exception") || ll.contains("caused by") || ll.contains("fatal") || ll.contains("missing")
        })
        .take(60)
        .map(|l| l.chars().take(400).collect())
        .collect();
    let report = CrashReport {
        id: uuid::Uuid::new_v4().to_string(),
        instance_id: inst_id.into(),
        created_at: now(),
        exit_code,
        summary,
        confidence,
        findings,
        suspects,
        files,
        exception,
        description,
        environment: vec![
            ("Minecraft".into(), inst.minecraft.clone()),
            ("Loader".into(), format!("{} {}", inst.loader.as_str(), inst.loader_version.clone().unwrap_or_default())),
            ("Memory".into(), format!("{} MB", inst.java.max_memory_mb.unwrap_or(core.settings().default_memory_mb))),
            ("OS".into(), format!("{} {}", sysinfo::System::name().unwrap_or_default(), sysinfo::System::os_version().unwrap_or_default())),
            ("Mods".into(), ctx.mods.len().to_string()),
        ],
        log_excerpt: excerpt,
    };
    core.db.with(|c| {
        c.execute(
            "INSERT INTO crashes(id,instance_id,created_at,exit_code,summary,confidence,report_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            rusqlite::params![report.id, report.instance_id, report.created_at, report.exit_code, report.summary, report.confidence, serde_json::to_string(&report).unwrap_or_default()],
        )
    })?;
    Ok(report)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashSummary {
    pub id: String,
    pub instance_id: String,
    pub created_at: i64,
    pub exit_code: Option<i32>,
    pub summary: String,
    pub confidence: String,
}

pub fn list(core: &Core, instance_id: Option<&str>) -> Result<Vec<CrashSummary>> {
    core.db.with(|c| {
        let map = |r: &rusqlite::Row| {
            Ok(CrashSummary { id: r.get(0)?, instance_id: r.get(1)?, created_at: r.get(2)?, exit_code: r.get(3)?, summary: r.get(4)?, confidence: r.get(5)? })
        };
        match instance_id {
            Some(i) => {
                let mut st = c.prepare("SELECT id,instance_id,created_at,exit_code,summary,confidence FROM crashes WHERE instance_id=?1 ORDER BY created_at DESC LIMIT 200")?;
                st.query_map([i], map)?.collect()
            }
            None => {
                let mut st = c.prepare("SELECT id,instance_id,created_at,exit_code,summary,confidence FROM crashes ORDER BY created_at DESC LIMIT 200")?;
                st.query_map([], map)?.collect()
            }
        }
    })
}

pub fn get(core: &Core, id: &str) -> Result<CrashReport> {
    let json: String = core.db.with(|c| c.query_row("SELECT report_json FROM crashes WHERE id=?1", [id], |r| r.get(0))).map_err(|_| Error::NotFound("crash report".into()))?;
    Ok(serde_json::from_str(&json)?)
}

pub fn delete(core: &Core, id: &str) -> Result<()> {
    core.db.with(|c| c.execute("DELETE FROM crashes WHERE id=?1", [id]))?;
    Ok(())
}

/// Render a report as Markdown for copying/sharing (no secrets: logs are already redacted).
pub fn to_markdown(r: &CrashReport) -> String {
    let mut s = format!("# Crash diagnosis: {}\n\nConfidence: **{}**", r.summary, r.confidence);
    if let Some(c) = r.exit_code {
        s.push_str(&format!(" · exit code {c}"));
    }
    s.push_str("\n\n## Environment\n");
    for (k, v) in &r.environment {
        s.push_str(&format!("- {k}: {v}\n"));
    }
    for f in &r.findings {
        s.push_str(&format!("\n## {} ({} confidence)\n\n**What happened:** {}\n\n**Probable cause:** {}\n", f.title, f.confidence, f.what_happened, f.cause));
        if !f.suspects.is_empty() {
            s.push_str(&format!("\n**Suspects:** {}\n", f.suspects.join(", ")));
        }
        s.push_str("\n**How to fix:**\n");
        for x in &f.fixes {
            s.push_str(&format!("- {x}\n"));
        }
        if !f.evidence.is_empty() {
            s.push_str("\n```\n");
            for e in &f.evidence {
                s.push_str(e);
                s.push('\n');
            }
            s.push_str("```\n");
        }
    }
    if !r.files.is_empty() {
        s.push_str("\n## Relevant files\n");
        for f in &r.files {
            s.push_str(&format!("- {} ({})\n", f.path, f.kind));
        }
    }
    s
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashComparison {
    pub same_cause: bool,
    pub common_findings: Vec<String>,
    pub only_a: Vec<String>,
    pub only_b: Vec<String>,
    pub common_suspects: Vec<String>,
    pub same_exception: bool,
}

pub fn compare(core: &Core, a: &str, b: &str) -> Result<CrashComparison> {
    let (ra, rb) = (get(core, a)?, get(core, b)?);
    let fa: BTreeSet<String> = ra.findings.iter().map(|f| f.title.clone()).collect();
    let fb: BTreeSet<String> = rb.findings.iter().map(|f| f.title.clone()).collect();
    let sa: BTreeSet<String> = ra.suspects.iter().cloned().collect();
    let sb: BTreeSet<String> = rb.suspects.iter().cloned().collect();
    Ok(CrashComparison {
        same_cause: !fa.is_empty() && fa == fb,
        common_findings: fa.intersection(&fb).cloned().collect(),
        only_a: fa.difference(&fb).cloned().collect(),
        only_b: fb.difference(&fa).cloned().collect(),
        common_suspects: sa.intersection(&sb).cloned().collect(),
        same_exception: ra.exception.is_some() && ra.exception == rb.exception,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oom() {
        let f = analyze_text("Exception in thread \"Render thread\" java.lang.OutOfMemoryError: Java heap space", Some(1), &ModContext::default());
        assert_eq!(f[0].id, "out-of-memory");
        assert_eq!(f[0].confidence, "high");
    }
    #[test]
    fn java_version() {
        let t = "java.lang.UnsupportedClassVersionError: net/minecraft/client/main/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 52.0";
        let f = analyze_text(t, Some(1), &ModContext::default());
        assert_eq!(f[0].title, "Java 21 required, Java 8 used");
    }
    #[test]
    fn fabric_missing() {
        let t = "net.fabricmc.loader.impl.FormattedException: Mod resolution encountered an incompatible mod set!\nA potential solution has been determined:\n\t - Install fabric-api, any version.\nUnmet dependency listing:\n\t - Mod 'Sodium Extra' (sodium-extra) 0.5.1 requires any version of 'Fabric API' (fabric-api), which is missing!\n";
        let f = analyze_text(t, Some(1), &ModContext::default());
        let m = f.iter().find(|x| x.id == "missing-dependency").unwrap();
        assert!(m.cause.contains("fabric-api"));
        assert_eq!(m.suspects, vec!["Sodium Extra (sodium-extra)"]);
    }
    #[test]
    fn forge_missing() {
        let t = "Missing or unsupported mandatory dependencies:\n\tMod ID: 'flywheel', Requested by: 'create', Expected range: '[0.6.10,0.6.11)', Actual version: '[MISSING]'";
        let f = analyze_text(t, Some(1), &ModContext::default());
        assert!(f[0].cause.contains("create needs flywheel"));
    }
    #[test]
    fn mixin_suspect_by_config() {
        let mut ctx = ModContext::default();
        ctx.mods.push(("badmod".into(), "Bad Mod".into(), "badmod-1.0.jar".into(), vec!["badmod.mixins.json".into()]));
        let t = "org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: An unexpected critical error was encountered\nCaused by: org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException: Critical injection failure: @Inject annotation on foo could not find any targets matching 'bar' in net.minecraft.class_123. Using refmap badmod-refmap.json [PREINJECT Applicator Phase -> badmod.mixins.json:SomeMixin]";
        let f = analyze_text(t, Some(1), &ctx);
        let m = f.iter().find(|x| x.id == "mixin-failure").unwrap();
        assert_eq!(m.confidence, "high");
        assert!(m.suspects.iter().any(|s| s.contains("Bad Mod")));
    }
    #[test]
    fn graphics_and_unknown() {
        let f = analyze_text("org.lwjgl.LWJGLException: Pixel format not accelerated", Some(1), &ModContext::default());
        assert_eq!(f[0].id, "graphics-driver");
        let f = analyze_text("nothing interesting here", Some(3), &ModContext::default());
        assert!(f.is_empty());
        let f = analyze_text("java.lang.IllegalStateException: boom\n\tat com.example.foo.Bar(Bar.java:1)", Some(1), &ModContext::default());
        assert_eq!(f[0].confidence, "low");
    }
    #[test]
    fn native_crash_driver() {
        let t = "# A fatal error has been detected by the Java Runtime Environment:\n#\n#  EXCEPTION_ACCESS_VIOLATION (0xc0000005) at pc=0x00007ff\n#\n# Problematic frame:\n# C  [atio6axx.dll+0x1234]\n";
        let f = analyze_text(t, Some(-1073741819), &ModContext::default());
        assert!(f.iter().any(|x| x.id == "native-crash" && x.cause.contains("AMD")));
    }
}
