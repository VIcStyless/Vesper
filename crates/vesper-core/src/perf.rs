//! Performance profiles and the optimization assistant. Recommendations are explained and
//! only applied with the user's consent (the UI applies them via instance settings).
use crate::Core;
use crate::error::Result;
use crate::instance;
use crate::loaders::Loader;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub memory_mb: u32,
    pub jvm_args: &'static [&'static str],
}

pub const PROFILES: &[Profile] = &[
    Profile {
        id: "balanced",
        name: "Balanced",
        description: "Sensible defaults for vanilla and light mod use. G1 garbage collector with modest pause targets.",
        memory_mb: 4096,
        jvm_args: &["-XX:+UseG1GC", "-XX:MaxGCPauseMillis=50"],
    },
    Profile {
        id: "low-end",
        name: "Low-end PC",
        description: "For 4–8 GB machines: small heap so the OS keeps room, fewer GC threads.",
        memory_mb: 2048,
        jvm_args: &["-XX:+UseG1GC", "-XX:MaxGCPauseMillis=100", "-XX:ParallelGCThreads=2"],
    },
    Profile {
        id: "high-fps",
        name: "High FPS",
        description: "Shorter GC pauses to reduce stutter. Pair with rendering optimization mods for real FPS gains.",
        memory_mb: 4096,
        jvm_args: &["-XX:+UseG1GC", "-XX:MaxGCPauseMillis=37", "-XX:+ParallelRefProcEnabled", "-XX:G1HeapRegionSize=16M"],
    },
    Profile {
        id: "modded",
        name: "Modded Minecraft",
        description: "Larger heap and G1 tuning commonly used for big modpacks (Aikar-style flags).",
        memory_mb: 6144,
        jvm_args: &[
            "-XX:+UseG1GC",
            "-XX:+ParallelRefProcEnabled",
            "-XX:MaxGCPauseMillis=200",
            "-XX:+UnlockExperimentalVMOptions",
            "-XX:+DisableExplicitGC",
            "-XX:G1NewSizePercent=30",
            "-XX:G1MaxNewSizePercent=40",
            "-XX:G1HeapRegionSize=8M",
            "-XX:G1ReservePercent=20",
            "-XX:InitiatingHeapOccupancyPercent=15",
        ],
    },
    Profile {
        id: "shaders",
        name: "Shader gaming",
        description: "Extra heap headroom for shader packs and high render distances.",
        memory_mb: 6144,
        jvm_args: &["-XX:+UseG1GC", "-XX:MaxGCPauseMillis=50", "-XX:G1HeapRegionSize=16M"],
    },
    Profile {
        id: "max-quality",
        name: "Maximum visual quality",
        description: "Large heap for high resolution resource packs, shaders and long render distances. Needs 16 GB+ of RAM.",
        memory_mb: 8192,
        jvm_args: &["-XX:+UseG1GC", "-XX:MaxGCPauseMillis=50", "-XX:G1HeapRegionSize=32M", "-XX:+ParallelRefProcEnabled"],
    },
];

pub fn profile(id: &str) -> Option<&'static Profile> {
    PROFILES.iter().find(|p| p.id == id)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub severity: String,
    pub title: String,
    pub explanation: String,
    /// Machine-readable change the UI can apply after confirmation, e.g. "memory:6144", "profile:modded", "jvm:clear".
    pub change: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    pub total_memory_mb: u64,
    pub cpu_threads: usize,
    pub allocated_mb: u32,
    pub mod_count: usize,
    pub recommended_mb: u32,
    pub recommended_profile: String,
    pub recommendations: Vec<Recommendation>,
}

pub fn recommended_memory(total_mb: u64, mods: usize, shaders: bool) -> u32 {
    let base: u32 = if mods == 0 { 2048 } else { 2048 + mods as u32 * 24 };
    let base = if shaders { base + 1024 } else { base };
    let cap = (total_mb as u32 / 2).max(1024);
    base.min(cap).min(12288).max(1024) / 256 * 256
}

