//! Vesper desktop shell: wires the core engine to the webview via typed IPC commands,
//! forwards engine events, runs the scheduler and serves sandboxed extension content.
mod commands;
mod datalock;
mod updater;

use std::sync::Arc;
use tauri::{Emitter, Manager};
use vesper_core::Core;
use vesper_core::events::{Event, EventSink};

/// The log file's background writer; dropping the guard flushes and stops it.
static LOG_GUARD: parking_lot::Mutex<Option<tracing_appender::non_blocking::WorkerGuard>> = parking_lot::Mutex::new(None);

/// Write out buffered log lines. Called on exit, and before an update hands over to an
/// installer that ends the process; logging stops afterwards.
pub(crate) fn flush_logs() {
    drop(LOG_GUARD.lock().take());
}

/// Vesper Lite is built from tauri.lite.conf.json, whose identifier ends in ".lite".
pub(crate) fn is_lite<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    app.config().identifier.ends_with(".lite")
}

struct TauriSink(tauri::AppHandle);
impl EventSink for TauriSink {
    fn emit(&self, event: Event) {
        let _ = self.0.emit("vesper://event", &event);
    }
}

fn mime_for(path: &std::path::Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

// Sandboxed frames have an opaque origin, so 'self' is unreliable; name the scheme explicitly.
const EXT_CSP: &str = "default-src 'none'; script-src vesperext: http://vesperext.localhost 'unsafe-inline'; style-src vesperext: http://vesperext.localhost 'unsafe-inline'; img-src vesperext: http://vesperext.localhost data:; font-src vesperext: http://vesperext.localhost data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

pub fn run() {
    let log_dir = vesper_core::paths::Paths::resolve().logs();
    let _ = std::fs::create_dir_all(&log_dir);
    let file_appender = tracing_appender::rolling::daily(&log_dir, "vesper.log");
    let (writer, guard) = tracing_appender::non_blocking(file_appender);
    *LOG_GUARD.lock() = Some(guard);
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,vesper=info".into()))
        .with_writer(writer)
        .with_ansi(false)
        .init();

    tauri::Builder::default()
        // Must be first: a second launch (e.g. a desktop shortcut) forwards its arguments here.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            let get = |name: &str| args.iter().find_map(|a| a.strip_prefix(&format!("--{name}=")).map(|v| v.to_string()));
            let _ = app.emit(
                "vesper://deeplink",
                serde_json::json!({ "page": get("page"), "instance": get("instance"), "launch": get("launch") }),
            );
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::UpdateState::default())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("vesperext", |ctx, request, responder| {
            // URL form: vesperext://localhost/<extension-id>/<path>
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                let not_found = || tauri::http::Response::builder().status(404).body(Vec::new()).unwrap_or_default();
                let path = request.uri().path().trim_start_matches('/').to_string();
                let path = percent_decode(&path);
                let Some((id, rel)) = path.split_once('/') else { return responder.respond(not_found()) };
                let Some(core) = app.try_state::<Arc<Core>>() else { return responder.respond(not_found()) };
                match vesper_core::extensions::resolve(&core, id, rel).and_then(|p| Ok((std::fs::read(&p)?, p))) {
                    Ok((bytes, p)) => responder.respond(
                        tauri::http::Response::builder()
                            .header("Content-Type", mime_for(&p))
                            .header("Content-Security-Policy", EXT_CSP)
                            .header("X-Content-Type-Options", "nosniff")
                            // Sandboxed frames have an opaque origin; module scripts need CORS.
                            .header("Access-Control-Allow-Origin", "*")
                            .header("Cache-Control", "no-store")
                            .body(bytes)
                            .unwrap_or_default(),
                    ),
                    Err(_) => responder.respond(not_found()),
                }
            });
        })
        .setup(move |app| {
            let lite = is_lite(app.handle());
            let paths = vesper_core::paths::Paths::resolve();
            if !datalock::acquire(&paths.root, std::time::Duration::from_secs(6)) {
                use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                let (this, other) = if lite { ("Vesper Lite", "Vesper") } else { ("Vesper", "Vesper Lite") };
                tracing::warn!("{other} is using the data folder; {this} will not start");
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
                let handle = app.handle().clone();
                app.dialog()
                    .message(format!(
                        "{other} is already open and using the same instances and settings.\n\nClose {other} first, then open {this} again."
                    ))
                    .title(this)
                    .kind(MessageDialogKind::Warning)
                    .show(move |_| handle.exit(0));
                return Ok(());
            }
            let core = Core::new(paths, Arc::new(TauriSink(app.handle().clone())))?;
            // Allow the asset protocol to serve only theme backgrounds and instance screenshots.
            let scope = app.asset_protocol_scope();
            let _ = scope.allow_directory(core.paths.themes(), true);
            let _ = scope.allow_directory(core.paths.instances(), true);
            app.manage(core.clone());

            // Launch requests from automations.
            if let Some(mut rx) = core.take_launch_requests() {
                let core = core.clone();
                tauri::async_runtime::spawn(async move {
                    while let Some(id) = rx.recv().await {
                        let _ = vesper_core::game::launch(core.clone(), &id, Default::default()).await;
                    }
                });
            }
            // Scheduler: launcher-start automations, then a tick every minute.
            {
                let core = core.clone();
                // Vesper Lite has no automations page, so it doesn't run them either.
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    if !lite {
                        vesper_core::automation::fire(&core, vesper_core::automation::Trigger::LauncherStarted, None).await;
                    }
                    let mut iv = tokio::time::interval(std::time::Duration::from_secs(60));
                    loop {
                        iv.tick().await;
                        if !lite {
                            vesper_core::automation::tick(&core).await;
                        }
                        vesper_core::updates::auto_check(&core).await;
                    }
                });
            }
            vesper_core::updates::settle_installed(&core);
            tracing::info!("{} {} started; data at {}", if lite { "Vesper Lite" } else { "Vesper" }, vesper_core::VERSION, core.paths.root.display());
            Ok(())
        })
        .invoke_handler(commands::handler())
        .build(tauri::generate_context!())
        .expect("error while building Vesper")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                datalock::release();
                updater::relaunch_on_exit(app);
                flush_logs();
            }
        });
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}
