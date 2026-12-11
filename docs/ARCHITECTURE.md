# Architecture

Vesper is a Rust workspace plus a React/TypeScript frontend, packaged with **Tauri 2**.

```
crates/vesper-core   UI-agnostic engine (all Minecraft, content, data and security logic)
crates/vesper-cli    `vesper` command-line tool on top of the core
src-tauri            Desktop shell: IPC commands, event bridge, scheduler, extension protocol
src                  React 19 + TypeScript UI (Vite)
extensions/samples   Example extension
public/community     Bundled theme gallery index
```

## Why Tauri + Rust

- **Small and fast**: the system webview (WebKitGTK/WebView2/WKWebView) instead of a bundled Chromium; idle memory is a fraction of an Electron app, startup is quick, and heavy work (hashing, unzipping, downloading, NBT) runs natively.
- **Security**: the UI can only call explicit, typed commands; no Node.js in the renderer, a strict CSP and capability-scoped plugins.
- **One engine, several frontends**: the same `vesper-core` powers the desktop app, the CLI and the tests.

## Core modules (`crates/vesper-core/src`)

| Module | Responsibility |
|---|---|
| `paths`, `fsutil` | Data-dir layout; atomic writes; traversal-safe joins; zip-slip-safe extraction; hashing |
| `db` | SQLite with versioned migrations, `quick_check` corruption detection and recovery, `VACUUM INTO` daily backups |
| `settings`, `secrets` | Validated JSON settings; secrets in the OS keychain (file fallback with 0600 perms) |
| `download` | Job-based download manager: global connection limit, retries with backoff, SHA-1 + size verification, resume of partial files, in-flight de-duplication, disk-space checks, cancellation, throttled progress events, history |
| `minecraft::{manifest,version,install,launch}` | Mojang manifest; version JSON model; rule evaluation (OS/arch/features); inheritance merging; library/native resolution; assets (incl. legacy virtual/resources); argument construction (modern + legacy) with quick play |
| `java` | Detection across OS-specific locations, validation by probing `java`, Mojang runtime installation (with symlink containment), Temurin fallback (SHA-256), compatibility rules |
| `loaders` | Fabric/Quilt meta APIs; Forge/NeoForge official installers (`--installClient`) and legacy `versionInfo` profiles |
| `instance` | Instance model and lifecycle, import (Vesper/Prism/MultiMC + delegates), export, compare, playtime stats |
| `game` | Launch pipeline (auth → install → Java → natives → command), process supervision, log capture (log4j XML → text), token redaction, sessions, crash hooks |
| `accounts` | Device-code OAuth, Xbox Live, XSTS (with XErr explanations), Minecraft login, entitlements + profile, refresh, diagnostics; offline profiles (the game's offline UUID, usable only while a licensed Microsoft account is signed in) |
| `modrinth`, `curseforge`, `content` | API clients and the unified layer: search, projects, versions, install plans with dependency resolution, updates, rollback, content index, profiles, collections |
| `modmeta`, `analyzer` | Jar metadata (Fabric/Quilt/Forge/NeoForge/mcmod.info, nested jars) with a cache; conflict analysis with Fabric/Maven range matching |
| `modpack` | `.mrpack` import/export (host allow-list), safe updates that preserve user edits, Modpack Studio releases, diff and Modrinth publishing |
| `snapshot` | Zip + hash-manifest snapshots, diff, selective recovery, full restore with safety snapshot, retention |
| `crash` | Evidence gathering and signature matching with confidence levels, suspect mapping (mixin configs, mod ids, stack frames) |
| `worlds`, `servers` | level.dat/servers.dat NBT, backups, transfers; Server List Ping with SRV lookup and history |
| `system`, `perf` | Metrics (sysinfo, sysfs, nvidia-smi); profiles and the optimization assistant |
| `automation` | Rules engine, scheduler tick, templates, run history, confirm-first cleanup |
| `extensions`, `tools`, `news`, `notify` | Extension packages; built-in tools; Mojang news; notification center |
| `importers` | Import from Prism Launcher / MultiMC folders, the official launcher's `launcher_profiles.json` and CurseForge `minecraftinstance.json` (copy-only, source untouched) |
| `shortcuts` | Desktop shortcuts that run `vesper --launch=<id>` (.desktop on Linux, .lnk on Windows, .command on macOS) |
| `updates` | Launcher update checks against GitHub Releases (opt-out, cached, at most every 6 h) and the release notes shown before updating |

## Data directory

```
vesper.db            SQLite (sessions, crashes, notifications, accounts metadata, servers, automations, caches, ui prefs)
settings.json        Validated settings
meta/                Shared game files (versions, libraries, assets, natives) — like .minecraft, shared by instances
java/                Managed Java runtimes
instances/<id>/      instance.json, content.json (origin index), .vesper/ (profiles, pack manifest, studio, rollback), minecraft/ (game dir)
backups/<id>/        Snapshots (zip + manifest json), world backups, studio releases; backups/_database daily DB copies
themes/              User themes (+ imported backgrounds)
extensions/<id>/     Installed extensions
trash/               Recoverable deletions
logs/                Launcher logs (daily rotation)
```

## Desktop shell (`src-tauri`)

- `commands.rs` exposes ~150 typed commands; errors serialize as `{ kind, message }`.
- Engine events (`download jobs`, `game logs/state`, `notifications`, …) are emitted to the UI on `vesper://event`.
- A scheduler runs launcher-start automations and ticks every minute (scheduled automations, scheduled snapshots).
- `vesperext://` serves files of **enabled** extensions only, with a restrictive CSP (`connect-src 'none'`).
- The asset protocol is scoped at runtime to the themes and instances folders (wallpapers and screenshots).
- `--page=<name>`, `--instance=<id>` and `--launch=<id>` support deep links and desktop shortcuts; a single-instance guard forwards them to an already running window.
- **Editions.** `tauri.lite.conf.json` builds **Vesper Lite**: another product name, binary (`vesper-lite`), identifier (`dev.vesper.lite`) and update feed (`latest-lite.json`). Its frontend is built with `vite --mode lite`, which sets the compile-time constant `__LITE__`. That leaves out the heavier pages, the particle and effect code, the customizable dashboard and animated backgrounds (`src/lib/edition.ts`), and turns off glass blur. The shell recognises Lite by its identifier and skips automations. Both editions use the same data folder.
- `datalock.rs` — an OS file lock on `<data>/.vesper.lock` so that Vesper and Vesper Lite never run on the same data at once. The single-instance plugin covers a second copy of the same edition. The lock is released before an update relaunch, and a starting copy waits up to 6 s for it.
- `updater.rs` — one-click self-update through `tauri-plugin-updater`: it works out how this copy was installed (AppImage, deb, rpm, NSIS, MSI, macOS app) and refuses anything else, so a development or package-manager build is never overwritten; downloads with progress on `vesper://app-update`; waits for games and downloads to finish; restarts through the normal exit path. The webview gets no updater permissions: it can only call these two commands. Release flow and key handling: [RELEASING.md](RELEASING.md).

## Frontend (`src`)

- `fx/` — background particles (`particles.ts`: one 2D canvas, about 30 fps, count tied to window area and capped, idle when there's nothing to draw; paused while hidden, unfocused or a game runs) and pointer effects (`Effects.tsx`: spotlight, ripple and Play burst, each a single delegated listener). Loaded as a separate chunk, and not part of Vesper Lite.

- `store/app.ts` (zustand) holds app data and reacts to backend events; `store/nav.ts` is a tiny typed router; `store/prefs.ts` sanitizes persisted UI preferences.
- `theme/` — zod schema (color literals only), 12 built-ins, and an engine that maps tokens to CSS variables.
- `i18n/` — flat dictionaries with plural rules; a test enforces that every key used in the UI exists and that Spanish matches English.
- Pages are lazy-loaded; long lists (instances, mods, logs) are virtualized.

## Security model

- **Accounts**: official Microsoft flow only; ownership verified; tokens never leave the backend, never logged (game output is redacted), stored in the OS keychain.
- **Files**: every path from archives, manifests, IPC or extensions goes through `sanitize_relative`/`safe_join`; downloads are verified; `.mrpack` downloads are restricted to the spec's allowed hosts; loader installers are the only executables run (by design of Forge/NeoForge) and are fetched from their official mavens with SHA-1 verification.
- **Updates**: packages are minisign-signed in CI with a key held in a GitHub environment that only `v*` tags can use; the app accepts a package only if it verifies against the public key compiled into it **and** the signature names the announced version (`requireSignedVersion`), which blocks replaying an older signed package. The release workflow re-verifies every package before publishing `latest.json`.
- **Renderer**: strict CSP; third-party HTML (descriptions, patch notes) sanitized with DOMPurify; themes are validated data; extensions are sandboxed iframes with a permission-checked message bridge and a rate limit.
