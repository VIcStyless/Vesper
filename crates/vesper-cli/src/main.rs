//! `vesper` — scriptable access to the launcher engine (shares data with the desktop app).
use std::sync::Arc;
use vesper_core::events::{Event, EventSink};
use vesper_core::{Core, instance, loaders::Loader};

struct PrintSink;
impl EventSink for PrintSink {
    fn emit(&self, e: Event) {
        match e {
            Event::Job(j) => {
                if j.state != "running" {
                    eprintln!("[{}] {} — {} files, {} MB{}", j.state, j.title, j.files_total, j.bytes_total / 1_048_576, j.error.map(|e| format!(" ({e})")).unwrap_or_default());
                } else if j.bytes_total > 0 {
                    eprint!("\r  {} {:>3}%  {:.1} MB/s   ", j.title, j.bytes_done * 100 / j.bytes_total.max(1), j.speed_bps as f64 / 1_048_576.0);
                }
            }
            Event::GameLog { lines, .. } => {
                for l in lines {
                    println!("{l}");
                }
            }
            Event::GameState { instance_id, state, exit_code, .. } => eprintln!("game {instance_id}: {state} {exit_code:?}"),
            Event::Notification(n) => eprintln!("[{}] {}: {}", n.level, n.title, n.body),
            _ => {}
        }
    }
}

const HELP: &str = "vesper — Vesper launcher CLI

USAGE:
  vesper versions [--snapshots]             List Minecraft versions (Mojang manifest)
  vesper loaders <loader> <mc>              List loader versions (fabric|quilt|forge|neoforge)
  vesper list                               List instances
  vesper create <name> <mc> [loader] [ver]  Create an instance
  vesper install <instance> [--verify]      Install/repair an instance's game files
  vesper launch <instance> [--server addr]  Launch with the active account
  vesper command <instance> [--null]        Print the launch command (token redacted)
  vesper java                               Detect Java installations
  vesper java-install <component> <major>   Install a managed Java runtime
  vesper analyze <instance>                 Run the mod conflict analyzer
  vesper search <query> [kind] [mc] [loader] Search Modrinth
  vesper add <instance> <project> [kind]    Install a Modrinth project (+dependencies)
  vesper updates <instance>                 Check content updates
  vesper snapshot <instance> [label]        Create a snapshot
  vesper ping <address>                     Server List Ping
  vesper diagnose <logfile>                 Analyze a crash log/report file
  vesper import <archive>                   Import .mrpack / CurseForge / Prism / Vesper zip
  vesper export-mrpack <instance> <out>     Export an instance as .mrpack
  vesper detect-launchers [folder]          Find Prism/MultiMC/Minecraft Launcher/CurseForge instances
  vesper import-launcher <folder> [n] [--worlds]  Import the n-th instance found in a folder
  vesper shortcut <instance>                Create a desktop shortcut that launches the instance
  vesper update-check                       Check GitHub for a newer Vesper release

