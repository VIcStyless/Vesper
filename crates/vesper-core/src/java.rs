//! Java runtime management: detection, validation, Mojang runtime and Adoptium downloads,
//! and per-version compatibility selection.
use crate::Core;
use crate::download::DownloadSpec;
use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

const MOJANG_RUNTIMES: &str =
    "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JavaInstall {
    pub path: String,
    pub home: String,
    pub version: String,
    pub major: u32,
    pub vendor: String,
    pub arch: String,
    pub managed: bool,
    pub source: String,
}

fn java_bin_name() -> &'static str {
    if cfg!(windows) { "java.exe" } else { "java" }
}

/// Executable used to launch the game (javaw on Windows avoids a console window).
pub fn launch_binary(java: &Path) -> PathBuf {
    if cfg!(windows)
        && let Some(dir) = java.parent()
    {
        let w = dir.join("javaw.exe");
        if w.exists() {
            return w;
        }
    }
    java.to_path_buf()
}

pub fn parse_major(version: &str) -> Option<u32> {
    let v = version.trim().trim_matches('"');
    let mut parts = v.split(['.', '_', '-', '+']);
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 { parts.next()?.parse().ok() } else { Some(first) }
}

/// Run `java -XshowSettings:properties -version` and parse it.
pub fn probe(java: &Path) -> Option<JavaInstall> {
    if !java.is_file() {
        return None;
    }
    let mut child = std::process::Command::new(java)
        .args(["-XshowSettings:properties", "-version"])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .stdin(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if std::time::Instant::now() > deadline => {
                let _ = child.kill();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => return None,
        }
    }
    let out = child.wait_with_output().ok()?;
    let text = String::from_utf8_lossy(&out.stderr);
    let mut props = HashMap::new();
    for line in text.lines() {
        if let Some((k, v)) = line.trim().split_once(" = ") {
            props.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    let version = props.get("java.version").cloned().or_else(|| {
        text.lines().find(|l| l.contains("version")).and_then(|l| l.split('"').nth(1)).map(|s| s.to_string())
    })?;
    let major = parse_major(&version)?;
    let home = java.parent().and_then(|p| p.parent()).unwrap_or(java).to_path_buf();
    Some(JavaInstall {
        path: java.to_string_lossy().to_string(),
        home: home.to_string_lossy().to_string(),
        version,
        major,
        vendor: props.get("java.vendor").cloned().unwrap_or_default(),
        arch: props.get("os.arch").cloned().unwrap_or_default(),
        managed: false,
        source: "system".into(),
    })
}

fn candidate_homes(core: &Core) -> BTreeSet<PathBuf> {
    let mut homes = BTreeSet::new();
    let add_children = |dir: PathBuf, homes: &mut BTreeSet<PathBuf>| {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                homes.insert(p.clone());
                homes.insert(p.join("Contents/Home")); // macOS bundles
                homes.insert(p.join("jre.bundle/Contents/Home"));
            }
        }
    };
    if let Some(h) = std::env::var_os("JAVA_HOME") {
        homes.insert(PathBuf::from(h));
    }
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let bin = dir.join(java_bin_name());
            if let Ok(real) = std::fs::canonicalize(&bin)
                && let Some(home) = real.parent().and_then(|p| p.parent())
            {
                homes.insert(home.to_path_buf());
            }
        }
    }
    let home = dirs::home_dir().unwrap_or_default();
    #[cfg(target_os = "linux")]
    for d in ["/usr/lib/jvm", "/usr/lib64/jvm", "/usr/java", "/opt/java", "/opt", "/usr/local/lib/jvm"] {
        add_children(PathBuf::from(d), &mut homes);
    }
    #[cfg(target_os = "macos")]
    for d in ["/Library/Java/JavaVirtualMachines", "/System/Library/Java/JavaVirtualMachines", "/opt/homebrew/opt"] {
        add_children(PathBuf::from(d), &mut homes);
    }
    #[cfg(target_os = "macos")]
    add_children(home.join("Library/Java/JavaVirtualMachines"), &mut homes);
    #[cfg(windows)]
    for base in [std::env::var_os("ProgramFiles"), std::env::var_os("ProgramFiles(x86)")].into_iter().flatten() {
        let base = PathBuf::from(base);
        for vendor in ["Java", "Eclipse Adoptium", "Eclipse Foundation", "Microsoft", "Zulu", "BellSoft", "Amazon Corretto", "Semeru"] {
            add_children(base.join(vendor), &mut homes);
        }
    }
    add_children(home.join(".sdkman/candidates/java"), &mut homes);
    add_children(home.join(".jdks"), &mut homes);
    add_children(home.join(".local/opt"), &mut homes);
    add_children(home.join(".local/share/mise/installs/java"), &mut homes);
    add_children(home.join(".asdf/installs/java"), &mut homes);
    // Official launcher runtimes.
    add_children(home.join(".minecraft/runtime"), &mut homes);
    add_children(core.paths.java(), &mut homes);
    homes
}

