//! Mod conflict analyzer: duplicates, missing/mismatched dependencies, declared
//! incompatibilities, loader mismatches, known problematic combinations, memory and config hints.
//! Produces explanations and suggested fixes; never changes files itself.
use crate::Core;
use crate::error::Result;
use crate::instance;
use crate::loaders::Loader;
use crate::modmeta::{ModFile, ModMeta};
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fix {
    pub label: String,
    /// disable | enable | install | open | settings
    pub action: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub severity: String, // error|warning|info
    pub category: String,
    pub title: String,
    pub explanation: String,
    pub files: Vec<String>,
    pub fixes: Vec<Fix>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub instance_id: String,
    pub mod_count: usize,
    pub enabled_count: usize,
    pub issues: Vec<Issue>,
    pub generated_at: i64,
}

// ---------------------------------------------------------------------------
// Version comparison & ranges

fn split_version(v: &str) -> Vec<(u64, String)> {
    let core = v.split('+').next().unwrap_or(v);
    core.split(['.', '-', '_'])
        .map(|p| {
            let digits: String = p.chars().take_while(|c| c.is_ascii_digit()).collect();
            let rest: String = p.chars().skip(digits.len()).collect();
            (digits.parse().unwrap_or(0), rest)
        })
        .collect()
}

pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let (pa, pb) = (split_version(a), split_version(b));
    for i in 0..pa.len().max(pb.len()) {
        let x = pa.get(i).cloned().unwrap_or((0, String::new()));
        let y = pb.get(i).cloned().unwrap_or((0, String::new()));
        match x.0.cmp(&y.0) {
            Ordering::Equal => {}
            o => return o,
        }
        // A pre-release suffix sorts before the plain number ("1.0-beta" < "1.0").
        match (x.1.is_empty(), y.1.is_empty()) {
            (true, false) => return Ordering::Greater,
            (false, true) => return Ordering::Less,
            _ => match x.1.cmp(&y.1) {
                Ordering::Equal => {}
                o => return o,
            },
        }
    }
    Ordering::Equal
}

fn fabric_predicate(pred: &str, v: &str) -> Option<bool> {
    let pred = pred.trim();
    if pred.is_empty() || pred == "*" {
        return Some(true);
    }
    let (op, ver) = ["==", ">=", "<=", ">", "<", "=", "~", "^"]
        .iter()
        .find_map(|op| pred.strip_prefix(op).map(|r| (*op, r.trim())))
        .unwrap_or(("=", pred));
    if ver.contains('x') || ver.contains('X') || ver.ends_with(".*") {
        let prefix = ver.trim_end_matches(['x', 'X', '*']).trim_end_matches('.');
        return Some(v == prefix || v.starts_with(&format!("{prefix}.")));
    }
    let c = compare_versions(v, ver);
    Some(match op {
        ">=" => c != Ordering::Less,
        "<=" => c != Ordering::Greater,
        ">" => c == Ordering::Greater,
        "<" => c == Ordering::Less,
        "~" => {
            let parts: Vec<&str> = ver.split('.').collect();
            let upper = if parts.len() >= 2 { format!("{}.{}", parts[0], parts[1].parse::<u64>().unwrap_or(0) + 1) } else { format!("{}", parts[0].parse::<u64>().unwrap_or(0) + 1) };
            c != Ordering::Less && compare_versions(v, &upper) == Ordering::Less
        }
        "^" => {
            let major = ver.split('.').next().unwrap_or("0").parse::<u64>().unwrap_or(0);
            c != Ordering::Less && compare_versions(v, &format!("{}", major + 1)) == Ordering::Less
        }
        _ => c == Ordering::Equal,
    })
}

/// Fabric/Quilt-style range ("||" alternatives of space-separated predicates).
pub fn fabric_range_matches(range: &str, v: &str) -> Option<bool> {
    let mut any = false;
    for alt in range.split("||") {
        let mut all = true;
        for pred in alt.split_whitespace() {
            all &= fabric_predicate(pred, v)?;
        }
        if alt.trim().is_empty() {
            all = true;
        }
        any |= all;
    }
    Some(any)
}