pub fn assess(core: &Core, inst_id: &str) -> Result<Assessment> {
    let inst = instance::load(core, inst_id)?;
    let gd = instance::game_dir(core, inst_id)?;
    let sys = crate::system::info();
    let mods = crate::modmeta::scan_mods(core, &gd.join("mods"))?.into_iter().filter(|m| m.enabled).count();
    let shaders = std::fs::read_dir(gd.join("shaderpacks")).map(|r| r.flatten().any(|e| !e.file_name().to_string_lossy().ends_with(".txt"))).unwrap_or(false);
    let allocated = inst.java.max_memory_mb.unwrap_or(core.settings().default_memory_mb);
    let rec_mb = recommended_memory(sys.total_memory_mb, mods, shaders);
    let rec_profile = if sys.total_memory_mb < 8192 {
        "low-end"
    } else if shaders {
        "shaders"
    } else if mods >= 30 {
        "modded"
    } else {
        "balanced"
    };
    let mut recs = Vec::new();
    if (allocated as u64) > sys.total_memory_mb * 3 / 4 {
        recs.push(Recommendation {
            severity: "warning".into(),
            title: "Too much memory allocated".into(),
            explanation: format!("{allocated} MB is more than 75% of your {} MB. The OS, drivers and Java's off-heap memory need room; over-allocating causes swapping and long GC pauses.", sys.total_memory_mb),
            change: Some(format!("memory:{rec_mb}")),
        });
    } else if allocated + 512 < rec_mb {
        recs.push(Recommendation {
            severity: "warning".into(),
            title: "Memory may be insufficient".into(),
            explanation: format!("With {mods} mods{}, about {rec_mb} MB is a reasonable allocation; {allocated} MB risks stutter and OutOfMemoryError.", if shaders { " and shader packs" } else { "" }),
            change: Some(format!("memory:{rec_mb}")),
        });
    } else if allocated > rec_mb * 2 && allocated > 8192 {
        recs.push(Recommendation {
            severity: "info".into(),
            title: "More memory than needed".into(),
            explanation: format!("{allocated} MB is far above what this instance typically needs ({rec_mb} MB). Larger heaps can make garbage collection pauses longer, not shorter."),
            change: Some(format!("memory:{rec_mb}")),
        });
    }
    let args = inst.java.jvm_args.clone() + " " + &core.settings().default_jvm_args;
    let gcs = ["-XX:+UseG1GC", "-XX:+UseZGC", "-XX:+UseShenandoahGC", "-XX:+UseParallelGC", "-XX:+UseSerialGC", "-XX:+UseConcMarkSweepGC"];
    let used: Vec<&str> = gcs.iter().copied().filter(|g| args.contains(g)).collect();
    if used.len() > 1 {
        recs.push(Recommendation {
            severity: "error".into(),
            title: "Conflicting garbage collectors".into(),
            explanation: format!("Your JVM arguments enable {}; Java refuses to start with more than one collector.", used.join(" and ")),
            change: Some("jvm:clear".into()),
        });
    }
    if args.contains("-XX:+UseConcMarkSweepGC") {
        recs.push(Recommendation {
            severity: "warning".into(),
            title: "CMS garbage collector is obsolete".into(),
            explanation: "CMS was removed in Java 14; modern Minecraft (Java 17+) will not start with it.".into(),
            change: Some("jvm:clear".into()),
        });
    }
    if args.contains("-Xmx") || args.contains("-Xms") {
        recs.push(Recommendation {
            severity: "warning".into(),
            title: "Memory set in JVM arguments".into(),
            explanation: "-Xmx/-Xms in custom arguments override the memory slider and are easy to forget. Use the memory setting instead.".into(),
            change: None,
        });
    }
    let n_flags = args.split_whitespace().filter(|a| a.starts_with("-XX:")).count();
    if n_flags > 20 {
        recs.push(Recommendation {
            severity: "info".into(),
            title: "Very long list of JVM flags".into(),
            explanation: format!("{n_flags} -XX flags are set. Copied flag lists often contain options for other Java versions; prefer a performance profile."),
            change: Some(format!("profile:{rec_profile}")),
        });
    }
    if sys.cpu_threads > 0 && sys.cpu_threads <= 4 {
        recs.push(Recommendation {
            severity: "info".into(),
            title: "Few CPU threads".into(),
            explanation: format!("{} threads available. Lower simulation distance and avoid heavy tech mods for smoother play.", sys.cpu_threads),
            change: None,
        });
    }
    if inst.loader != Loader::Vanilla && mods >= 1 {
        let gd_mods = crate::modmeta::scan_mods(core, &gd.join("mods"))?;
        let has_render = gd_mods.iter().filter_map(|m| m.meta.as_ref()).any(|m| ["sodium", "embeddium", "rubidium", "optifine", "nvidium"].contains(&m.id.as_str()));
        if !has_render {
            recs.push(Recommendation {
                severity: "info".into(),
                title: "No rendering optimization mod".into(),
                explanation: match inst.loader {
                    Loader::Forge | Loader::NeoForge => "Embeddium is a widely used rendering optimization for Forge/NeoForge. Gains depend on your GPU and pack.".into(),
                    _ => "Sodium is a widely used rendering optimization for Fabric/Quilt. Gains depend on your GPU and pack.".into(),
                },
                change: None,
            });
        }
    }
    if inst.performance_profile.as_deref() != Some(rec_profile) {
        recs.push(Recommendation {
            severity: "info".into(),
            title: format!("Suggested profile: {}", profile(rec_profile).map(|p| p.name).unwrap_or(rec_profile)),
            explanation: profile(rec_profile).map(|p| p.description.to_string()).unwrap_or_default(),
            change: Some(format!("profile:{rec_profile}")),
        });
    }
    Ok(Assessment {
        total_memory_mb: sys.total_memory_mb,
        cpu_threads: sys.cpu_threads,
        allocated_mb: allocated,
        mod_count: mods,
        recommended_mb: rec_mb,
        recommended_profile: rec_profile.into(),
        recommendations: recs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn memory_recs() {
        assert_eq!(recommended_memory(16384, 0, false), 2048);
        assert_eq!(recommended_memory(16384, 200, false), 6656);
        assert_eq!(recommended_memory(4096, 200, true), 2048);
        assert!(profile("modded").is_some());
    }
}