fn managed_java_path(home: &Path) -> PathBuf {
    let mac = home.join("jre.bundle/Contents/Home/bin").join(java_bin_name());
    if mac.exists() {
        return mac;
    }
    home.join("bin").join(java_bin_name())
}

/// Detect every Java installation on the system plus Vesper-managed runtimes.
pub async fn detect(core: &Core) -> Vec<JavaInstall> {
    let homes = candidate_homes(core);
    let managed_root = core.paths.java();
    let mut handles = Vec::new();
    let mut seen = BTreeSet::new();
    for home in homes {
        let bin = managed_java_path(&home);
        let Ok(real) = std::fs::canonicalize(&bin) else { continue };
        if !seen.insert(real.clone()) {
            continue;
        }
        let managed = home.starts_with(&managed_root);
        handles.push(tokio::task::spawn_blocking(move || {
            probe(&real).map(|mut j| {
                j.path = bin.to_string_lossy().to_string();
                j.home = home.to_string_lossy().to_string();
                j.managed = managed;
                j.source = if managed { "managed".into() } else { "system".into() };
                j
            })
        }));
    }
    let mut out = Vec::new();
    for h in handles {
        if let Ok(Some(j)) = h.await {
            out.push(j);
        }
    }
    out.sort_by(|a, b| b.major.cmp(&a.major).then(a.path.cmp(&b.path)));
    out
}

/// Human explanation of why a given Java is (in)compatible.
pub fn compatibility(required: u32, java: u32) -> (bool, String) {
    if java == required {
        (true, format!("Java {java} is exactly what this Minecraft version expects."))
    } else if java < required {
        (false, format!("This Minecraft version needs Java {required} or newer; Java {java} will fail with UnsupportedClassVersionError."))
    } else if required <= 8 {
        (false, format!("Older Minecraft versions and most legacy mod loaders require Java 8; Java {java} commonly breaks Forge/LaunchWrapper."))
    } else if required <= 16 && java >= 17 {
        (true, format!("Java {java} usually runs this version, but Java {required} is the tested runtime."))
    } else {
        (true, format!("Java {java} is newer than the required Java {required}; it usually works."))
    }
}

/// Pick the best installed Java for a requirement: exact major first, then newer if allowed.
pub fn pick(installs: &[JavaInstall], required: u32) -> Option<JavaInstall> {
    let exact = installs.iter().filter(|j| j.major == required);
    if let Some(j) = exact.clone().find(|j| j.managed).or_else(|| exact.clone().next()) {
        return Some(j.clone());
    }
    if required <= 8 {
        return None;
    }
    installs.iter().filter(|j| j.major > required && j.major <= required + 4).min_by_key(|j| j.major).cloned()
}

// ---------------------------------------------------------------------------
// Mojang runtimes

#[derive(Debug, Deserialize)]
struct RuntimeEntry {
    manifest: RuntimeManifestRef,
    version: RuntimeVersion,
}
#[derive(Debug, Deserialize)]
struct RuntimeManifestRef {
    sha1: String,
    url: String,
}
#[derive(Debug, Deserialize)]
struct RuntimeVersion {
    name: String,
}
#[derive(Debug, Deserialize)]
struct RuntimeFiles {
    files: HashMap<String, RuntimeFile>,
}
#[derive(Debug, Deserialize)]
struct RuntimeFile {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    executable: bool,
    #[serde(default)]
    downloads: Option<HashMap<String, crate::minecraft::version::Artifact>>,
    #[serde(default)]
    target: Option<String>,
}

fn mojang_platform() -> Option<&'static str> {
    Some(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => "linux",
        ("linux", "x86") => "linux-i386",
        ("macos", "x86_64") => "mac-os",
        ("macos", "aarch64") => "mac-os-arm64",
        ("windows", "x86_64") => "windows-x64",
        ("windows", "x86") => "windows-x86",
        ("windows", "aarch64") => "windows-arm64",
        _ => return None,
    })
}