/// Maven range ("[1.20,1.21)", "[47,)", "(,2.0]", "1.0" = soft requirement).
pub fn maven_range_matches(range: &str, v: &str) -> Option<bool> {
    let range = range.trim();
    if range.is_empty() || range == "*" {
        return Some(true);
    }
    if !range.starts_with(['[', '(']) {
        return Some(true);
    }
    let mut any = false;
    let mut rest = range;
    while !rest.is_empty() {
        let end = rest.find([']', ')'])?;
        let part = &rest[..=end];
        rest = rest[end + 1..].trim_start_matches(',').trim();
        let inc_lo = part.starts_with('[');
        let inc_hi = part.ends_with(']');
        let inner = &part[1..part.len() - 1];
        let ok = match inner.split_once(',') {
            None => compare_versions(v, inner.trim()) == Ordering::Equal,
            Some((lo, hi)) => {
                let (lo, hi) = (lo.trim(), hi.trim());
                let lo_ok = lo.is_empty() || {
                    let c = compare_versions(v, lo);
                    c == Ordering::Greater || (inc_lo && c == Ordering::Equal)
                };
                let hi_ok = hi.is_empty() || {
                    let c = compare_versions(v, hi);
                    c == Ordering::Less || (inc_hi && c == Ordering::Equal)
                };
                lo_ok && hi_ok
            }
        };
        any |= ok;
    }
    Some(any)
}

fn range_matches(meta: &ModMeta, range: &str, v: &str) -> Option<bool> {
    if meta.loader == "forge" || meta.loader == "neoforge" { maven_range_matches(range, v) } else { fabric_range_matches(range, v) }
}

// ---------------------------------------------------------------------------

const BUILTIN: &[&str] = &[
    "minecraft", "java", "fabricloader", "fabric-loader", "quilt_loader", "quilt-loader", "forge", "neoforge", "fml", "javafml", "lowcodefml", "mcp",
];

/// Groups of mods that do the same job and must not be combined.
const EXCLUSIVE_GROUPS: &[(&str, &[&str])] = &[
    ("Rendering engine replacements", &["sodium", "embeddium", "rubidium", "magnesium", "optifine", "vintagium"]),
    ("Shader loaders", &["iris", "oculus", "optifine"]),
    ("Lighting engine replacements", &["starlight", "phosphor", "scalablelux"]),
    ("Entity culling", &["entityculling", "entity_culling", "aiimprovements_culling"]),
];

const PERFORMANCE_MODS: &[&str] = &["sodium", "embeddium", "ferritecore", "modernfix", "lithium", "canary", "radium", "c2me", "immediatelyfast", "entityculling"];

fn ids_of(m: &ModMeta) -> impl Iterator<Item = String> + '_ {
    std::iter::once(m.id.clone()).chain(m.provides.iter().cloned()).chain(m.extra_mods.iter().map(|e| e.id.clone()))
}

