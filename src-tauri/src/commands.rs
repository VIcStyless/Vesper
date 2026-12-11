//! IPC commands. Every command validates its inputs in the core; secrets are write-only
//! from the UI's perspective and never returned.
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;
use vesper_core::error::Error;
use vesper_core::*;

type S<'a> = State<'a, Arc<Core>>;
type R<T> = Result<T, Error>;

// ---------------------------------------------------------------- app & settings

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    data_dir: String,
    os: String,
    arch: String,
    schema_version: i64,
    secret_backend: String,
    curseforge_enabled: bool,
    modrinth_token_set: bool,
    msa_configured: bool,
    platform_os: String,
    /// How this copy was installed (appimage, deb, rpm, nsis, msi, app), if it can update itself.
    installer: Option<&'static str>,
    /// Why it can't update itself, if it can't.
    self_update_blocked: Option<&'static str>,
    /// "full" or "lite".
    edition: &'static str,
}

#[tauri::command]
fn app_info(app: tauri::AppHandle, core: S) -> R<AppInfo> {
    let (installer, self_update_blocked) = crate::updater::describe(&app);
    Ok(AppInfo {
        version: VERSION.into(),
        data_dir: core.paths.root.to_string_lossy().into(),
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        schema_version: core.db.schema_version()?,
        secret_backend: core.secrets.backend().into(),
        curseforge_enabled: curseforge::has_key(&core),
        modrinth_token_set: core.secrets.get(modpack::MODRINTH_TOKEN_KEY)?.is_some(),
        msa_configured: !core.settings().msa_client_id.is_empty(),
        platform_os: core.platform.os.into(),
        installer,
        self_update_blocked,
        edition: if crate::is_lite(&app) { "lite" } else { "full" },
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupArgs {
    page: Option<String>,
    instance: Option<String>,
    launch: Option<String>,
}

/// `--page=<name>`, `--instance=<id>` and `--launch=<instance-id>` (desktop shortcuts).
#[tauri::command]
fn startup_args() -> StartupArgs {
    let get = |name: &str| {
        std::env::args().find_map(|a| a.strip_prefix(&format!("--{name}=")).map(|v| v.to_string())).filter(|v| fsutil::safe_name(v).is_ok())
    };
    StartupArgs { page: get("page"), instance: get("instance"), launch: get("launch") }
}

#[tauri::command]
fn get_settings(core: S) -> settings::Settings {
    core.settings()
}

#[tauri::command]
fn save_settings(core: S, settings: settings::Settings) -> R<settings::Settings> {
    core.save_settings(settings)?;
    Ok(core.settings())
}

fn ui_key(key: &str) -> R<String> {
    if !key.starts_with("ui.") || key.len() > 64 {
        return Err(Error::invalid("only ui.* keys are accessible"));
    }
    Ok(key.to_string())
}

#[tauri::command]
fn ui_get(core: S, key: String) -> R<Option<String>> {
    core.db.kv_get(&ui_key(&key)?)
}

#[tauri::command]
fn ui_set(core: S, key: String, value: String) -> R<()> {
    if value.len() > 512 * 1024 {
        return Err(Error::invalid("value too large"));
    }
    core.db.kv_set(&ui_key(&key)?, &value)
}

#[tauri::command]
fn set_secret(core: S, kind: String, value: String) -> R<()> {
    let key = match kind.as_str() {
        "curseforge" => curseforge::SECRET_KEY,
        "modrinth" => modpack::MODRINTH_TOKEN_KEY,
        _ => return Err(Error::invalid("unknown secret")),
    };
    if value.trim().is_empty() {
        core.secrets.delete(key)
    } else {
        core.secrets.set(key, value.trim())
    }
}

#[tauri::command]
fn db_backups(core: S) -> Vec<String> {
    core.db_backups()
}

#[tauri::command]
fn db_restore(app: tauri::AppHandle, core: S, file: String) -> R<()> {
    core.schedule_db_restore(&file)?;
    app.restart();
}

#[tauri::command]
fn open_folder(app: tauri::AppHandle, core: S, kind: String, id: Option<String>, sub: Option<String>) -> R<()> {
    use tauri_plugin_opener::OpenerExt;
    let mut p: PathBuf = match kind.as_str() {
        "data" => core.paths.root.clone(),
        "instance" => instance::game_dir(&core, id.as_deref().unwrap_or(""))?,
        "backups" => core.paths.backups(),
        "logs" => core.paths.logs(),
        "java" => core.paths.java(),
        "themes" => core.paths.themes(),
        "extensions" => core.paths.extensions(),
        "trash" => core.paths.trash(),
        _ => return Err(Error::invalid("unknown folder")),
    };
    if let Some(s) = sub.filter(|s| !s.is_empty()) {
        p = p.join(fsutil::sanitize_relative(&s)?);
    }
    std::fs::create_dir_all(&p)?;
    app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| Error::other(e.to_string()))
}

// ---------------------------------------------------------------- versions & loaders

#[tauri::command]
async fn mc_versions(core: S<'_>, force: bool) -> R<minecraft::manifest::VersionManifest> {
    minecraft::manifest::fetch(&core.http, &core.paths, force).await
}

#[tauri::command]
async fn loader_versions(core: S<'_>, loader: loaders::Loader, mc: String) -> R<Vec<loaders::LoaderVersion>> {
    loaders::list_versions(&core, loader, &mc).await
}

#[tauri::command]
fn installed_versions(core: S) -> R<Vec<minecraft::install::InstalledVersionInfo>> {
    minecraft::install::list_installed(&core)
}

#[tauri::command]
fn remove_version(core: S, id: String) -> R<()> {
    let used: Vec<String> = instance::list(&core)?.into_iter().filter_map(|i| i.version_id.or(Some(i.minecraft))).collect();
    minecraft::install::remove_version(&core, &id, &used)
}

// ---------------------------------------------------------------- instances

#[tauri::command]
fn instances(core: S) -> R<Vec<instance::Instance>> {
    instance::list(&core)
}

#[tauri::command]
fn instance_get(core: S, id: String) -> R<instance::Instance> {
    instance::load(&core, &id)
}

#[tauri::command]
fn instance_create(core: S, req: instance::CreateInstance) -> R<instance::Instance> {
    instance::create(&core, req)
}

#[tauri::command]
fn instance_save(core: S, instance: instance::Instance) -> R<instance::Instance> {
    let existing = instance::load(&core, &instance.id)?;
    let mut i = instance;
    // Version changes go through instance_switch_version so the install state stays coherent.
    i.minecraft = existing.minecraft;
    i.loader = existing.loader;
    i.loader_version = existing.loader_version;
    i.version_id = existing.version_id;
    i.created_at = existing.created_at;
    instance::save(&core, &i)?;
    instance::load(&core, &i.id)
}

#[tauri::command]
fn instance_switch_version(core: S, id: String, minecraft: String, loader: loaders::Loader, loader_version: Option<String>) -> R<instance::Instance> {
    instance::switch_version(&core, &id, &minecraft, loader, loader_version)
}

#[tauri::command]
fn instance_delete(core: S, id: String) -> R<()> {
    instance::delete(&core, &id)
}

#[tauri::command]
fn instance_duplicate(core: S, id: String, name: String, include_worlds: bool) -> R<instance::Instance> {
    instance::duplicate(&core, &id, &name, include_worlds)
}

#[tauri::command]
async fn instance_export(core: S<'_>, id: String, dest: String, options: instance::ExportOptions) -> R<u64> {
    let core = core.inner().clone();
    tokio::task::spawn_blocking(move || instance::export(&core, &id, std::path::Path::new(&dest), &options)).await?
}

#[tauri::command]
async fn instance_import(core: S<'_>, path: String, name: Option<String>) -> R<instance::Instance> {
    instance::import_archive(&core, std::path::Path::new(&path), name).await
}

#[tauri::command]
fn instance_compare(core: S, a: String, b: String) -> R<instance::InstanceDiff> {
    instance::compare(&core, &a, &b)
}

#[tauri::command]
fn play_stats(core: S, days: i64) -> R<instance::PlayStats> {
    instance::stats(&core, days)
}

#[tauri::command]
async fn instance_install(core: S<'_>, id: String, verify: bool) -> R<String> {
    let mut i = instance::load(&core, &id)?;
    let installed = instance::ensure_installed(&core, &mut i, verify).await?;
    Ok(installed.version.id)
}

#[tauri::command]
async fn launch(core: S<'_>, id: String, options: Option<game::LaunchOptions>) -> R<game::LaunchResult> {
    game::launch(core.inner().clone(), &id, options.unwrap_or_default()).await
}

#[tauri::command]
fn stop_game(core: S, id: String) -> bool {
    core.games.stop(&id)
}

#[tauri::command]
fn running_games(core: S) -> Vec<game::RunningInfo> {
    core.games.list()
}

#[tauri::command]
fn game_logs(core: S, id: String) -> Vec<String> {
    core.games.logs(&id)
}

// ---------------------------------------------------------------- content

#[tauri::command]
async fn content_search(core: S<'_>, query: content::SearchQuery) -> R<content::SearchResult> {
    content::search(&core, &query).await
}

#[tauri::command]
async fn content_project(core: S<'_>, source: String, id: String) -> R<content::ProjectDetail> {
    content::project(&core, &source, &id).await
}

#[tauri::command]
async fn content_versions(core: S<'_>, source: String, id: String, game_version: Option<String>, loader: Option<String>) -> R<Vec<content::ContentVersion>> {
    content::versions(&core, &source, &id, game_version.as_deref(), loader.as_deref()).await
}

#[tauri::command]
async fn content_categories(core: S<'_>) -> R<serde_json::Value> {
    modrinth::categories(&core).await
}

#[tauri::command]
fn content_list(core: S, id: String, kind: String) -> R<Vec<content::ContentEntry>> {
    content::list(&core, &id, &kind)
}

#[tauri::command]
fn content_set_enabled(core: S, id: String, rel: String, enabled: bool) -> R<String> {
    content::set_enabled(&core, &id, &rel, enabled)
}

#[tauri::command]
fn content_remove(core: S, id: String, rels: Vec<String>) -> R<()> {
    content::remove(&core, &id, &rels)
}

#[tauri::command]
fn content_add_local(core: S, id: String, kind: String, files: Vec<String>) -> R<Vec<String>> {
    content::add_local(&core, &id, &kind, &files.into_iter().map(PathBuf::from).collect::<Vec<_>>())
}

#[tauri::command]
async fn content_identify(core: S<'_>, id: String) -> R<usize> {
    content::identify(&core, &id).await
}

#[tauri::command]
async fn content_plan(core: S<'_>, id: String, source: String, project: String, version: Option<String>, kind: String, world: Option<String>) -> R<content::Plan> {
    content::plan_install(&core, &id, &source, &project, version.as_deref(), &kind, world.as_deref()).await
}

#[tauri::command]
async fn content_apply(core: S<'_>, plan: content::Plan) -> R<usize> {
    let n = content::apply_plan(&core, &plan).await?;
    core.sink.emit(events::Event::InstancesChanged { id: Some(plan.instance_id.clone()) });
    Ok(n)
}

#[tauri::command]
async fn content_updates(core: S<'_>, id: String) -> R<Vec<content::UpdateInfo>> {
    content::check_updates(&core, &id).await
}

#[tauri::command]
fn content_plan_updates(id: String, updates: Vec<content::UpdateInfo>) -> R<content::Plan> {
    content::plan_updates(&id, &updates)
}

#[tauri::command]
fn content_rollback(core: S, id: String, project: String) -> R<()> {
    content::rollback(&core, &id, &project)
}

#[tauri::command]
fn content_icon(core: S, id: String, rel: String, icon: String) -> R<Option<String>> {
    let p = instance::game_dir(&core, &id)?.join(fsutil::sanitize_relative(&rel)?);
    Ok(modmeta::icon_data_url(&p, &icon))
}

#[tauri::command]
fn mod_profiles(core: S, id: String) -> R<Vec<content::ModProfile>> {
    content::list_profiles(&core, &id)
}

#[tauri::command]
fn mod_profile_save(core: S, id: String, name: String) -> R<content::ModProfile> {
    content::save_profile(&core, &id, &name)
}

#[tauri::command]
fn mod_profile_apply(core: S, id: String, name: String) -> R<usize> {
    content::apply_profile(&core, &id, &name)
}

#[tauri::command]
fn mod_profile_delete(core: S, id: String, name: String) -> R<()> {
    content::delete_profile(&core, &id, &name)
}

#[tauri::command]
fn collections(core: S) -> R<Vec<content::Collection>> {
    content::list_collections(&core)
}

#[tauri::command]
fn collection_save(core: S, collection: content::Collection) -> R<content::Collection> {
    content::save_collection(&core, collection)
}

#[tauri::command]
fn collection_delete(core: S, id: String) -> R<()> {
    content::delete_collection(&core, &id)
}

#[tauri::command]
async fn collection_plan(core: S<'_>, id: String, collection: String) -> R<content::Plan> {
    content::plan_collection(&core, &id, &collection).await
}

#[tauri::command]
fn analyze_instance(core: S, id: String) -> R<analyzer::Report> {
    analyzer::analyze(&core, &id)
}

// ---------------------------------------------------------------- modpacks & studio

#[tauri::command]
async fn modpack_install(core: S<'_>, source: String, project: String, version: Option<String>) -> R<instance::Instance> {
    modpack::install_from_source(&core, &source, &project, version.as_deref()).await
}

#[tauri::command]
async fn modpack_update(core: S<'_>, id: String, version: String) -> R<modpack::PackUpdateResult> {
    modpack::update_pack(&core, &id, &version).await
}

#[tauri::command]
async fn modpack_export(core: S<'_>, id: String, dest: String, options: modpack::ExportOptions) -> R<(usize, usize)> {
    modpack::export_mrpack(&core, &id, std::path::Path::new(&dest), &options).await
}

#[tauri::command]
fn studio_get(core: S, id: String) -> R<modpack::StudioProject> {
    modpack::studio_get(&core, &id)
}

#[tauri::command]
fn studio_save(core: S, id: String, project: modpack::StudioProject) -> R<modpack::StudioProject> {
    modpack::studio_save(&core, &id, project)
}

#[tauri::command]
async fn studio_release(core: S<'_>, id: String, version: String, changelog: String) -> R<modpack::StudioRelease> {
    modpack::studio_release(&core, &id, &version, &changelog).await
}

#[tauri::command]
async fn studio_compare(core: S<'_>, id: String, a: String, b: Option<String>) -> R<modpack::ReleaseDiff> {
    modpack::studio_compare(&core, &id, &a, b.as_deref()).await
}

#[tauri::command]
async fn studio_publish(core: S<'_>, id: String, version: String) -> R<String> {
    modpack::studio_publish(&core, &id, &version).await
}

// ---------------------------------------------------------------- snapshots

#[tauri::command]
async fn snapshot_create(core: S<'_>, id: String, label: String, include_worlds: bool) -> R<snapshot::SnapshotInfo> {
    snapshot::create(&core, &id, &label, "manual", include_worlds).await
}

#[tauri::command]
fn snapshot_list(core: S, id: String) -> R<Vec<snapshot::SnapshotInfo>> {
    snapshot::list(&core, &id)
}

#[tauri::command]
fn snapshot_delete(core: S, id: String, snapshot: String) -> R<()> {
    snapshot::delete(&core, &id, &snapshot)
}

#[tauri::command]
async fn snapshot_diff(core: S<'_>, id: String, a: String, b: Option<String>) -> R<snapshot::SnapshotDiff> {
    snapshot::diff(&core, &id, &a, b.as_deref()).await
}

#[tauri::command]
async fn snapshot_restore(core: S<'_>, id: String, snapshot: String, paths: Option<Vec<String>>) -> R<usize> {
    let n = snapshot::restore(&core, &id, &snapshot, paths).await?;
    core.sink.emit(events::Event::InstancesChanged { id: Some(id) });
    Ok(n)
}

// ---------------------------------------------------------------- java & performance

#[tauri::command]
async fn java_detect(core: S<'_>) -> R<Vec<java::JavaInstall>> {
    Ok(java::detect(&core).await)
}

#[tauri::command]
async fn java_install(core: S<'_>, component: String, major: u32) -> R<java::JavaInstall> {
    java::install_runtime(&core, &component, major).await
}

#[tauri::command]
fn java_remove(core: S, home: String) -> R<()> {
    java::remove_managed(&core, &home)
}

#[tauri::command]
async fn java_probe(path: String) -> R<Option<java::JavaInstall>> {
    Ok(tokio::task::spawn_blocking(move || java::probe(std::path::Path::new(&path))).await?)
}

#[tauri::command]
fn java_compat(required: u32, major: u32) -> (bool, String) {
    java::compatibility(required, major)
}

#[tauri::command]
async fn java_requirement(core: S<'_>, version: String) -> R<(u32, String)> {
    let v = minecraft::install::ensure_vanilla_json(&core, &version).await?;
    Ok(minecraft::version::required_java(&v))
}

#[tauri::command]
fn perf_profiles() -> Vec<perf::Profile> {
    perf::PROFILES.to_vec()
}

#[tauri::command]
fn perf_assess(core: S, id: String) -> R<perf::Assessment> {
    perf::assess(&core, &id)
}

#[tauri::command]
fn system_info() -> system::SystemInfo {
    system::info()
}

#[tauri::command]
async fn system_metrics(core: S<'_>) -> R<system::Metrics> {
    let pids: Vec<u32> = core.games.list().into_iter().filter_map(|g| g.pid).collect();
    Ok(tokio::task::spawn_blocking(move || system::metrics(&pids)).await?)
}

// ---------------------------------------------------------------- accounts

#[tauri::command]
fn accounts_list(core: S) -> R<Vec<accounts::Account>> {
    accounts::list(&core)
}

#[tauri::command]
async fn account_login_begin(core: S<'_>) -> R<accounts::DeviceCodeInfo> {
    accounts::begin_login(&core).await
}

#[tauri::command]
async fn account_login_complete(core: S<'_>, flow: String) -> R<accounts::Account> {
    accounts::complete_login(&core, &flow).await
}

#[tauri::command]
fn account_login_cancel(flow: String) {
    accounts::cancel_login(&flow)
}

#[tauri::command]
fn account_set_active(core: S, uuid: String) -> R<()> {
    accounts::set_active(&core, &uuid)
}

#[tauri::command]
fn account_remove(core: S, uuid: String) -> R<()> {
    accounts::remove(&core, &uuid)
}

#[tauri::command]
fn account_add_offline(core: S, name: String) -> R<accounts::Account> {
    accounts::add_offline(&core, &name)
}

#[tauri::command]
async fn account_refresh(core: S<'_>, uuid: String) -> R<accounts::Account> {
    accounts::refresh(&core, &uuid).await
}

#[tauri::command]
async fn auth_diagnostics(core: S<'_>) -> R<Vec<accounts::AuthCheck>> {
    Ok(accounts::diagnostics(&core).await)
}

// ---------------------------------------------------------------- downloads

#[tauri::command]
fn downloads(core: S) -> Vec<download::JobSnapshot> {
    core.downloads.list()
}

#[tauri::command]
fn download_cancel(core: S, id: String) -> bool {
    core.downloads.cancel(&id)
}

#[tauri::command]
async fn download_retry(core: S<'_>, id: String) -> R<()> {
    core.downloads.retry(&id).await
}

#[tauri::command]
fn downloads_clear(core: S) {
    core.downloads.clear_finished()
}

// ---------------------------------------------------------------- crashes

#[tauri::command]
fn crashes(core: S, id: Option<String>) -> R<Vec<crash::CrashSummary>> {
    crash::list(&core, id.as_deref())
}

#[tauri::command]
fn crash_get(core: S, id: String) -> R<crash::CrashReport> {
    crash::get(&core, &id)
}

#[tauri::command]
fn crash_delete(core: S, id: String) -> R<()> {
    crash::delete(&core, &id)
}

#[tauri::command]
fn crash_markdown(core: S, id: String) -> R<String> {
    Ok(crash::to_markdown(&crash::get(&core, &id)?))
}

#[tauri::command]
fn crash_compare(core: S, a: String, b: String) -> R<crash::CrashComparison> {
    crash::compare(&core, &a, &b)
}

#[tauri::command]
fn crash_analyze_text(core: S, text: String, id: Option<String>) -> R<Vec<crash::Finding>> {
    if text.len() > 20 * 1024 * 1024 {
        return Err(Error::invalid("log too large"));
    }
    let _ = (&core, id);
    Ok(crash::analyze_text(&text, None, &Default::default()))
}

#[tauri::command]
fn crash_export(core: S, id: String, dest: String) -> R<()> {
    // Bundle: report.md + report.json + relevant files (logs are already token-redacted).
    let r = crash::get(&core, &id)?;
    let gd = instance::game_dir(&core, &r.instance_id)?;
    let f = std::fs::File::create(&dest)?;
    let mut z = zip::ZipWriter::new(f);
    let o = zip::write::SimpleFileOptions::default();
    use std::io::Write;
    z.start_file("report.md", o)?;
    z.write_all(crash::to_markdown(&r).as_bytes())?;
    z.start_file("report.json", o)?;
    z.write_all(&serde_json::to_vec_pretty(&r)?)?;
    for file in &r.files {
        let p = gd.join(fsutil::sanitize_relative(&file.path)?);
        if let Ok(data) = std::fs::read(&p)
            && data.len() < 32 * 1024 * 1024
        {
            z.start_file(format!("files/{}", file.path), o)?;
            z.write_all(&data)?;
        }
    }
    let logs = core.games.logs(&r.instance_id);
    if !logs.is_empty() {
        z.start_file("files/launcher-captured-output.log", o)?;
        z.write_all(logs.join("\n").as_bytes())?;
    }
    z.finish()?;
    Ok(())
}

// ---------------------------------------------------------------- worlds

#[tauri::command]
async fn worlds_list(core: S<'_>, id: String) -> R<Vec<worlds::WorldInfo>> {
    let core = core.inner().clone();
    tokio::task::spawn_blocking(move || worlds::list(&core, &id)).await?
}

#[tauri::command]
fn world_rename(core: S, id: String, folder: String, name: String) -> R<()> {
    worlds::rename(&core, &id, &folder, &name)
}

#[tauri::command]
fn world_duplicate(core: S, id: String, folder: String) -> R<String> {
    worlds::duplicate(&core, &id, &folder)
}

#[tauri::command]
fn world_delete(core: S, id: String, folder: String) -> R<()> {
    worlds::delete(&core, &id, &folder)
}

#[tauri::command]
async fn world_backup(core: S<'_>, id: String, folder: String) -> R<worlds::WorldBackup> {
    worlds::backup(&core, &id, &folder).await
}

#[tauri::command]
fn world_backups(core: S, id: String) -> R<Vec<worlds::WorldBackup>> {
    worlds::list_backups(&core, &id)
}

#[tauri::command]
async fn world_restore(core: S<'_>, id: String, file: String) -> R<String> {
    worlds::restore_backup(&core, &id, &file).await
}

#[tauri::command]
async fn world_export(core: S<'_>, id: String, folder: String, dest: String) -> R<()> {
    worlds::export(&core, &id, &folder, std::path::Path::new(&dest)).await
}

#[tauri::command]
async fn world_import(core: S<'_>, id: String, path: String) -> R<String> {
    worlds::import(&core, &id, std::path::Path::new(&path)).await
}

#[tauri::command]
fn world_transfer(core: S, from: String, folder: String, to: String, move_world: bool) -> R<String> {
    worlds::transfer(&core, &from, &folder, &to, move_world)
}

// ---------------------------------------------------------------- servers

#[tauri::command]
fn servers_list(core: S) -> R<Vec<servers::Server>> {
    servers::list(&core)
}

#[tauri::command]
fn server_save(core: S, server: servers::ServerInput) -> R<servers::Server> {
    servers::upsert(&core, server)
}

#[tauri::command]
fn server_delete(core: S, id: String) -> R<()> {
    servers::delete(&core, &id)
}

#[tauri::command]
async fn server_check(core: S<'_>, id: String) -> R<servers::Server> {
    servers::check(&core, &id).await
}

#[tauri::command]
fn server_history(core: S, id: String) -> R<Vec<servers::HistoryPoint>> {
    servers::history(&core, &id)
}

#[tauri::command]
async fn server_ping(address: String) -> servers::ServerStatus {
    servers::ping(&address).await
}

#[tauri::command]
fn server_dat(core: S, id: String) -> R<Vec<servers::DatServer>> {
    servers::read_dat(&core, &id)
}

#[tauri::command]
fn server_dat_save(core: S, id: String, servers: Vec<servers::DatServer>) -> R<()> {
    servers::write_dat(&core, &id, &servers)
}

#[tauri::command]
fn server_add_to_instance(core: S, id: String, server: String) -> R<()> {
    servers::add_to_instance(&core, &id, &server)
}

#[tauri::command]
fn server_import_from_instance(core: S, id: String, collection: String) -> R<usize> {
    servers::import_from_instance(&core, &id, &collection)
}

#[tauri::command]
async fn server_join(core: S<'_>, server: String, instance: String) -> R<game::LaunchResult> {
    let s = servers::get(&core, &server)?;
    let r = game::launch(core.inner().clone(), &instance, game::LaunchOptions { server: Some(s.address), ..Default::default() }).await?;
    servers::mark_joined(&core, &server)?;
    Ok(r)
}

// ---------------------------------------------------------------- notifications & news

#[tauri::command]
fn notifications(core: S) -> R<Vec<events::Notification>> {
    notify::list(&core, 200)
}

#[tauri::command]
fn notifications_read(core: S, id: Option<String>) -> R<()> {
    notify::mark_read(&core, id.as_deref())
}

#[tauri::command]
fn notifications_clear(core: S) -> R<()> {
    notify::clear(&core)
}

#[tauri::command]
async fn news(core: S<'_>) -> R<Vec<news::NewsItem>> {
    news::fetch(&core).await
}

#[tauri::command]
async fn patch_notes(core: S<'_>, path: String) -> R<String> {
    news::patch_notes(&core, &path).await
}

// ---------------------------------------------------------------- automation

#[tauri::command]
fn automations(core: S) -> R<Vec<automation::Automation>> {
    automation::list(&core)
}

#[tauri::command]
fn automation_save(core: S, automation: automation::Automation) -> R<automation::Automation> {
    automation::save(&core, automation)
}

#[tauri::command]
fn automation_delete(core: S, id: String) -> R<()> {
    automation::delete(&core, &id)
}

#[tauri::command]
fn automation_history(core: S) -> R<Vec<automation::Run>> {
    automation::history(&core, 200)
}

#[tauri::command]
fn automation_templates() -> Vec<automation::Automation> {
    automation::templates()
}

#[tauri::command]
async fn automation_run(core: S<'_>, id: String, instance: Option<String>) -> R<(bool, String)> {
    let a = automation::list(&core)?.into_iter().find(|a| a.id == id).ok_or_else(|| Error::NotFound("automation".into()))?;
    Ok(automation::run_one(&core, &a, "manual", instance.as_deref()).await)
}

// ---------------------------------------------------------------- tools

#[tauri::command]
fn cleanup_scan(core: S) -> R<automation::CleanupScan> {
    automation::cleanup_scan(&core)
}

#[tauri::command]
fn cleanup_run(core: S, ids: Vec<String>) -> R<u64> {
    automation::cleanup_run(&core, &ids)
}

#[tauri::command]
fn organize_screenshots(core: S, id: String) -> R<usize> {
    automation::organize_screenshots(&core, &id)
}

#[tauri::command]
fn screenshots(core: S, id: String) -> R<Vec<tools::Screenshot>> {
    tools::screenshots(&core, &id)
}

#[tauri::command]
fn screenshot_delete(core: S, id: String, rel: String) -> R<()> {
    tools::delete_screenshot(&core, &id, &rel)
}

#[tauri::command]
fn files_list(core: S, id: String, rel: String) -> R<Vec<tools::FileEntry>> {
    tools::list_files(&core, &id, &rel)
}

#[tauri::command]
fn file_read(core: S, id: String, rel: String) -> R<String> {
    tools::read_text(&core, &id, &rel)
}

#[tauri::command]
fn file_write(core: S, id: String, rel: String, content: String) -> R<()> {
    tools::write_text(&core, &id, &rel, &content)
}

#[tauri::command]
async fn uuid_lookup(core: S<'_>, query: String) -> R<tools::PlayerProfile> {
    tools::uuid_lookup(&core, &query).await
}

#[tauri::command]
async fn pack_validate(core: S<'_>, path: String, instance: Option<String>) -> R<tools::PackReport> {
    let core = core.inner().clone();
    tokio::task::spawn_blocking(move || tools::validate_pack(&core, std::path::Path::new(&path), instance.as_deref())).await?
}

#[tauri::command]
fn pack_textures(path: String, filter: String) -> R<Vec<String>> {
    tools::pack_textures(std::path::Path::new(&path), &filter)
}

#[tauri::command]
fn pack_image(path: String, entry: String) -> R<String> {
    tools::pack_image(std::path::Path::new(&path), &entry)
}

#[tauri::command]
fn instance_content_path(core: S, id: String, rel: String) -> R<String> {
    Ok(instance::game_dir(&core, &id)?.join(fsutil::sanitize_relative(&rel)?).to_string_lossy().to_string())
}

#[tauri::command]
async fn version_compare(core: S<'_>, a: String, b: String) -> R<tools::VersionComparison> {
    tools::compare_versions(&core, &a, &b).await
}

#[tauri::command]
async fn size_report(core: S<'_>, id: String) -> R<tools::SizeReport> {
    let core = core.inner().clone();
    tokio::task::spawn_blocking(move || tools::size_report(&core, &id)).await?
}

#[tauri::command]
fn read_json_file(path: String) -> R<String> {
    let m = std::fs::metadata(&path)?;
    if m.len() > 16 * 1024 * 1024 {
        return Err(Error::invalid("file larger than 16 MB"));
    }
    String::from_utf8(std::fs::read(&path)?).map_err(|_| Error::invalid("not UTF-8 text"))
}

#[tauri::command]
fn write_text_export(path: String, content: String) -> R<()> {
    // Used for exports the user explicitly chose a destination for via the save dialog.
    if content.len() > 32 * 1024 * 1024 {
        return Err(Error::invalid("content too large"));
    }
    fsutil::atomic_write(std::path::Path::new(&path), content.as_bytes())
}

// ---------------------------------------------------------------- themes & community

#[tauri::command]
fn user_themes(core: S) -> R<Vec<String>> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(core.paths.themes())?.flatten() {
        let p = e.path();
        if p.extension().is_some_and(|x| x == "json")
            && let Ok(m) = std::fs::metadata(&p)
            && m.len() < 256 * 1024
            && let Ok(s) = std::fs::read_to_string(&p)
        {
            out.push(s);
        }
    }
    Ok(out)
}

#[tauri::command]
fn user_theme_save(core: S, id: String, json: String) -> R<()> {
    if json.len() > 256 * 1024 {
        return Err(Error::invalid("theme too large"));
    }
    serde_json::from_str::<serde_json::Value>(&json)?;
    let id = fsutil::safe_name(&id)?;
    fsutil::atomic_write(&core.paths.themes().join(format!("{id}.json")), json.as_bytes())
}

#[tauri::command]
fn user_theme_delete(core: S, id: String) -> R<()> {
    let p = core.paths.themes().join(format!("{}.json", fsutil::safe_name(&id)?));
    if p.exists() {
        std::fs::remove_file(p)?;
    }
    Ok(())
}

#[tauri::command]
fn theme_import_background(core: S, path: String) -> R<String> {
    let src = std::path::Path::new(&path);
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"].contains(&ext.as_str()) {
        return Err(Error::invalid("choose a PNG, JPEG, WebP, GIF, MP4 or WebM file"));
    }
    if std::fs::metadata(src)?.len() > 64 * 1024 * 1024 {
        return Err(Error::invalid("backgrounds are limited to 64 MB"));
    }
    let hash = fsutil::sha1_file(src)?;
    let dest = core.paths.themes().join("backgrounds").join(format!("{}.{ext}", &hash[..16]));
    std::fs::create_dir_all(dest.parent().unwrap_or(&core.paths.themes()))?;
    std::fs::copy(src, &dest)?;
    Ok(dest.to_string_lossy().to_string())
}