/// Install a Java runtime for a requirement. Uses Mojang's runtime for the component when
/// available for this platform, otherwise Eclipse Temurin (Adoptium) for the major version.
pub async fn install_runtime(core: &Core, component: &str, major: u32) -> Result<JavaInstall> {
    crate::fsutil::safe_name(component)?;
    if let Some(plat) = mojang_platform() {
        let all: HashMap<String, HashMap<String, Vec<RuntimeEntry>>> = crate::net::get_json(&core.http, MOJANG_RUNTIMES).await?;
        if let Some(entry) = all.get(plat).and_then(|p| p.get(component)).and_then(|v| v.first()) {
            return install_mojang(core, component, entry).await;
        }
    }
    install_adoptium(core, major).await
}

async fn install_mojang(core: &Core, component: &str, entry: &RuntimeEntry) -> Result<JavaInstall> {
    let home = core.paths.java().join(component);
    let files: RuntimeFiles = {
        let resp = core.http.get(&entry.manifest.url).send().await?;
        let bytes = crate::net::check(resp).await?.bytes().await?;
        let actual = crate::fsutil::sha1_bytes(&bytes);
        if actual != entry.manifest.sha1 {
            return Err(Error::Integrity { path: entry.manifest.url.clone(), expected: entry.manifest.sha1.clone(), actual });
        }
        serde_json::from_slice(&bytes)?
    };
    let mut specs = Vec::new();
    let mut executables = Vec::new();
    let mut links = Vec::new();
    for (rel, f) in &files.files {
        let path = crate::fsutil::safe_join(&home, rel)?;
        match f.kind.as_str() {
            "directory" => std::fs::create_dir_all(&path)?,
            "file" => {
                let raw = f.downloads.as_ref().and_then(|d| d.get("raw")).ok_or_else(|| Error::invalid(format!("runtime file {rel} has no download")))?;
                specs.push(DownloadSpec::new(&raw.url, &path).sha1(raw.sha1.clone()).size(raw.size));
                if f.executable {
                    executables.push(path);
                }
            }
            "link" => {
                if let Some(t) = &f.target {
                    links.push((path, t.clone()));
                }
            }
            _ => {}
        }
    }
    core.downloads.run(&format!("Java runtime {} ({component})", entry.version.name), "mojang", specs).await?;
    for e in executables {
        crate::fsutil::make_executable(&e)?;
    }
    #[cfg(unix)]
    for (link, target) in links {
        // Only allow link targets that stay within the runtime directory.
        let resolved = link.parent().unwrap_or(&home).join(&target);
        let normalized: PathBuf = resolved.components().fold(PathBuf::new(), |mut acc, c| {
            match c {
                std::path::Component::ParentDir => {
                    acc.pop();
                }
                other => acc.push(other),
            }
            acc
        });
        if !normalized.starts_with(&home) {
            tracing::warn!("skipping runtime link escaping its directory: {}", link.display());
            continue;
        }
        let _ = std::fs::remove_file(&link);
        if let Some(p) = link.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::os::unix::fs::symlink(&target, &link)?;
    }
    #[cfg(not(unix))]
    let _ = links;
    crate::fsutil::write_json(
        &home.join(".vesper-runtime.json"),
        &serde_json::json!({"component": component, "version": entry.version.name, "source": "mojang"}),
    )?;
    let bin = managed_java_path(&home);
    let mut j = tokio::task::spawn_blocking(move || probe(&bin)).await?.ok_or_else(|| Error::other("installed runtime failed validation"))?;
    j.home = home.to_string_lossy().to_string();
    j.path = managed_java_path(&home).to_string_lossy().to_string();
    j.managed = true;
    j.source = "managed".into();
    Ok(j)
}

#[derive(Debug, Deserialize)]
struct AdoptiumAsset {
    binary: AdoptiumBinary,
    version: AdoptiumVersion,
}
#[derive(Debug, Deserialize)]
struct AdoptiumBinary {
    package: AdoptiumPackage,
}
#[derive(Debug, Deserialize)]
struct AdoptiumPackage {
    checksum: String,
    link: String,
    name: String,
    size: u64,
}
#[derive(Debug, Deserialize)]
struct AdoptiumVersion {
    semver: String,
}

