//! Safe filesystem helpers: atomic writes, traversal-safe joins, hashing, archives.
use crate::error::{Error, Result};
use sha1::{Digest, Sha1};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

/// Write a file atomically: write to a sibling temp file, fsync, then rename.
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp-{}",
        path.extension().and_then(|e| e.to_str()).unwrap_or(""),
        std::process::id()
    ));
    {
        let mut f = File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn write_json<T: serde::Serialize>(path: &Path, value: &T) -> Result<()> {
    let data = serde_json::to_vec_pretty(value)?;
    atomic_write(path, &data)
}

pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    let data = fs::read(path)?;
    Ok(serde_json::from_slice(&data)?)
}

/// Validate a relative path coming from untrusted data (archives, manifests, IPC):
/// no absolute paths, no `..`, no drive prefixes.
pub fn sanitize_relative(rel: &str) -> Result<PathBuf> {
    let rel = rel.replace('\\', "/");
    let p = Path::new(&rel);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => {
                let s = s.to_string_lossy();
                if s.contains(':') && cfg!(windows) {
                    return Err(Error::invalid(format!("unsafe path: {rel}")));
                }
                out.push(&*s)
            }
            Component::CurDir => {}
            _ => return Err(Error::invalid(format!("unsafe path: {rel}"))),
        }
    }
    if out.as_os_str().is_empty() {
        return Err(Error::invalid("empty path"));
    }
    Ok(out)
}

/// Join an untrusted relative path onto a base directory, refusing traversal.
pub fn safe_join(base: &Path, rel: &str) -> Result<PathBuf> {
    Ok(base.join(sanitize_relative(rel)?))
}

/// Validate a single file/folder name (no separators).
pub fn safe_name(name: &str) -> Result<String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains(['/', '\\', '\0'])
        || trimmed.len() > 200
    {
        return Err(Error::invalid(format!("invalid name: {name:?}")));
    }
    #[cfg(windows)]
    if trimmed.contains([':', '*', '?', '"', '<', '>', '|']) {
        return Err(Error::invalid(format!("invalid name: {name:?}")));
    }
    Ok(trimmed.to_string())
}

pub fn sha1_file(path: &Path) -> Result<String> {
    let mut f = File::open(path)?;
    let mut h = Sha1::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

pub fn sha512_file(path: &Path) -> Result<String> {
    use sha2::Sha512;
    let mut f = File::open(path)?;
    let mut h = Sha512::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

pub fn sha1_bytes(data: &[u8]) -> String {
    hex::encode(Sha1::digest(data))
}

pub fn dir_size(path: &Path) -> u64 {
    walkdir::WalkDir::new(path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

pub fn copy_dir(src: &Path, dst: &Path) -> Result<()> {
    copy_dir_filtered(src, dst, &|_| true)
}

pub fn copy_dir_filtered(src: &Path, dst: &Path, keep: &dyn Fn(&Path) -> bool) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in walkdir::WalkDir::new(src).follow_links(false) {
        let entry = entry?;
        let rel = entry.path().strip_prefix(src).map_err(|e| Error::other(e.to_string()))?;
        if rel.as_os_str().is_empty() || !keep(rel) {
            continue;
        }
        let target = dst.join(rel);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target)?;
        } else if entry.file_type().is_file() {
            if let Some(p) = target.parent() {
                fs::create_dir_all(p)?;
            }
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Zip a directory. `keep` filters relative paths; `prefix` is prepended inside the archive.
pub fn zip_dir(
    src: &Path,
    dest: &Path,
    prefix: &str,
    keep: &dyn Fn(&Path) -> bool,
) -> Result<u64> {
    if let Some(p) = dest.parent() {
        fs::create_dir_all(p)?;
    }
    let tmp = dest.with_extension("zip.part");
    let file = File::create(&tmp)?;
    let mut zw = zip::ZipWriter::new(io::BufWriter::new(file));
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    let mut count = 0u64;
    for entry in walkdir::WalkDir::new(src).follow_links(false).sort_by_file_name() {
        let entry = entry?;
        let rel = entry.path().strip_prefix(src).map_err(|e| Error::other(e.to_string()))?;
        if rel.as_os_str().is_empty() || !keep(rel) {
            continue;
        }
        let name = format!("{prefix}{}", rel.to_string_lossy().replace('\\', "/"));
        if entry.file_type().is_dir() {
            zw.add_directory(format!("{name}/"), opts)?;
        } else if entry.file_type().is_file() {
            zw.start_file(name, opts)?;
            let mut f = File::open(entry.path())?;
            io::copy(&mut f, &mut zw)?;
            count += 1;
        }
    }
    let mut w = zw.finish()?;
    w.flush()?;
    drop(w);
    fs::rename(&tmp, dest)?;
    Ok(count)
}

/// Extract a zip safely (zip-slip protected). `strip` removes a leading folder prefix;
/// entries outside the prefix are skipped. Returns number of files written.
pub fn unzip_safe(archive: &Path, dest: &Path, strip: &str) -> Result<u64> {
    let file = File::open(archive)?;
    let mut zip = zip::ZipArchive::new(io::BufReader::new(file))?;
    fs::create_dir_all(dest)?;
    let mut count = 0;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        let raw = entry.name().replace('\\', "/");
        let Some(rel) = raw.strip_prefix(strip) else { continue };
        if rel.is_empty() || rel == "/" {
            continue;
        }
        let rel_path = sanitize_relative(rel)?;
        let out = dest.join(&rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out)?;
            continue;
        }
        if let Some(p) = out.parent() {
            fs::create_dir_all(p)?;
        }
        let mut f = File::create(&out)?;
        io::copy(&mut entry, &mut f)?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&out, fs::Permissions::from_mode(mode & 0o755 | 0o600));
        }
        count += 1;
    }
    Ok(count)
}