pub fn analyze_files(mods: &[ModFile], loader: Loader, loader_version: Option<&str>, mc: &str, max_memory_mb: u32, total_memory_mb: u64) -> Vec<Issue> {
    let enabled: Vec<&ModFile> = mods.iter().filter(|m| m.enabled).collect();
    let mut issues = Vec::new();

    // Provided ids -> files
    let mut provided: HashMap<String, Vec<String>> = HashMap::new();
    let mut versions: HashMap<String, String> = HashMap::new();
    for m in &enabled {
        if let Some(meta) = &m.meta {
            for id in ids_of(meta) {
                provided.entry(id.clone()).or_default().push(m.file_name.clone());
            }
            versions.insert(meta.id.clone(), meta.version.clone());
            for e in &meta.extra_mods {
                versions.entry(e.id.clone()).or_insert(e.version.clone());
            }
        }
    }
    let has = |id: &str| provided.contains_key(id) || (id.starts_with("fabric-") && (provided.contains_key("fabric-api") || provided.contains_key("fabric"))) || (id.starts_with("quilted_fabric") && provided.contains_key("qsl"));

    // 1. Duplicates (same primary id in two jars).
    let mut primary: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for m in &enabled {
        if let Some(meta) = &m.meta {
            primary.entry(meta.id.clone()).or_default().push(m.file_name.clone());
        }
    }
    for (id, files) in &primary {
        if files.len() > 1 {
            issues.push(Issue {
                severity: "error".into(),
                category: "duplicate".into(),
                title: format!("Duplicate mod: {id}"),
                explanation: format!("{} files contain the same mod ({id}). Loaders refuse to start or load an unpredictable copy. Keep only the newest file.", files.len()),
                files: files.clone(),
                fixes: files.iter().skip(1).map(|f| Fix { label: format!("Disable {f}"), action: "disable".into(), target: format!("mods/{f}") }).collect(),
            });
        }
    }

    // 2–4. Dependencies.
    for m in &enabled {
        let Some(meta) = &m.meta else { continue };
        for d in &meta.deps {
            if d.id == "minecraft" {
                if d.kind == "required" && let Some(false) = range_matches(meta, &d.range, mc) {
                    issues.push(Issue {
                        severity: "error".into(),
                        category: "version".into(),
                        title: format!("{} does not support Minecraft {mc}", meta.name),
                        explanation: format!("{} declares Minecraft {}; this instance runs {mc}. Install a build for {mc}.", meta.name, d.range),
                        files: vec![m.file_name.clone()],
                        fixes: vec![Fix { label: "Disable mod".into(), action: "disable".into(), target: format!("mods/{}", m.file_name) }],
                    });
                }
                continue;
            }
            if ["fabricloader", "quilt_loader", "neoforge", "forge"].contains(&d.id.as_str()) {
                if d.kind == "required"
                    && let Some(lv) = loader_version
                {
                    let lv_short = if d.id == "forge" { lv.split('-').nth(1).unwrap_or(lv) } else { lv };
                    let loader_matches = (d.id == "fabricloader" && loader == Loader::Fabric) || (d.id == "quilt_loader" && loader == Loader::Quilt) || (d.id == "neoforge" && loader == Loader::NeoForge) || (d.id == "forge" && loader == Loader::Forge);
                    if loader_matches && let Some(false) = range_matches(meta, &d.range, lv_short) {
                        issues.push(Issue {
                            severity: "error".into(),
                            category: "loader".into(),
                            title: format!("{} needs a different {} version", meta.name, d.id),
                            explanation: format!("{} requires {} {}, but the instance uses {lv_short}. Change the loader version in the instance settings.", meta.name, d.id, d.range),
                            files: vec![m.file_name.clone()],
                            fixes: vec![Fix { label: "Open instance settings".into(), action: "settings".into(), target: "version".into() }],
                        });
                    }
                }
                continue;
            }
            if BUILTIN.contains(&d.id.as_str()) {
                continue;
            }
            match d.kind.as_str() {
                "required" => {
                    if !has(&d.id) {
                        issues.push(Issue {
                            severity: "error".into(),
                            category: "missing-dependency".into(),
                            title: format!("{} is missing {}", meta.name, d.id),
                            explanation: format!("{} requires the mod \"{}\" ({}), which is not installed or is disabled.", meta.name, d.id, if d.range == "*" { "any version".to_string() } else { d.range.clone() }),
                            files: vec![m.file_name.clone()],
                            fixes: vec![Fix { label: format!("Search for {}", d.id), action: "install".into(), target: d.id.clone() }],
                        });
                    } else if let Some(v) = versions.get(&d.id)
                        && let Some(false) = range_matches(meta, &d.range, v)
                    {
                        issues.push(Issue {
                            severity: "warning".into(),
                            category: "version".into(),
                            title: format!("{} wants {} {}", meta.name, d.id, d.range),
                            explanation: format!("Installed {} is version {v}, outside the range {} declared by {}. Update or downgrade one of them.", d.id, d.range, meta.name),
                            files: [vec![m.file_name.clone()], provided.get(&d.id).cloned().unwrap_or_default()].concat(),
                            fixes: vec![],
                        });
                    }
                }
                "incompatible" => {
                    if let Some(files) = provided.get(&d.id) {
                        let matches = versions.get(&d.id).and_then(|v| range_matches(meta, &d.range, v)).unwrap_or(true);
                        if matches {
                            issues.push(Issue {
                                severity: "error".into(),
                                category: "incompatible".into(),
                                title: format!("{} is incompatible with {}", meta.name, d.id),
                                explanation: format!("{} explicitly declares it cannot run alongside {}. Disable one of them.", meta.name, d.id),
                                files: [vec![m.file_name.clone()], files.clone()].concat(),
                                fixes: files.iter().map(|f| Fix { label: format!("Disable {f}"), action: "disable".into(), target: format!("mods/{f}") }).collect(),
                            });
                        }
                    }
                }
                _ => {}
            }
        }
    }

    // 5. Loader mismatch.
    for m in &enabled {
        let Some(meta) = &m.meta else { continue };
        let ok = loader.accepts(&meta.loader) || (loader == Loader::NeoForge && meta.loader == "forge" && mc == "1.20.1");
        if !ok {
            issues.push(Issue {
                severity: if loader == Loader::Vanilla { "warning".into() } else { "error".into() },
                category: "loader".into(),
                title: format!("{} is a {} mod", meta.name, meta.loader),
                explanation: if loader == Loader::Vanilla {
                    "This instance has no mod loader, so mods in the mods folder are ignored.".into()
                } else {
                    format!("This instance uses {}; {} mods cannot be loaded by it.", loader.as_str(), meta.loader)
                },
                files: vec![m.file_name.clone()],
                fixes: vec![Fix { label: "Disable mod".into(), action: "disable".into(), target: format!("mods/{}", m.file_name) }],
            });
        }
    }
    let unknown: Vec<String> = enabled.iter().filter(|m| m.meta.is_none()).map(|m| m.file_name.clone()).collect();
    if !unknown.is_empty() {
        issues.push(Issue {
            severity: "info".into(),
            category: "unknown".into(),
            title: format!("{} file(s) without mod metadata", unknown.len()),
            explanation: "These jars contain no recognizable mod metadata. They may be libraries, coremods or not mods at all.".into(),
            files: unknown,
            fixes: vec![],
        });
    }

    // 6. Known problematic combinations.
    for (label, group) in EXCLUSIVE_GROUPS {
        let present: Vec<&str> = group.iter().copied().filter(|id| primary.contains_key(*id)).collect();
        let distinct: HashSet<&str> = present.iter().copied().collect();
        if distinct.len() > 1 {
            let files: Vec<String> = present.iter().flat_map(|id| primary[*id].clone()).collect();
            issues.push(Issue {
                severity: "error".into(),
                category: "known-conflict".into(),
                title: format!("{label}: {}", present.join(" + ")),
                explanation: format!("{} replace the same part of the game and are known to crash or corrupt rendering when combined. Keep one.", present.join(", ")),
                files: files.clone(),
                fixes: files.iter().skip(1).map(|f| Fix { label: format!("Disable {f}"), action: "disable".into(), target: format!("mods/{f}") }).collect(),
            });
        }
    }
    if primary.contains_key("optifine") && matches!(loader, Loader::Fabric | Loader::Quilt) && !primary.contains_key("optifabric") {
        issues.push(Issue {
            severity: "error".into(),
            category: "known-conflict".into(),
            title: "OptiFine on Fabric without OptiFabric".into(),
            explanation: "OptiFine is not a Fabric mod; it needs OptiFabric to load and is still incompatible with many Fabric mods. Sodium + Iris are the usual replacements.".into(),
            files: primary["optifine"].clone(),
            fixes: vec![Fix { label: "Search Sodium".into(), action: "install".into(), target: "sodium".into() }],
        });
    }

    // 7. Memory & performance.
    let n = enabled.len();
    if n > 0 {
        let recommended = (2048 + n as u32 * 24).min(12288);
        if max_memory_mb < recommended.min(16384) && n >= 30 {
            issues.push(Issue {
                severity: "warning".into(),
                category: "performance".into(),
                title: format!("{max_memory_mb} MB may be too little for {n} mods"),
                explanation: format!("Modded instances need roughly 2 GB plus ~24 MB per mod. About {recommended} MB is a reasonable starting point here; too little memory causes stutter and OutOfMemoryError crashes."),
                files: vec![],
                fixes: vec![Fix { label: format!("Set memory to {recommended} MB"), action: "settings".into(), target: format!("memory:{recommended}") }],
            });
        }
        if n >= 40 && !PERFORMANCE_MODS.iter().any(|p| primary.contains_key(*p)) && loader != Loader::Vanilla {
            issues.push(Issue {
                severity: "info".into(),
                category: "performance".into(),
                title: "No performance mods installed".into(),
                explanation: "Large modpacks usually benefit from optimization mods such as Sodium/Embeddium (rendering), FerriteCore (memory) and ModernFix (startup). Results vary by pack.".into(),
                files: vec![],
                fixes: vec![Fix {
                    label: "Find performance mods".into(),
                    action: "install".into(),
                    target: match loader {
                        Loader::Forge | Loader::NeoForge => "embeddium",
                        _ => "sodium",
                    }
                    .into(),
                }],
            });
        }
    }
    if total_memory_mb > 0 && max_memory_mb as u64 > total_memory_mb * 3 / 4 {
        issues.push(Issue {
            severity: "warning".into(),
            category: "performance".into(),
            title: "Memory allocation exceeds 75% of system RAM".into(),
            explanation: format!("{max_memory_mb} MB of {total_memory_mb} MB is allocated to the game. The OS and the JVM's off-heap memory need room too; this can cause swapping and freezes."),
            files: vec![],
            fixes: vec![Fix { label: "Lower memory".into(), action: "settings".into(), target: format!("memory:{}", (total_memory_mb / 2).max(2048)) }],
        });
    }

    // 8. Same mixin config in different jars (forks/duplicates under different ids).
    let mut mixins: HashMap<&str, Vec<String>> = HashMap::new();
    for m in &enabled {
        if let Some(meta) = &m.meta {
            for c in &meta.mixins {
                mixins.entry(c.as_str()).or_default().push(m.file_name.clone());
            }
        }
    }
    for (cfg, files) in mixins {
        if files.len() > 1 {
            issues.push(Issue {
                severity: "warning".into(),
                category: "config".into(),
                title: format!("Mixin config {cfg} appears in {} jars", files.len()),
                explanation: "Two jars apply the same mixin configuration. This usually means two builds or forks of the same mod are installed.".into(),
                files,
                fixes: vec![],
            });
        }
    }

    let rank = |s: &str| match s {
        "error" => 0,
        "warning" => 1,
        _ => 2,
    };
    // The same problem reported by duplicate jars should appear once.
    let mut seen = HashSet::new();
    issues.retain(|i| seen.insert((i.category.clone(), i.title.clone())));
    issues.sort_by_key(|i| rank(&i.severity));
    issues
}

