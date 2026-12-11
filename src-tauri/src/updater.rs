//! One-click self-update.
//!
//! Every GitHub release carries `latest.json`, a manifest naming one signed package per
//! platform and installer type. The official Tauri updater downloads the package meant for
//! this installation, checks its minisign signature against the public key compiled into
//! Vesper (including the version the signature was made for, so an old package can't be
//! passed off as a new one) and installs it the platform's own way. Nothing is downloaded or
//! installed unless the user asks for it.
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
#[cfg(target_os = "linux")]
use tauri::Manager;
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};
use vesper_core::Core;
use vesper_core::error::Error;

/// Progress of an installation, sent to the UI.
pub const EVENT: &str = "vesper://app-update";

/// Set once an AppImage update is installed: Vesper relaunches it itself on exit.
#[cfg(target_os = "linux")]
static RELAUNCH_APPIMAGE: AtomicBool = AtomicBool::new(false);

/// The update found by the last check, so "Update now" installs exactly what was offered.
#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<Update>>,
    busy: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Readiness {
    /// The version that would be installed, when this copy can install it.
    version: Option<String>,
    /// How this copy was installed: appimage, deb, rpm, nsis, msi or app.
    installer: Option<&'static str>,
    /// Why Vesper can't update itself, when it can't: `unsupportedInstall`, `translocated`
    /// or `noPackage` (the release has no signed package for this system).
    blocked: Option<&'static str>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
enum Progress {
    Downloading { downloaded: u64, total: Option<u64> },
    Installing,
    Restarting,
    Failed { message: String },
}

/// How this copy of Vesper was installed, if it is one the updater can replace.
pub fn install_kind(app: &AppHandle) -> Result<&'static str, &'static str> {
    #[cfg(target_os = "linux")]
    {
        use tauri::utils::config::BundleType;
        match tauri::utils::platform::bundle_type() {
            // Replaced in place; the AppImage runtime tells us where the file is.
            Some(BundleType::AppImage) if app.env().appimage.is_some() => Ok("appimage"),
            // Reinstalled through the system package tool (asks for the password).
            Some(BundleType::Deb) => Ok("deb"),
            Some(BundleType::Rpm) => Ok("rpm"),
            // Development builds, Arch packages, copied binaries: the updater would overwrite
            // whatever executable is running, so leave those to their own update path.
            _ => Err("unsupportedInstall"),
        }
    }
    #[cfg(target_os = "windows")]
    {
        use tauri::utils::config::BundleType;
        let _ = app;
        match tauri::utils::platform::bundle_type() {
            Some(BundleType::Nsis) => Ok("nsis"),
            Some(BundleType::Msi) => Ok("msi"),
            _ => Err("unsupportedInstall"),
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        let exe = std::env::current_exe().map_err(|_| "unsupportedInstall")?;
        let path = exe.to_string_lossy();
        // Gatekeeper runs a downloaded app from a read-only random location until it is moved.
        if path.contains("/AppTranslocation/") {
            return Err("translocated");
        }
        if path.contains(".app/Contents/MacOS/") { Ok("app") } else { Err("unsupportedInstall") }
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = app;
        Err("unsupportedInstall")
    }
}

/// Ask the update manifest whether a package for this installation is available.
#[tauri::command]
pub async fn app_update_prepare(app: AppHandle, state: State<'_, UpdateState>) -> Result<Readiness, Error> {
    let installer = match install_kind(&app) {
        Ok(kind) => kind,
        Err(reason) => return Ok(Readiness { version: None, installer: None, blocked: Some(reason) }),
    };
    let updater = app.updater().map_err(|e| Error::other(format!("the updater is unavailable: {e}")))?;
    let found = match updater.check().await {
        Ok(found) => found,
        // No manifest on the latest release, or no entry for this system in it.
        Err(UpdaterError::ReleaseNotFound | UpdaterError::TargetNotFound(_) | UpdaterError::TargetsNotFound(_)) => None,
        Err(e) => return Err(Error::other(format!("could not check for updates: {e}"))),
    };
    let readiness = Readiness {
        version: found.as_ref().map(|u| u.version.clone()),
        installer: Some(installer),
        blocked: found.is_none().then_some("noPackage"),
    };
    *state.pending.lock() = found;
    Ok(readiness)
}

/// Download, verify and install the prepared update, then restart Vesper.
#[tauri::command]
pub async fn app_update_install(app: AppHandle, core: State<'_, Arc<Core>>, state: State<'_, UpdateState>) -> Result<(), Error> {
    // Restarting would orphan a running game (no log capture, playtime or crash report).
    if !core.games.list().is_empty() {
        return Err(Error::invalid("Close Minecraft first: Vesper restarts to finish the update."));
    }
    if core.downloads.list().iter().any(|j| j.state == "queued" || j.state == "running") {
        return Err(Error::invalid("Wait for the current downloads to finish first."));
    }
    let Some(update) = state.pending.lock().clone() else {
        return Err(Error::invalid("Check for updates first."));
    };
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err(Error::invalid("The update is already being installed."));
    }
    tracing::info!("updating Vesper {} -> {} from {}", update.current_version, update.version, update.download_url);
    let result = install(&app, update).await;
    if let Err(e) = &result {
        tracing::warn!("update failed: {e}");
        state.busy.store(false, Ordering::SeqCst);
        let _ = app.emit(EVENT, Progress::Failed { message: e.to_string() });
    }
    result
}

/// Say plainly when the package failed verification or the password prompt was cancelled.
fn explain(stage: &str, e: UpdaterError) -> Error {
    match e {
        UpdaterError::Minisign(_)
        | UpdaterError::Base64(_)
        | UpdaterError::SignatureUtf8(_)
        | UpdaterError::SignedVersionMismatch { .. }
        | UpdaterError::MissingSignedVersion => {
            Error::other(format!("the downloaded update failed the signature check, so nothing was installed ({e})"))
        }
        UpdaterError::AuthenticationFailed => Error::other("the password prompt was cancelled, so nothing was installed"),
        e => Error::other(format!("{stage}: {e}")),
    }
}

async fn install(app: &AppHandle, update: Update) -> Result<(), Error> {
    let mut downloaded = 0u64;
    let mut last = Instant::now() - Duration::from_secs(1);
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if last.elapsed() >= Duration::from_millis(120) || Some(downloaded) == total {
                    last = Instant::now();
                    let _ = app.emit(EVENT, Progress::Downloading { downloaded, total });
                }
            },
            || {},
        )
        .await
        .map_err(|e| explain("the download failed", e))?;
    let _ = app.emit(EVENT, Progress::Installing);
    // On Windows the installer takes over inside install() and the process ends there.
    #[cfg(windows)]
    crate::flush_logs();
    // Verifies the bytes again, then writes files (or waits for the system password prompt
    // of a package install), so keep it off the async workers.
    tokio::task::spawn_blocking(move || update.install(bytes))
        .await?
        .map_err(|e| explain("the update could not be installed", e))?;
    let _ = app.emit(EVENT, Progress::Restarting);
    tokio::time::sleep(Duration::from_millis(700)).await;
    #[cfg(target_os = "linux")]
    if app.env().appimage.is_some() {
        // relaunch_on_exit starts the new AppImage without the old mount's environment.
        RELAUNCH_APPIMAGE.store(true, Ordering::SeqCst);
        app.exit(0);
        return Ok(());
    }
    // Runs the normal exit path first, which releases the single-instance lock for the new process.
    app.request_restart();
    Ok(())
}