async fn fetch_limited(core: &Core, url: &str, cap: usize) -> R<String> {
    if !url.starts_with("https://") {
        return Err(Error::invalid("only https URLs are allowed"));
    }
    let resp = net::check(core.http.get(url).send().await?).await?;
    if resp.content_length().unwrap_or(0) as usize > cap {
        return Err(Error::invalid("response too large"));
    }
    let bytes = resp.bytes().await?;
    if bytes.len() > cap {
        return Err(Error::invalid("response too large"));
    }
    String::from_utf8(bytes.to_vec()).map_err(|_| Error::invalid("response is not text"))
}

#[tauri::command]
async fn community_index(core: S<'_>) -> R<Option<String>> {
    let url = core.settings().community_index_url;
    if url.is_empty() {
        return Ok(None);
    }
    Ok(Some(fetch_limited(&core, &url, 2 * 1024 * 1024).await?))
}

#[tauri::command]
async fn community_fetch(core: S<'_>, url: String) -> R<String> {
    fetch_limited(&core, &url, 512 * 1024).await
}

// ---------------------------------------------------------------- launcher updates, importers, shortcuts

#[tauri::command]
async fn launcher_update_check(core: S<'_>) -> R<updates::LauncherUpdate> {
    updates::check(&core).await
}

#[tauri::command]
fn launcher_update_cached(core: S) -> Option<updates::LauncherUpdate> {
    updates::cached(&core)
}

