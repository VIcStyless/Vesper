<p align="center"><img src="public/logo.svg" width="96" alt="Vesper logo"></p>
<h1 align="center">Vesper</h1>
<p align="center">A fast, beautiful and deeply customizable Minecraft: Java Edition launcher.<br>
Instances · mod loaders · Modrinth &amp; CurseForge · modpacks · Java · worlds · servers · crash diagnostics · automation · themes · extensions</p>

![Home dashboard](docs/screenshots/home.png)

## Highlights

- **Real engine, not a shell.** Downloads and verifies (SHA-1) the version manifest, client, libraries, natives and assets straight from Mojang; installs **Fabric, Quilt, Forge and NeoForge**; launches with the correct Java and arguments for every version from old alphas to the newest 26.x releases.
- **Isolated instances.** Own version, loader, mods, packs, shaders, configs, worlds, servers, Java, memory, JVM/game arguments, environment variables and wrapper (gamemoderun, mangohud…). Clone, archive, export/import (Vesper zip, `.mrpack`, CurseForge zip, Prism/MultiMC zip), compare, tag, group, batch operations.
- **Snapshots with recovery.** Hash-manifest snapshots of an instance: diff any two snapshots (or vs. now), recover single deleted mods/configs, or roll back completely (with an automatic safety snapshot). Scheduled snapshots and retention policies.
- **Unified content discovery.** Modrinth (and CurseForge with your API key): search with version/loader/category filters, project pages with gallery, versions, changelogs and dependencies; **install plans** that resolve required dependencies and show warnings before anything is downloaded; update previews; per-file rollback; mod profiles; reusable collections.
- **Mod conflict analyzer.** Reads mod metadata (including jar-in-jar) and flags duplicates, missing/mismatched dependencies (Fabric & Maven ranges), declared incompatibilities, wrong-loader mods, known problematic combinations, memory issues and orphaned configs — with explanations and one-click (confirmed) fixes.
- **Crash diagnostics.** Every crash is analyzed: OOM, wrong Java, missing dependencies (Fabric & Forge formats), duplicates, mixin failures mapped to the responsible mod, graphics drivers, native crashes (driver DLL detection), bad JVM flags… each with *what happened*, *probable cause*, *suspects*, *confidence* and *how to fix*. Crash history, comparison, Markdown copy and zipped diagnostics export.
- **Java manager.** Detects installed JDKs/JREs everywhere they usually live, downloads **Mojang's official runtimes** (or Eclipse Temurin where Mojang has none), validates executables and explains compatibility per Minecraft version.
- **Modpack Studio.** Turn an instance into a modpack: metadata, included folders, versioned `.mrpack` releases, release-to-release diffs and publishing new versions to Modrinth.
- **Worlds & servers.** World manager (level.dat NBT: name, version, mode, seed, playtime, icon) with backup/restore/export/import/duplicate/rename/transfer; server library with collections, notes, Server List Ping status, latency, history and one-click quick join; per-instance `servers.dat` editor.
- **Performance center & assistant.** Live CPU/per-core/RAM/GPU/temperature/disk metrics and the game process; an assistant that explains recommendations (memory, GC flags, profiles) and only applies them with consent.
- **Automation engine.** Visual trigger → conditions → actions rules (before launch, after exit/crash, before updates, launcher start, schedules) with history and templates.
- **Theme engine.** 12 built-in themes, a full live-preview editor (colors for every element, radius, shadows, fonts, density, motion, transparency, blur, gradients, icon style, image/video/animated/screenshot backgrounds), import/export, share codes and a theme gallery. Themes are validated data — they can't run code.
- **Customizable everything.** Drag-and-drop dashboard widgets with multiple layouts, sidebar position/width/order/visibility, welcome text, keyboard shortcut editor, command palette (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd>) with natural-language actions ("launch survival", "find fabric shaders").
- **Sandboxed extensions.** Widgets and pages in isolated iframes with a permission-checked API — no network, no files, never tokens.
- **Secure by design.** Microsoft OAuth (device code) → Xbox Live → XSTS → Minecraft services with **ownership verification**; tokens only in the OS keychain; traversal-safe archive handling; strict CSP; secrets redacted from logs.
- **English and Spanish**, switchable live. Accessible: keyboard navigation, focus rings, ARIA labels, reduced motion.
- Also a **`vesper` CLI** sharing the same data directory.

| Library | Discover | Themes |
|---|---|---|
| ![](docs/screenshots/library.png) | ![](docs/screenshots/discover.png) | ![](docs/screenshots/themes.png) |

## Quick start

```bash
pnpm install
pnpm tauri dev                     # run the desktop app in development
pnpm tauri build                   # optimized build + installers for this OS
cargo run -p vesper-cli -- --help  # the command-line interface
```

Full instructions: [docs/BUILDING.md](docs/BUILDING.md). Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Extension API: [docs/EXTENSIONS.md](docs/EXTENSIONS.md). Theme format: [docs/THEMES.md](docs/THEMES.md). Test results: [docs/TESTING.md](docs/TESTING.md).

## Microsoft sign-in setup (required to play)

Microsoft only lets **approved** applications sign in to Minecraft. Before anyone can play with a Vesper build you need your own Azure application ID:

1. Register an app in Microsoft Entra ID (supported accounts: *personal Microsoft accounts*; enable *Allow public client flows*).
2. Request Minecraft API access for that app ID at <https://aka.ms/mce-reviewappid> and wait for approval.
3. Enter the ID in **Settings → Accounts**, or bake it in at compile time with `VESPER_MSA_CLIENT_ID=<guid> pnpm tauri build`.

Accounts without a game license can play the official **demo**. Vesper has no offline/cracked mode and never bypasses ownership checks.

## Known limitations

- **Microsoft sign-in is untested end-to-end** in this repository: the flow is implemented per the documented Microsoft/Xbox/Minecraft APIs, but it needs an approved client ID (see above) that the project doesn't have yet. Launching was verified by running the exact generated command lines (see TESTING.md).
- **Built and tested on Linux (CachyOS, X11/XWayland).** Windows and macOS code paths exist (paths, `javaw`, natives, keychain backends, `-XstartOnFirstThread`) and a CI workflow builds them, but they haven't been run on real machines yet.
- **Forge and NeoForge** are installed through their official installers in headless mode (`--installClient`). Verified with Forge 1.20.1 and NeoForge 21.1; very old Forge installers that predate headless support may fail with a clear error.
- **CurseForge** requires a personal API key and is unverified here without one; files whose authors disabled third-party downloads are listed for manual download.
- **Modrinth publishing** from Modpack Studio is implemented against the documented API but untested without a token.
- **In-game FPS** is not visible to a launcher; GPU utilization depends on driver support (AMD sysfs, `nvidia-smi`).
- **No auto-updater** is configured; updates are manual until a signed update channel exists.
- **Community features** are serverless by design: a bundled theme gallery, an optional community index URL, and copy-paste share codes. There are no user accounts or ratings.
- Extensions run in a sandbox and must use classic `<script>` tags (WebKitGTK doesn't load ES modules over custom schemes).

## Data location

`~/.local/share/Vesper` (Linux), `%APPDATA%\Vesper` (Windows), `~/Library/Application Support/Vesper` (macOS), or `$VESPER_HOME`. Data is separate from the app binary; the SQLite database is migrated in place, integrity-checked at startup and backed up daily.

## License

The Cargo manifests declare GPL-3.0-or-later; confirm the license before publishing. Minecraft is a trademark of Mojang Studios; Vesper is not affiliated with Mojang or Microsoft.
