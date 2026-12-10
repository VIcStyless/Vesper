//! Desktop shortcuts that launch an instance directly (`vesper --launch=<id>`).
use crate::Core;
use crate::error::{Error, Result};
use crate::fsutil;
use std::path::{Path, PathBuf};

/// The executable to put in shortcuts (the AppImage file when running from one).
fn launcher_exe() -> Result<PathBuf> {
    if let Some(appimage) = std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_file()) {
        return Ok(appimage);
    }
    Ok(std::env::current_exe()?)
}

fn desktop_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\n', " ").replace('\r', " ")
}

fn exec_quote(p: &Path) -> String {
    // Desktop Entry spec: quote args containing reserved characters.
    let s = p.to_string_lossy();
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('`', "\\`").replace('$', "\\$"))
}

/// Create shortcuts for an instance. Returns the files written.
pub fn create(core: &Core, instance_id: &str, icon_png: &[u8]) -> Result<Vec<String>> {
    let inst = crate::instance::load(core, instance_id)?;
    fsutil::safe_name(instance_id)?;
    let exe = launcher_exe()?;
    let mut written = vec![];
    #[cfg(target_os = "linux")]
    {
        let icon = core.paths.root.join("icons").join("vesper.png");
        fsutil::atomic_write(&icon, icon_png)?;
        let entry = format!(
            "[Desktop Entry]\nType=Application\nName={name}\nComment=Play {name} with Vesper\nExec={exe} --launch={id}\nIcon={icon}\nTerminal=false\nCategories=Game;\nStartupWMClass=vesper\n",
            name = desktop_escape(&inst.name),
            exe = exec_quote(&exe),
            id = instance_id,
            icon = icon.display(),
        );
        let apps = dirs::data_dir().unwrap_or_default().join("applications");
        let menu = apps.join(format!("vesper-{instance_id}.desktop"));
        fsutil::atomic_write(&menu, entry.as_bytes())?;
        fsutil::make_executable(&menu)?;
        written.push(menu.to_string_lossy().to_string());
        if let Some(desktop) = dirs::desktop_dir().filter(|d| d.is_dir()) {
            let file = desktop.join(format!("vesper-{instance_id}.desktop"));
            fsutil::atomic_write(&file, entry.as_bytes())?;
            fsutil::make_executable(&file)?;
            // GNOME only runs desktop launchers marked as trusted; best effort.
            let _ = std::process::Command::new("gio").args(["set", &file.to_string_lossy(), "metadata::trusted", "true"]).output();
            written.push(file.to_string_lossy().to_string());
        }
    }
    #[cfg(windows)]
    {
        let _ = icon_png;
        let desktop = dirs::desktop_dir().ok_or_else(|| Error::NotFound("desktop folder".into()))?;
        let name: String = inst.name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
        let lnk = desktop.join(format!("{name}.lnk"));
        let ps = format!(
            "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{lnk}');$s.TargetPath='{exe}';$s.Arguments='--launch={id}';$s.IconLocation='{exe},0';$s.Description='Play {name} with Vesper';$s.Save()",
            lnk = lnk.display().to_string().replace('\'', "''"),
            exe = exe.display().to_string().replace('\'', "''"),
            id = instance_id,
            name = name.replace('\'', "''"),
        );
        let out = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &ps]).output()?;
        if !out.status.success() {
            return Err(Error::other(format!("could not create the shortcut: {}", String::from_utf8_lossy(&out.stderr))));
        }
        written.push(lnk.to_string_lossy().to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let _ = icon_png;
        let desktop = dirs::desktop_dir().ok_or_else(|| Error::NotFound("desktop folder".into()))?;
        // Find the .app bundle containing the executable.
        let app = exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(|p| p.to_path_buf()).unwrap_or(exe.clone());
        let name: String = inst.name.chars().map(|c| if c == '/' || c == ':' { '_' } else { c }).collect();
        let file = desktop.join(format!("{name}.command"));
        let script = format!("#!/bin/sh\nopen -a '{}' --args --launch={}\n", app.display().to_string().replace('\'', "'\\''"), instance_id);
        fsutil::atomic_write(&file, script.as_bytes())?;
        fsutil::make_executable(&file)?;
        written.push(file.to_string_lossy().to_string());
    }
    if written.is_empty() {
        return Err(Error::other("shortcuts are not supported on this platform"));
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoting() {
        assert_eq!(exec_quote(Path::new("/opt/My $App/vesper")), "\"/opt/My \\$App/vesper\"");
        assert_eq!(desktop_escape("a\nb"), "a b");
    }
}