#[tauri::command]
async fn importers_detect(core: S<'_>) -> R<Vec<importers::ExternalInstance>> {
    Ok(importers::detect(&core).await)
}

#[tauri::command]
async fn importers_detect_folder(core: S<'_>, path: String) -> R<Vec<importers::ExternalInstance>> {
    importers::detect_folder(&core, std::path::Path::new(&path)).await
}

#[tauri::command]
async fn importers_import(core: S<'_>, instance: importers::ExternalInstance, include_worlds: bool) -> R<instance::Instance> {
    importers::import(&core, &instance, include_worlds).await
}

#[tauri::command]
fn shortcut_create(core: S, id: String) -> R<Vec<String>> {
    shortcuts::create(&core, &id, include_bytes!("../icons/128x128.png"))
}

#[tauri::command]
fn instance_set_icon_image(core: S, id: String, path: String) -> R<instance::Instance> {
    instance::set_icon_image(&core, &id, std::path::Path::new(&path))
}

// ---------------------------------------------------------------- extensions

#[tauri::command]
fn extensions_list(core: S) -> R<Vec<extensions::Installed>> {
    extensions::list(&core)
}

#[tauri::command]
fn extension_permissions() -> Vec<(String, String)> {
    extensions::PERMISSIONS.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

#[tauri::command]
fn extension_install(core: S, path: String) -> R<extensions::Manifest> {
    extensions::install(&core, std::path::Path::new(&path))
}

#[tauri::command]
fn extension_remove(core: S, id: String) -> R<()> {
    extensions::remove(&core, &id)
}

#[tauri::command]
fn extension_set_enabled(core: S, id: String, enabled: bool) -> R<()> {
    extensions::set_enabled(&core, &id, enabled)
}

#[tauri::command]
fn extension_storage_get(core: S, id: String, key: String) -> R<Option<String>> {
    extensions::storage_get(&core, &id, &key)
}

#[tauri::command]
fn extension_storage_set(core: S, id: String, key: String, value: String) -> R<()> {
    extensions::storage_set(&core, &id, &key, &value)
}

pub fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        app_info, startup_args, get_settings, save_settings, ui_get, ui_set, set_secret, db_backups, db_restore, open_folder,
        mc_versions, loader_versions, installed_versions, remove_version,
        instances, instance_get, instance_create, instance_save, instance_switch_version, instance_delete, instance_duplicate,
        instance_export, instance_import, instance_compare, play_stats, instance_install, launch, stop_game, running_games, game_logs,
        content_search, content_project, content_versions, content_categories, content_list, content_set_enabled, content_remove, content_add_local,
        content_identify, content_plan, content_apply, content_updates, content_plan_updates, content_rollback, content_icon,
        mod_profiles, mod_profile_save, mod_profile_apply, mod_profile_delete, collections, collection_save, collection_delete, collection_plan,
        analyze_instance, modpack_install, modpack_update, modpack_export, studio_get, studio_save, studio_release, studio_compare, studio_publish,
        snapshot_create, snapshot_list, snapshot_delete, snapshot_diff, snapshot_restore,
        java_detect, java_install, java_remove, java_probe, java_compat, java_requirement, perf_profiles, perf_assess, system_info, system_metrics,
        accounts_list, account_login_begin, account_login_complete, account_login_cancel, account_set_active, account_remove, account_refresh, account_add_offline, auth_diagnostics,
        downloads, download_cancel, download_retry, downloads_clear,
        crashes, crash_get, crash_delete, crash_markdown, crash_compare, crash_analyze_text, crash_export,
        worlds_list, world_rename, world_duplicate, world_delete, world_backup, world_backups, world_restore, world_export, world_import, world_transfer,
        servers_list, server_save, server_delete, server_check, server_history, server_ping, server_dat, server_dat_save, server_add_to_instance,
        server_import_from_instance, server_join,
        notifications, notifications_read, notifications_clear, news, patch_notes,
        automations, automation_save, automation_delete, automation_history, automation_templates, automation_run,
        cleanup_scan, cleanup_run, organize_screenshots, screenshots, screenshot_delete, files_list, file_read, file_write, uuid_lookup,
        pack_validate, pack_textures, pack_image, instance_content_path, version_compare, size_report, read_json_file, write_text_export,
        user_themes, user_theme_save, user_theme_delete, theme_import_background, community_index, community_fetch,
        launcher_update_check, launcher_update_cached, crate::updater::app_update_prepare, crate::updater::app_update_install, importers_detect, importers_detect_folder, importers_import, shortcut_create, instance_set_icon_image,
        extensions_list, extension_permissions, extension_install, extension_remove, extension_set_enabled, extension_storage_get, extension_storage_set
    ]
}