pub fn analyze(core: &Core, inst_id: &str) -> Result<Report> {
    let inst = instance::load(core, inst_id)?;
    let gd = instance::game_dir(core, inst_id)?;
    let mods = crate::modmeta::scan_mods(core, &gd.join("mods"))?;
    let max = inst.java.max_memory_mb.unwrap_or(core.settings().default_memory_mb);
    let total = crate::system::total_memory_mb();
    let mut issues = analyze_files(&mods, inst.loader, inst.loader_version.as_deref(), &inst.minecraft, max, total);

    // Orphaned config files (config for mods that are no longer installed).
    let ids: HashSet<String> = mods.iter().filter_map(|m| m.meta.as_ref()).flat_map(|m| ids_of(m).collect::<Vec<_>>()).collect();
    if !ids.is_empty()
        && let Ok(rd) = std::fs::read_dir(gd.join("config"))
    {
        let orphans: Vec<String> = rd
            .flatten()
            .filter(|e| e.path().is_file())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| {
                let stem = n.split(['.', '-']).next().unwrap_or("").to_lowercase();
                stem.len() >= 4 && !ids.iter().any(|id| id.starts_with(&stem) || stem.starts_with(id.as_str()))
            })
            .collect();
        if orphans.len() >= 3 {
            issues.push(Issue {
                severity: "info".into(),
                category: "config".into(),
                title: format!("{} config files may belong to removed mods", orphans.len()),
                explanation: "These files in config/ do not match any installed mod id. They are harmless but can be cleaned up (match is heuristic; check before deleting).".into(),
                files: orphans.into_iter().take(30).collect(),
                fixes: vec![Fix { label: "Open config folder".into(), action: "open".into(), target: "config".into() }],
            });
        }
    }

    Ok(Report {
        instance_id: inst_id.into(),
        mod_count: mods.len(),
        enabled_count: mods.iter().filter(|m| m.enabled).count(),
        issues,
        generated_at: crate::db::now(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modmeta::Dep;

    #[test]
    fn version_compare() {
        assert_eq!(compare_versions("1.20.1", "1.20"), Ordering::Greater);
        assert_eq!(compare_versions("1.0-beta", "1.0"), Ordering::Less);
        assert_eq!(compare_versions("0.15.11", "0.15.3"), Ordering::Greater);
        assert_eq!(compare_versions("47.2.0", "47.2.0"), Ordering::Equal);
    }
    #[test]
    fn fabric_ranges() {
        assert_eq!(fabric_range_matches(">=1.20 <1.21", "1.20.4"), Some(true));
        assert_eq!(fabric_range_matches("1.20.x", "1.20.1"), Some(true));
        assert_eq!(fabric_range_matches("1.20.x", "1.21"), Some(false));
        assert_eq!(fabric_range_matches("~1.20", "1.20.6"), Some(true));
        assert_eq!(fabric_range_matches("1.19.4 || 1.20.1", "1.20.1"), Some(true));
        assert_eq!(fabric_range_matches("*", "anything"), Some(true));
    }
    #[test]
    fn maven_ranges() {
        assert_eq!(maven_range_matches("[47,)", "47.2.0"), Some(true));
        assert_eq!(maven_range_matches("[1.20,1.21)", "1.21"), Some(false));
        assert_eq!(maven_range_matches("[1.20,1.21)", "1.20.1"), Some(true));
        assert_eq!(maven_range_matches("(,2.0]", "2.0"), Some(true));
        assert_eq!(maven_range_matches("[1.0,2.0),[3.0,)", "3.5"), Some(true));
        assert_eq!(maven_range_matches("1.0", "0.1"), Some(true));
    }
    #[test]
    fn detects_problems() {
        let m = |file: &str, id: &str, loader: &str, deps: Vec<Dep>| ModFile {
            file_name: file.into(),
            size: 1,
            enabled: true,
            sha1: String::new(),
            modified: 0,
            meta: Some(ModMeta { id: id.into(), name: id.into(), version: "1.0".into(), loader: loader.into(), deps, ..Default::default() }),
        };
        let dep = |id: &str, kind: &str| Dep { id: id.into(), range: "*".into(), kind: kind.into() };
        let mods = vec![
            m("sodium-a.jar", "sodium", "fabric", vec![dep("fabric-api-base", "required")]),
            m("sodium-b.jar", "sodium", "fabric", vec![]),
            m("embeddium.jar", "embeddium", "forge", vec![]),
            m("needs.jar", "needs", "fabric", vec![dep("cloth-config", "required"), dep("minecraft", "required")]),
            m("fabric-api.jar", "fabric-api", "fabric", vec![]),
        ];
        let issues = analyze_files(&mods, Loader::Fabric, Some("0.15.0"), "1.20.1", 4096, 16000);
        let cats: Vec<&str> = issues.iter().map(|i| i.category.as_str()).collect();
        assert!(cats.contains(&"duplicate"));
        assert!(cats.contains(&"missing-dependency"));
        assert!(cats.contains(&"loader")); // forge mod in fabric
        assert!(cats.contains(&"known-conflict")); // sodium + embeddium
        // fabric-api-base is satisfied by fabric-api
        assert!(!issues.iter().any(|i| i.title.contains("fabric-api-base")));
    }
}