/// Read one entry from a zip into memory (bounded to 16 MiB).
pub fn zip_read_entry(archive: &Path, name: &str) -> Result<Option<Vec<u8>>> {
    let file = File::open(archive)?;
    let mut zip = zip::ZipArchive::new(io::BufReader::new(file))?;
    let res = match zip.by_name(name) {
        Ok(mut e) => {
            if e.size() > 16 * 1024 * 1024 {
                return Err(Error::invalid(format!("{name} is too large")));
            }
            let mut buf = Vec::with_capacity(e.size() as usize);
            e.read_to_end(&mut buf)?;
            Some(buf)
        }
        Err(zip::result::ZipError::FileNotFound) => None,
        Err(e) => return Err(e.into()),
    };
    Ok(res)
}

#[cfg(unix)]
pub fn make_executable(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut perm = fs::metadata(path)?.permissions();
    perm.set_mode(perm.mode() | 0o755);
    fs::set_permissions(path, perm)?;
    Ok(())
}
#[cfg(not(unix))]
pub fn make_executable(_path: &Path) -> Result<()> {
    Ok(())
}

/// Free space on the filesystem holding `path` (best effort).
pub fn free_space(path: &Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let canon = path.canonicalize().ok().or_else(|| Some(path.to_path_buf()))?;
    disks
        .list()
        .iter()
        .filter(|d| canon.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| d.available_space())
}

/// Read one entry from a zip into memory (bounded to 512 MiB, for embedded jars).
pub fn zip_read_entry_large(archive: &Path, name: &str) -> Result<Option<Vec<u8>>> {
    let file = File::open(archive)?;
    let mut zip = zip::ZipArchive::new(io::BufReader::new(file))?;
    let name = name.trim_start_matches('/');
    let res = match zip.by_name(name) {
        Ok(mut e) => {
            if e.size() > 512 * 1024 * 1024 {
                return Err(Error::invalid(format!("{name} is too large")));
            }
            let mut buf = Vec::with_capacity(e.size() as usize);
            e.read_to_end(&mut buf)?;
            Some(buf)
        }
        Err(zip::result::ZipError::FileNotFound) => None,
        Err(e) => return Err(e.into()),
    };
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_traversal() {
        assert!(sanitize_relative("../etc/passwd").is_err());
        assert!(sanitize_relative("/etc/passwd").is_err());
        assert!(sanitize_relative("a/../../b").is_err());
        assert!(sanitize_relative("").is_err());
        assert_eq!(sanitize_relative("mods/a.jar").unwrap(), PathBuf::from("mods/a.jar"));
        assert_eq!(sanitize_relative("./config\\x.toml").unwrap(), PathBuf::from("config/x.toml"));
    }
    #[test]
    fn names() {
        assert!(safe_name("My World").is_ok());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("..").is_err());
    }
    #[test]
    fn zip_roundtrip() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("src");
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::write(src.join("a.txt"), "hello").unwrap();
        fs::write(src.join("sub/b.txt"), "world").unwrap();
        let z = t.path().join("out.zip");
        assert_eq!(zip_dir(&src, &z, "root/", &|_| true).unwrap(), 2);
        let dst = t.path().join("dst");
        assert_eq!(unzip_safe(&z, &dst, "root/").unwrap(), 2);
        assert_eq!(fs::read_to_string(dst.join("sub/b.txt")).unwrap(), "world");
    }
}