Data directory: $VESPER_HOME or the OS data dir (shared with the desktop app).";

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::from_default_env()).with_writer(std::io::stderr).init();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args[0] == "--help" || args[0] == "-h" {
        println!("{HELP}");
        return;
    }
    let core = match Core::new(vesper_core::paths::Paths::resolve(), Arc::new(PrintSink)) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(1)
        }
    };
    if let Err(e) = run(core, &args).await {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

fn arg(args: &[String], i: usize) -> vesper_core::error::Result<&str> {
    args.get(i).map(|s| s.as_str()).ok_or_else(|| vesper_core::Error::invalid("missing argument (see --help)"))
}

async fn run(core: Arc<Core>, args: &[String]) -> vesper_core::error::Result<()> {
    let flag = |f: &str| args.iter().any(|a| a == f);
    let pj = |v: &dyn erased::Ser| println!("{}", v.json());
    match args[0].as_str() {
        "versions" => {
            let m = vesper_core::minecraft::manifest::fetch(&core.http, &core.paths, false).await?;
            for v in m.versions.iter().filter(|v| flag("--snapshots") || v.kind == "release") {
                println!("{:<24} {:<10} {}", v.id, v.kind, &v.release_time[..10.min(v.release_time.len())]);
            }
        }
        "loaders" => {
            let l = Loader::parse(arg(args, 1)?).ok_or_else(|| vesper_core::Error::invalid("unknown loader"))?;
            for v in vesper_core::loaders::list_versions(&core, l, arg(args, 2)?).await?.iter().take(30) {
                println!("{}{}", v.version, if v.recommended { "  (recommended)" } else { "" });
            }
        }
        "list" => {
            for i in instance::list(&core)? {
                println!("{:<28} {:<24} {} {} {}", i.id, i.name, i.minecraft, i.loader.as_str(), i.loader_version.unwrap_or_default());
            }
        }
        "create" => {
            let loader = args.get(3).and_then(|l| Loader::parse(l)).unwrap_or(Loader::Vanilla);
            let i = instance::create(
                &core,
                instance::CreateInstance { name: arg(args, 1)?.into(), minecraft: arg(args, 2)?.into(), loader, loader_version: args.get(4).cloned(), icon: None, group: None },
            )?;
            println!("{}", i.id);
        }
        "install" => {
            let mut i = instance::load(&core, arg(args, 1)?)?;
            let inst = instance::ensure_installed(&core, &mut i, flag("--verify")).await?;
            println!("installed {} ({} libraries, assets {})", inst.version.id, inst.libraries.len(), inst.asset_index_id);
        }
        "command" => {
            let mut i = instance::load(&core, arg(args, 1)?)?;
            let inst = instance::ensure_installed(&core, &mut i, false).await?;
            let gd = instance::game_dir(&core, &i.id)?;
            vesper_core::game::extract_natives(&inst, &core.paths.natives_root().join(&i.id))?;
            let spec = vesper_core::minecraft::launch::CommandSpec {
                installed: &inst,
                platform: &core.platform,
                libraries_dir: core.paths.libraries(),
                assets_dir: core.paths.assets(),
                game_assets: vesper_core::minecraft::install::prepare_virtual_assets(&core, &inst, &gd)?,
                game_dir: gd,
                natives_dir: core.paths.natives_root().join(&i.id),
                min_memory_mb: 512,
                max_memory_mb: i.java.max_memory_mb.unwrap_or(core.settings().default_memory_mb),
                extra_jvm: vec![],
                extra_game: vec![],
                resolution: None,
                quick_play: None,
                demo: false,
                auth: vesper_core::minecraft::launch::LaunchAuth { name: "Player".into(), uuid: "00000000000000000000000000000000".into(), access_token: "<token>".into(), xuid: String::new(), user_type: "msa".into() },
                launcher_version: vesper_core::VERSION.into(),
            };
            let (jvm, main, game) = vesper_core::minecraft::launch::build_command(&spec)?;
            if flag("--null") {
                // NUL-separated argv (for `xargs -0`), preserving arguments that contain spaces.
                let all: Vec<String> = jvm.into_iter().chain(std::iter::once(main)).chain(game).collect();
                print!("{}", all.join("\0"));
            } else {
                println!("java {} {} {}", jvm.join(" "), main, game.join(" "));
            }
        }
        "launch" => {
            let server = args.iter().position(|a| a == "--server").and_then(|i| args.get(i + 1)).cloned();
            let r = vesper_core::game::launch(core.clone(), arg(args, 1)?, vesper_core::game::LaunchOptions { server, ..Default::default() }).await?;
            eprintln!("started pid {:?} with {}{}", r.pid, r.java, if r.demo { " (demo)" } else { "" });
            while core.games.is_running(arg(args, 1)?) {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
            tokio::time::sleep(std::time::Duration::from_millis(800)).await;
        }
        "java" => {
            for j in vesper_core::java::detect(&core).await {
                println!("Java {:<3} {:<14} {:<10} {}{}", j.major, j.version, j.arch, j.path, if j.managed { " (managed)" } else { "" });
            }
        }
        "java-install" => {
            let j = vesper_core::java::install_runtime(&core, arg(args, 1)?, arg(args, 2)?.parse().unwrap_or(21)).await?;
            println!("installed Java {} at {}", j.version, j.path);
        }
        "analyze" => pj(&vesper_core::analyzer::analyze(&core, arg(args, 1)?)?),
        "search" => {
            let q = vesper_core::content::SearchQuery {
                source: "modrinth".into(),
                query: arg(args, 1)?.into(),
                kind: args.get(2).cloned().unwrap_or("mod".into()),
                game_version: args.get(3).cloned(),
                loader: args.get(4).cloned(),
                categories: vec![],
                sort: "relevance".into(),
                offset: 0,
                limit: 15,
            };
            for h in vesper_core::content::search(&core, &q).await?.hits {
                println!("{:<10} {:<32} {:>10} dl  {}", h.id, h.title, h.downloads, h.description.chars().take(60).collect::<String>());
            }
        }
        "add" => {
            let kind = args.get(3).map(|s| s.as_str()).unwrap_or("mod");
            let plan = vesper_core::content::plan_install(&core, arg(args, 1)?, "modrinth", arg(args, 2)?, None, kind, None).await?;
            for i in &plan.items {
                println!("+ {} {} ({})", i.title, i.version_number, i.reason);
            }
            for w in &plan.warnings {
                println!("! {w}");
            }
            let n = vesper_core::content::apply_plan(&core, &plan).await?;
            println!("installed {n} file(s)");
        }
        "updates" => {
            for u in vesper_core::content::check_updates(&core, arg(args, 1)?).await? {
                println!("{}: {} -> {}", u.title, u.current_version, u.latest.version_number);
            }
        }
        "snapshot" => pj(&vesper_core::snapshot::create(&core, arg(args, 1)?, args.get(2).map(|s| s.as_str()).unwrap_or("CLI"), "manual", false).await?),
        "ping" => pj(&vesper_core::servers::ping(arg(args, 1)?).await),
        "diagnose" => {
            let text = std::fs::read_to_string(arg(args, 1)?)?;
            pj(&vesper_core::crash::analyze_text(&text, None, &Default::default()));
        }
        "import" => {
            let i = instance::import_archive(&core, std::path::Path::new(arg(args, 1)?), None).await?;
            println!("imported as {}", i.id);
        }
        "export-mrpack" => {
            let id = arg(args, 1)?;
            let i = instance::load(&core, id)?;
            let (r, o) = vesper_core::modpack::export_mrpack(
                &core,
                id,
                std::path::Path::new(arg(args, 2)?),
                &vesper_core::modpack::ExportOptions { name: i.name, version: "1.0.0".into(), summary: None, include: vec!["mods".into(), "config".into()] },
            )
            .await?;
            println!("exported: {r} referenced, {o} embedded");
        }
        "detect-launchers" => {
            let found = match args.get(1) {
                Some(f) => vesper_core::importers::detect_folder(&core, std::path::Path::new(f)).await?,
                None => vesper_core::importers::detect(&core).await,
            };
            for (n, e) in found.iter().enumerate() {
                println!("[{n}] {:<11} {:<28} {} {} {}  ({} mods, {} worlds)  {}", e.launcher, e.name, e.minecraft, e.loader.as_str(), e.loader_version.clone().unwrap_or_default(), e.mods, e.worlds, e.game_dir);
            }
        }
        "import-launcher" => {
            let found = vesper_core::importers::detect_folder(&core, std::path::Path::new(arg(args, 1)?)).await?;
            let n: usize = args.get(2).and_then(|x| x.parse().ok()).unwrap_or(0);
            let e = found.get(n).ok_or_else(|| vesper_core::Error::invalid("no instance at that index"))?;
            let i = vesper_core::importers::import(&core, e, flag("--worlds")).await?;
            println!("imported {} as {}", e.name, i.id);
        }
        "shortcut" => {
            for f in vesper_core::shortcuts::create(&core, arg(args, 1)?, include_bytes!("../../../src-tauri/icons/128x128.png"))? {
                println!("{f}");
            }
        }
        "update-check" => pj(&vesper_core::updates::check(&core).await?),
        other => return Err(vesper_core::Error::invalid(format!("unknown command {other} (see --help)"))),
    }
    Ok(())
}

mod erased {
    pub trait Ser {
        fn json(&self) -> String;
    }
    impl<T: serde::Serialize> Ser for T {
        fn json(&self) -> String {
            serde_json::to_string_pretty(self).unwrap_or_default()
        }
    }
}
