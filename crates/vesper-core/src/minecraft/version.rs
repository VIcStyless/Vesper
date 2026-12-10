//! Version JSON model, rule evaluation, inheritance merging and library resolution.
use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

pub const LIBRARIES_BASE: &str = "https://libraries.minecraft.net/";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VersionJson {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inherits_from: Option<String>,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub main_class: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minecraft_arguments: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arguments: Option<Arguments>,
    #[serde(default)]
    pub libraries: Vec<Library>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub downloads: Option<HashMap<String, Artifact>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_index: Option<AssetIndexRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assets: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub java_version: Option<JavaVersionReq>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logging: Option<Logging>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jar: Option<String>,
    #[serde(default)]
    pub release_time: String,
    #[serde(default)]
    pub time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Arguments {
    #[serde(default)]
    pub game: Vec<Argument>,
    #[serde(default)]
    pub jvm: Vec<Argument>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Argument {
    Plain(String),
    Conditional { rules: Vec<Rule>, value: StringOrVec },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum StringOrVec {
    One(String),
    Many(Vec<String>),
}
impl StringOrVec {
    pub fn to_vec(&self) -> Vec<String> {
        match self {
            StringOrVec::One(s) => vec![s.clone()],
            StringOrVec::Many(v) => v.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os: Option<OsRule>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub features: Option<HashMap<String, bool>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct OsRule {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Artifact {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha1: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default)]
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LibDownloads {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artifact: Option<Artifact>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub classifiers: Option<HashMap<String, Artifact>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Extract {
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Library {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub downloads: Option<LibDownloads>,
    /// Maven repository base (Fabric/Quilt/legacy Forge style).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub natives: Option<HashMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extract: Option<Extract>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rules: Option<Vec<Rule>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha1: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIndexRef {
    pub id: String,
    pub sha1: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub total_size: u64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaVersionReq {
    #[serde(default)]
    pub component: String,
    pub major_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Logging {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<LoggingClient>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoggingClient {
    pub argument: String,
    pub file: LoggingFile,
    #[serde(rename = "type", default)]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoggingFile {
    pub id: String,
    pub sha1: String,
    #[serde(default)]
    pub size: u64,
    pub url: String,
}

// ---------------------------------------------------------------------------
// Platform & rules

#[derive(Debug, Clone)]
pub struct Platform {
    pub os: &'static str, // linux | osx | windows
    pub arch: &'static str, // x86_64 | x86 | arm64 | arm32
    pub os_version: String,
}

impl Platform {
    pub fn current() -> Self {
        let os = match std::env::consts::OS {
            "macos" => "osx",
            "windows" => "windows",
            _ => "linux",
        };
        let arch = match std::env::consts::ARCH {
            "x86" => "x86",
            "aarch64" => "arm64",
            "arm" => "arm32",
            _ => "x86_64",
        };
        Self { os, arch, os_version: sysinfo::System::os_version().unwrap_or_default() }
    }
    pub fn arch_bits(&self) -> &'static str {
        if self.arch == "x86" || self.arch == "arm32" { "32" } else { "64" }
    }
    pub fn classpath_separator(&self) -> &'static str {
        if self.os == "windows" { ";" } else { ":" }
    }
}

pub type Features = HashSet<String>;

impl Rule {
    fn matches(&self, p: &Platform, features: &Features) -> bool {
        if let Some(os) = &self.os {
            if let Some(name) = &os.name {
                // Some third-party JSONs use "osx-arm64"/"linux-arm64" style names.
                let ok = match name.as_str() {
                    "osx-arm64" => p.os == "osx" && p.arch == "arm64",
                    "linux-arm64" => p.os == "linux" && p.arch == "arm64",
                    "linux-arm32" => p.os == "linux" && p.arch == "arm32",
                    "windows-arm64" => p.os == "windows" && p.arch == "arm64",
                    n => n == p.os,
                };
                if !ok {
                    return false;
                }
            }
            if let Some(arch) = &os.arch {
                let ok = match arch.as_str() {
                    "x86" => p.arch == "x86",
                    "x86_64" | "amd64" => p.arch == "x86_64",
                    "arm64" | "aarch64" => p.arch == "arm64",
                    other => other == p.arch,
                };
                if !ok {
                    return false;
                }
            }
            if let Some(ver) = &os.version
                && let Ok(re) = regex::Regex::new(ver)
                && !re.is_match(&p.os_version)
            {
                return false;
            }
        }
        if let Some(fs) = &self.features {
            for (k, v) in fs {
                if features.contains(k) != *v {
                    return false;
                }
            }
        }
        true
    }
}

pub fn rules_allow(rules: Option<&[Rule]>, p: &Platform, features: &Features) -> bool {
    let Some(rules) = rules else { return true };
    if rules.is_empty() {
        return true;
    }
    let mut allowed = false;
    for r in rules {
        if r.matches(p, features) {
            allowed = r.action == "allow";
        }
    }
    allowed
}

// ---------------------------------------------------------------------------
// Maven coordinates

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Maven {
    pub group: String,
    pub artifact: String,
    pub version: String,
    pub classifier: Option<String>,
    pub ext: String,
}

impl Maven {
    pub fn parse(name: &str) -> Result<Self> {
        let (coords, ext) = match name.split_once('@') {
            Some((c, e)) => (c, e.to_string()),
            None => (name, "jar".to_string()),
        };
        let parts: Vec<&str> = coords.split(':').collect();
        if parts.len() < 3 || parts.iter().any(|p| p.is_empty() || p.contains("..") || p.contains('/')) {
            return Err(Error::invalid(format!("invalid maven coordinate: {name}")));
        }
        Ok(Self {
            group: parts[0].to_string(),
            artifact: parts[1].to_string(),
            version: parts[2].to_string(),
            classifier: parts.get(3).map(|s| s.to_string()),
            ext,
        })
    }
    pub fn with_classifier(&self, c: &str) -> Self {
        let mut m = self.clone();
        m.classifier = Some(c.to_string());
        m
    }
    pub fn path(&self) -> String {
        let file = match &self.classifier {
            Some(c) => format!("{}-{}-{}.{}", self.artifact, self.version, c, self.ext),
            None => format!("{}-{}.{}", self.artifact, self.version, self.ext),
        };
        format!("{}/{}/{}/{}", self.group.replace('.', "/"), self.artifact, self.version, file)
    }
    /// Identity used for de-duplication: same artifact regardless of version.
    pub fn key(&self) -> String {
        format!("{}:{}:{}", self.group, self.artifact, self.classifier.as_deref().unwrap_or(""))
    }
}

// ---------------------------------------------------------------------------
// Merging

/// Merge a child version (e.g. a loader profile) onto its parent.
pub fn merge(parent: VersionJson, child: VersionJson) -> VersionJson {
    let mut out = parent;
    let mut libs = child.libraries;
    libs.extend(out.libraries);
    out.libraries = dedup_libraries(libs);
    out.id = child.id;
    out.inherits_from = None;
    if !child.main_class.is_empty() {
        out.main_class = child.main_class;
    }
    if !child.kind.is_empty() {
        out.kind = child.kind;
    }
    if child.minecraft_arguments.is_some() {
        out.minecraft_arguments = child.minecraft_arguments;
    }
    if let Some(ca) = child.arguments {
        let mut a = out.arguments.unwrap_or_default();
        a.game.extend(ca.game);
        a.jvm.extend(ca.jvm);
        out.arguments = Some(a);
    }
    if child.asset_index.is_some() {
        out.asset_index = child.asset_index;
    }
    if child.assets.is_some() {
        out.assets = child.assets;
    }
    if child.java_version.is_some() {
        out.java_version = child.java_version;
    }
    if child.logging.is_some() {
        out.logging = child.logging;
    }
    if child.downloads.is_some() {
        out.downloads = child.downloads;
    }
    if !child.release_time.is_empty() {
        out.release_time = child.release_time;
    }
    out
}

/// Keep the first occurrence of each artifact identity (child entries come first).
pub fn dedup_libraries(libs: Vec<Library>) -> Vec<Library> {
    let mut seen = HashSet::new();
    libs.into_iter()
        .filter(|l| {
            let key = Maven::parse(&l.name).map(|m| m.key()).unwrap_or_else(|_| l.name.clone());
            // Natives-only libraries share coordinates with their Java part: keep both.
            let key = if l.natives.is_some() { format!("{key}#natives") } else { key };
            seen.insert(key)
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Library resolution

#[derive(Debug, Clone)]
pub struct ResolvedLibrary {
    pub name: String,
    pub path: PathBuf,
    pub url: Option<String>,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub classpath: bool,
    pub native: bool,
    pub exclude: Vec<String>,
}

fn artifact_url(lib: &Library, rel: &str, a: Option<&Artifact>) -> Option<String> {
    if let Some(a) = a {
        return if a.url.is_empty() { None } else { Some(a.url.clone()) };
    }
    let base = lib.url.as_deref().unwrap_or(LIBRARIES_BASE);
    let base = if base.ends_with('/') { base.to_string() } else { format!("{base}/") };
    Some(format!("{base}{rel}"))
}

/// Resolve the libraries that apply to this platform into concrete files.
pub fn resolve_libraries(v: &VersionJson, libdir: &Path, p: &Platform, features: &Features) -> Result<Vec<ResolvedLibrary>> {
    let mut out = Vec::new();
    for lib in &v.libraries {
        if !rules_allow(lib.rules.as_deref(), p, features) {
            continue;
        }
        let maven = Maven::parse(&lib.name)?;
        let exclude = lib.extract.as_ref().map(|e| e.exclude.clone()).unwrap_or_default();
        // Old-style natives via classifier map.
        if let Some(natives) = &lib.natives {
            if let Some(cls) = natives.get(p.os) {
                let cls = cls.replace("${arch}", p.arch_bits());
                let art = lib.downloads.as_ref().and_then(|d| d.classifiers.as_ref()).and_then(|c| c.get(&cls));
                let rel = art.and_then(|a| a.path.clone()).unwrap_or_else(|| maven.with_classifier(&cls).path());
                crate::fsutil::sanitize_relative(&rel)?;
                out.push(ResolvedLibrary {
                    name: format!("{}:{}", lib.name, cls),
                    path: libdir.join(&rel),
                    url: artifact_url(lib, &rel, art),
                    sha1: art.and_then(|a| a.sha1.clone()),
                    size: art.and_then(|a| a.size),
                    classpath: false,
                    native: true,
                    exclude: exclude.clone(),
                });
            }
            // Natives-only entries have no main artifact.
            if lib.downloads.as_ref().and_then(|d| d.artifact.as_ref()).is_none() {
                continue;
            }
        }
        let art = lib.downloads.as_ref().and_then(|d| d.artifact.as_ref());
        if lib.downloads.is_some() && art.is_none() {
            continue;
        }
        let rel = art.and_then(|a| a.path.clone()).unwrap_or_else(|| maven.path());
        crate::fsutil::sanitize_relative(&rel)?;
        let is_native = maven.classifier.as_deref().is_some_and(|c| c.starts_with("natives-"));
        out.push(ResolvedLibrary {
            name: lib.name.clone(),
            path: libdir.join(&rel),
            url: artifact_url(lib, &rel, art),
            sha1: art.and_then(|a| a.sha1.clone()).or_else(|| lib.sha1.clone()),
            size: art.and_then(|a| a.size).or(lib.size),
            classpath: true,
            native: is_native,
            exclude,
        });
    }
    Ok(out)
}

/// Java major version required by a version (Mojang metadata; Java 8 when unspecified).
pub fn required_java(v: &VersionJson) -> (u32, String) {
    match &v.java_version {
        Some(j) => (j.major_version, if j.component.is_empty() { format!("java-{}", j.major_version) } else { j.component.clone() }),
        None => (8, "jre-legacy".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maven_paths() {
        let m = Maven::parse("org.lwjgl:lwjgl:3.3.1:natives-linux").unwrap();
        assert_eq!(m.path(), "org/lwjgl/lwjgl/3.3.1/lwjgl-3.3.1-natives-linux.jar");
        let m = Maven::parse("net.minecraftforge:forge:1.20.1-47.2.0:client@zip").unwrap();
        assert_eq!(m.path(), "net/minecraftforge/forge/1.20.1-47.2.0/forge-1.20.1-47.2.0-client.zip");
        assert!(Maven::parse("a:../b:c").is_err());
        assert!(Maven::parse("a:b").is_err());
    }

    #[test]
    fn rules() {
        let p = Platform { os: "linux", arch: "x86_64", os_version: "6.1".into() };
        let f = Features::new();
        let allow_osx: Vec<Rule> = serde_json::from_str(r#"[{"action":"allow","os":{"name":"osx"}}]"#).unwrap();
        assert!(!rules_allow(Some(&allow_osx), &p, &f));
        let disallow_osx: Vec<Rule> =
            serde_json::from_str(r#"[{"action":"allow"},{"action":"disallow","os":{"name":"osx"}}]"#).unwrap();
        assert!(rules_allow(Some(&disallow_osx), &p, &f));
        let feat: Vec<Rule> = serde_json::from_str(r#"[{"action":"allow","features":{"is_demo_user":true}}]"#).unwrap();
        assert!(!rules_allow(Some(&feat), &p, &f));
        let mut f2 = Features::new();
        f2.insert("is_demo_user".into());
        assert!(rules_allow(Some(&feat), &p, &f2));
        let x86: Vec<Rule> = serde_json::from_str(r#"[{"action":"allow","os":{"arch":"x86"}}]"#).unwrap();
        assert!(!rules_allow(Some(&x86), &p, &f));
    }

    #[test]
    fn merge_and_resolve() {
        let parent: VersionJson = serde_json::from_str(r#"{
            "id":"1.20.1","type":"release","mainClass":"net.minecraft.client.main.Main",
            "arguments":{"game":["--username","${auth_player_name}"],"jvm":["-cp","${classpath}"]},
            "libraries":[
              {"name":"org.ow2.asm:asm:9.0","downloads":{"artifact":{"path":"org/ow2/asm/asm/9.0/asm-9.0.jar","sha1":"aa","size":1,"url":"https://x/asm-9.0.jar"}}},
              {"name":"org.lwjgl:lwjgl:3.3.1:natives-linux","downloads":{"artifact":{"path":"org/lwjgl/lwjgl/3.3.1/lwjgl-3.3.1-natives-linux.jar","sha1":"bb","size":2,"url":"https://x/n.jar"}},"rules":[{"action":"allow","os":{"name":"linux"}}]},
              {"name":"org.lwjgl:lwjgl:3.3.1:natives-windows","downloads":{"artifact":{"path":"w.jar","sha1":"cc","size":2,"url":"https://x/w.jar"}},"rules":[{"action":"allow","os":{"name":"windows"}}]}
            ],
            "javaVersion":{"component":"java-runtime-gamma","majorVersion":17}
        }"#).unwrap();
        let child: VersionJson = serde_json::from_str(r#"{
            "id":"fabric-loader-0.15.0-1.20.1","inheritsFrom":"1.20.1","mainClass":"net.fabricmc.loader.impl.launch.knot.KnotClient",
            "arguments":{"game":[],"jvm":["-DFabricMcEmu= net.minecraft.client.main.Main "]},
            "libraries":[{"name":"org.ow2.asm:asm:9.6","url":"https://maven.fabricmc.net/"},{"name":"net.fabricmc:fabric-loader:0.15.0","url":"https://maven.fabricmc.net/"}]
        }"#).unwrap();
        let merged = merge(parent, child);
        assert_eq!(merged.main_class, "net.fabricmc.loader.impl.launch.knot.KnotClient");
        // asm de-duplicated, child version wins
        let asm: Vec<_> = merged.libraries.iter().filter(|l| l.name.starts_with("org.ow2.asm:asm:")).collect();
        assert_eq!(asm.len(), 1);
        assert_eq!(asm[0].name, "org.ow2.asm:asm:9.6");
        assert_eq!(merged.arguments.as_ref().unwrap().jvm.len(), 3);
        let p = Platform { os: "linux", arch: "x86_64", os_version: String::new() };
        let libs = resolve_libraries(&merged, Path::new("/L"), &p, &Features::new()).unwrap();
        assert!(libs.iter().any(|l| l.native && l.path.ends_with("lwjgl-3.3.1-natives-linux.jar")));
        assert!(!libs.iter().any(|l| l.path.ends_with("w.jar")));
        let asm = libs.iter().find(|l| l.name.contains("asm")).unwrap();
        assert_eq!(asm.url.as_deref(), Some("https://maven.fabricmc.net/org/ow2/asm/asm/9.6/asm-9.6.jar"));
        assert_eq!(required_java(&merged).0, 17);
    }

    #[test]
    fn legacy_natives_classifier() {
        let v: VersionJson = serde_json::from_str(r#"{"id":"1.8.9","libraries":[
          {"name":"org.lwjgl.lwjgl:lwjgl-platform:2.9.4","natives":{"linux":"natives-linux","windows":"natives-windows-${arch}"},
           "extract":{"exclude":["META-INF/"]},
           "downloads":{"classifiers":{"natives-linux":{"path":"l/n-linux.jar","sha1":"x","size":3,"url":"https://x/l.jar"}}}}
        ]}"#).unwrap();
        let p = Platform { os: "linux", arch: "x86_64", os_version: String::new() };
        let libs = resolve_libraries(&v, Path::new("/L"), &p, &Features::new()).unwrap();
        assert_eq!(libs.len(), 1);
        assert!(libs[0].native && !libs[0].classpath);
        assert_eq!(libs[0].exclude, vec!["META-INF/".to_string()]);
    }
}