/// Called on `RunEvent::Exit`. Starts the updated AppImage with the environment this process
/// was given, minus what the AppImage runtime added for the old version, and without any of
/// this process's open files: otherwise the new copy would keep the old version mounted until
/// Vesper closes, and each update would add more stale paths.
#[cfg(target_os = "linux")]
pub fn relaunch_on_exit(app: &AppHandle) {
    if !RELAUNCH_APPIMAGE.load(Ordering::SeqCst) {
        return;
    }
    let Some(appimage) = app.env().appimage else { return };
    // Release the single-instance lock now, or the new process would hand its arguments to this one and quit.
    tauri_plugin_single_instance::destroy(app);
    // The AppImage runtime leaves a handle on its mount open in the app; a child that inherited
    // it would pin the old mount. This process is exiting, so nothing here needs them across exec.
    if let Ok(entries) = std::fs::read_dir("/proc/self/fd") {
        let fds: Vec<i32> = entries.flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).filter(|fd| *fd > 2).collect();
        for fd in fds {
            // SAFETY: only sets the close-on-exec flag of a descriptor number; closed numbers fail harmlessly.
            unsafe {
                libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
            }
        }
    }
    let mut cmd = std::process::Command::new(&appimage);
    cmd.args(std::env::args_os().skip(1));
    for (key, value) in vesper_core::updates::appimage_relaunch_env(std::env::vars_os()) {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
    if let Some(owd) = std::env::var_os("OWD").filter(|d| std::path::Path::new(d).is_dir()) {
        cmd.current_dir(owd);
    } else if let Some(home) = std::env::var_os("HOME") {
        cmd.current_dir(home);
    }
    match cmd.spawn() {
        Ok(child) => tracing::info!("relaunched the updated AppImage (pid {})", child.id()),
        Err(e) => tracing::error!("could not relaunch {}: {e}", appimage.to_string_lossy()),
    }
}

#[cfg(not(target_os = "linux"))]
pub fn relaunch_on_exit(_app: &AppHandle) {}

/// Installation details for the About page.
pub fn describe(app: &AppHandle) -> (Option<&'static str>, Option<&'static str>) {
    match install_kind(app) {
        Ok(kind) => (Some(kind), None),
        Err(reason) => (None, Some(reason)),
    }
}