async fn install_adoptium(core: &Core, major: u32) -> Result<JavaInstall> {
    let os = match std::env::consts::OS {
        "macos" => "mac",
        "windows" => "windows",
        _ => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "aarch64",
        "x86" => "x86",
        "arm" => "arm",
        _ => "x64",
    };
    let url = format!(
        "https://api.adoptium.net/v3/assets/latest/{major}/hotspot?architecture={arch}&image_type=jre&os={os}&vendor=eclipse"
    );
    let assets: Vec<AdoptiumAsset> = crate::net::get_json(&core.http, &url).await?;
    let asset = assets.into_iter().next().ok_or_else(|| Error::NotFound(format!("Temurin JRE {major} for {os}/{arch}")))?;
    let pkg = asset.binary.package;
    crate::fsutil::safe_name(&pkg.name)?;
    let archive = core.paths.cache().join(&pkg.name);
    core.downloads
        .run(&format!("Java {} (Temurin)", asset.version.semver), "adoptium", vec![DownloadSpec::new(&pkg.link, &archive).size(Some(pkg.size))])
        .await?;
    let actual = {
        let a = archive.clone();
        tokio::task::spawn_blocking(move || -> Result<String> {
            use sha2::{Digest, Sha256};
            use std::io::Read;
            let mut f = std::fs::File::open(&a)?;
            let mut h = Sha256::new();
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let n = f.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Ok(hex::encode(h.finalize()))
        })
        .await??
    };
    if !actual.eq_ignore_ascii_case(&pkg.checksum) {
        let _ = std::fs::remove_file(&archive);
        return Err(Error::Integrity { path: pkg.name, expected: pkg.checksum, actual });
    }
    let home = core.paths.java().join(format!("temurin-{major}"));
    if home.exists() {
        std::fs::remove_dir_all(&home)?;
    }
    let tmp = core.paths.java().join(format!(".extract-{major}"));
    let _ = std::fs::remove_dir_all(&tmp);
    let (a, t) = (archive.clone(), tmp.clone());
    tokio::task::spawn_blocking(move || -> Result<()> {
        if a.extension().is_some_and(|e| e == "zip") {
            crate::fsutil::unzip_safe(&a, &t, "")?;
        } else {
            let f = std::fs::File::open(&a)?;
            let mut ar = tar::Archive::new(flate2::read::GzDecoder::new(f));
            std::fs::create_dir_all(&t)?;
            for entry in ar.entries()? {
                let mut entry = entry?;
                // unpack_in refuses paths escaping the destination.
                entry.unpack_in(&t)?;
            }
        }
        Ok(())
    })
    .await??;
    // Archives contain a single top-level folder.
    let top = std::fs::read_dir(&tmp)?.flatten().find(|e| e.path().is_dir()).map(|e| e.path()).ok_or_else(|| Error::invalid("unexpected JRE archive layout"))?;
    let inner = if top.join("Contents/Home").exists() { top.join("Contents/Home") } else { top };
    std::fs::rename(&inner, &home)?;
    let _ = std::fs::remove_dir_all(&tmp);
    let _ = std::fs::remove_file(&archive);
    crate::fsutil::write_json(&home.join(".vesper-runtime.json"), &serde_json::json!({"major": major, "version": asset.version.semver, "source": "adoptium"}))?;
    let bin = managed_java_path(&home);
    let mut j = tokio::task::spawn_blocking(move || probe(&bin)).await?.ok_or_else(|| Error::other("installed runtime failed validation"))?;
    j.home = home.to_string_lossy().to_string();
    j.managed = true;
    j.source = "managed".into();
    Ok(j)
}

pub fn remove_managed(core: &Core, home: &str) -> Result<()> {
    let p = PathBuf::from(home);
    let root = core.paths.java();
    let canon = p.canonicalize()?;
    if !canon.starts_with(root.canonicalize()?) || canon == root.canonicalize()? {
        return Err(Error::invalid("only Vesper-managed runtimes can be removed"));
    }
    std::fs::remove_dir_all(canon)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn majors() {
        assert_eq!(parse_major("1.8.0_392"), Some(8));
        assert_eq!(parse_major("21.0.2"), Some(21));
        assert_eq!(parse_major("17"), Some(17));
        assert_eq!(parse_major("\"25-ea\""), Some(25));
    }
    #[test]
    fn picking() {
        let mk = |m: u32, managed: bool| JavaInstall {
            path: format!("/j{m}{managed}"),
            home: String::new(),
            version: m.to_string(),
            major: m,
            vendor: String::new(),
            arch: String::new(),
            managed,
            source: String::new(),
        };
        let all = vec![mk(21, false), mk(17, false), mk(17, true), mk(25, false)];
        assert!(pick(&all, 17).unwrap().managed);
        assert_eq!(pick(&all, 8), None);
        assert_eq!(pick(&all, 16).unwrap().major, 17);
        assert!(!compatibility(17, 8).0);
    }
}
