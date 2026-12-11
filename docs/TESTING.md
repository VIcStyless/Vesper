# Test results

Environment: CachyOS Linux (kernel 7.3), Intel i5-7300HQ, 16 GB RAM, Wayland session (app via XWayland for screenshots), Rust 1.100, Node 26. Date: 2026-12-10 (updater, Lite, offline profiles and effects: 2026-12-11).

## Automated tests

| Suite | Command | Result |
|---|---|---|
| Core unit tests | `cargo test -p vesper-core` | **58 passed** |
| Desktop shell tests | `cargo test -p vesper` | **1 passed** (data-folder lock) |
| Frontend and release-tooling tests | `pnpm test` | **25 passed** |
| Vesper Lite frontend build | `pnpm build:lite` | builds; particle and effects code absent from the bundle |
| Type checking | `pnpm typecheck` | clean |

What the unit tests cover: path-traversal rejection, safe names, zip round-trip and zip-slip; DB migrations, KV, backup and recovery from a corrupt file; download manager (cached-file skip, unreachable host → failed + retryable); Maven coordinates, OS/arch/feature rules, inheritance merging and library/native resolution (modern and legacy classifier natives); argument substitution; Java version parsing and selection; NeoForge→Minecraft version mapping; loader compatibility; Fabric/Quilt/Forge/NeoForge metadata parsing (raw newlines, `${file.jarVersion}`, `mandatory` vs `type`); version comparison and Fabric/Maven range matching; analyzer (duplicates, missing deps satisfied by Fabric API modules, wrong loader, known conflicts); snapshot diffing and exclusions; crash signatures (OOM, class-version → Java mapping, Fabric/Forge missing dependencies, mixin suspect via mixin config, graphics, native crash with AMD driver frame, low-confidence fallback); level.dat NBT read/rename round-trip; SLP VarInts, address parsing, offline ping; performance memory recommendations; automation templates validation and launch-action restriction; text component flattening; release-first version picking; log4j XML → text; argument splitting; extension install/enable/resolve/storage/remove, rejection of unknown permissions, executables and traversal; release tooling (minisign verification of real `tauri signer` output, including tampered files, altered trusted comments, other keys and other versions; changelog extraction; latest.json generation and its completeness checks); release-notes trimming and the AppImage relaunch environment; offline profiles (the game's own offline UUID, player-name rules, locked without a licensed Microsoft account, re-selecting instead of duplicating, launch refused once the owner signs out); particle style per theme and particle budget; separate update manifests for Vesper and Vesper Lite; i18n coverage (every key used in the UI, every dynamic family, Spanish ⇄ English parity, placeholder consistency, pluralization); theme validation (all 12 built-ins valid, CSS-injection payloads rejected); UI-preference sanitization.

## End-to-end checks against live services (CLI, isolated `VESPER_HOME`)

| Workflow | Result |
|---|---|
| Version manifest | Lists releases through **26.4** (Mojang piston-meta) |
| Fabric 1.21.1 install | 3,956 files / 879 MB downloaded and SHA-1 verified in ~30 s; 64 libraries |
| Mojang Java runtimes | `java-runtime-delta` (21.0.13) and `java-runtime-gamma` (17.0.21) installed and probed; detection also finds the system JDK |
| **Fabric 1.21.1 boot** | Generated command run with the managed Java: Fabric Loader 0.20.1, Mixin, LWJGL 3.3.3, sound engine, texture atlases → main menu. (Expected `401` from authlib because a placeholder token was used.) |
| Forge 1.20.1-47.4.28 install | Official installer in headless mode, 81 libraries |
| **Forge 1.20.1 boot** | ModLauncher, Forge mod loading, LWJGL, sound engine, block atlas → main menu |
| **Vanilla 1.8.9 boot** (legacy path) | Mojang `jre-legacy` (Java 1.8.0_202) installed; legacy classifier natives extracted (LWJGL 2.9.4, OpenAL, jinput); legacy `minecraftArguments` → OpenAL, sound system, texture atlas |
| NeoForge 21.1.268 install | Official installer, 92 libraries |
| **NeoForge 21.1 boot** | ModLauncher, NeoForge mod loading, LWJGL 3.3.3, sound engine, block atlas → main menu (missing optional `libflite` narrator library is a normal Linux warning) |
| Modrinth search | Results with downloads, follows and categories |
| Install with dependencies | `sodium-extra` → plan adds required `sodium`; both downloaded and indexed |
| Conflict analyzer | Clean instance: no false positives (Sodium's jar-in-jar Fabric API modules recognized). Broken instance: duplicate jar, missing `sodium`, shared mixin config detected |
| Update check | Modrinth `version_files/update` → up to date |
| Snapshot | Created with manifest (3 files) |
| Server List Ping | Live public server: online, latency, players, version |
| `.mrpack` export → import | 2 mods referenced by URL/hash; re-import recreated the instance with the same loader and mods |
| Import from another launcher | Prism-style instance folder (mmc-pack.json) → new instance with mods, config, options and worlds copied; mods then identified on Modrinth |
| Desktop shortcut | `.desktop` entry with the correct `Exec=… --launch=<id>` (run with `HOME` redirected to a scratch folder) |
| Launcher update check | GitHub Releases API; repository without releases handled as “no releases yet” |

## Desktop app (manual, screenshots)

Built with `pnpm tauri build --debug --no-bundle` and opened on Home, Library, instance overview, Discover (live Modrinth results and categories), Themes (12 themes), Performance (live CPU/RAM/GPU/temperatures/disks) and Java (managed + system runtimes). Issues found this way and fixed: root grid growing wider than the window with long (Spanish) labels, hero Play button stretched (CSS class collision), instance-card icon offset, never-played hero text, Btrfs subvolumes listed as separate disks, extension module loading and iframe backdrop.

The sample extension (`extensions/samples/playtime-goals`) was installed and rendered on the dashboard through the sandboxed bridge (`theme.get`, `instances.list`, `storage.get`).

## Packaging and footprint

`pnpm tauri build` produced `.deb`, `.rpm`, `.AppImage` and a pacman package (`.deb`/`.rpm` ≈ 10.8 MB, AppImage ≈ 116 MB because it bundles WebKitGTK; release binary 27.5 MB). Memory of the release build on the Library page, measured as proportional set size: launcher process ≈ 130 MB, WebKit web process ≈ 144 MB, WebKit network process ≈ 40 MB (most of it is the shared WebKitGTK/GTK stack).

## One-click updater (2026-12-11)

A signed 0.2.0 build was made exactly as the release workflow makes it (`--config src-tauri/tauri.release.conf.json` with the real key). An older build (0.0.1, its update endpoint pointed at a local server) was then run as an AppImage with its own profile, and its buttons were pressed through the accessibility API (AT-SPI), the same path a screen reader uses.

| Check | Result |
|---|---|
| Signed build | `.AppImage`, `.deb` and `.rpm` each got a `.sig`; all three verify against the app's public key with `scripts/release/lib.mjs`, and each signature names version 0.2.0 (a check for another version is rejected) |
| Bundle type | The AppImage's binary carries the AppImage marker, so the updater picks the AppImage package |
| Update offered | Title-bar **Update** pill, *Settings → About* shows **Update to v0.2.0** and “Installed as AppImage · updates install in one click” |
| **Update** | 116 MB downloaded with progress, signature verified, AppImage replaced (SHA-256 identical to the 0.2.0 build), Vesper restarted by itself as 0.2.0 with the same arguments; profile kept |
| Tampered package (1 byte changed) | Refused: “signature verification failed”; installed copy unchanged, app kept running, **Try again** offered |
| Manifest announcing 0.3.0 with the 0.2.0 package | Refused: the signature names 0.2.0 (`requireSignedVersion`); nothing installed |
| Good package after the two failures | Installed and restarted normally |
| Clean relaunch | After the update only the new AppImage is mounted (the old runtime unmounts within seconds), and the new process has no paths from the old mount in its environment; the launcher log records the update, the relaunch and the new start |

**Real release (v0.2.0).** The release workflow built all three platforms, its publish step verified all six updater packages (AppImage, deb, rpm, setup.exe, msi, universal app) against the public key and the version, wrote `latest.json` with 11 targets and published. An AppImage built as 0.1.99 with the production configuration then found the update on GitHub, showed the release notes, and **Update to v0.2.0** downloaded, verified, installed and relaunched it in about 5 seconds; the installed file's SHA-256 equals GitHub's digest for the release asset, only the new AppImage was mounted afterwards, and the “new version” notification was cleared.

Bugs found this way and fixed:

- The launcher's log file stopped receiving lines once startup finished (the log writer's guard was dropped at the end of setup). It now lives for the whole run and is flushed on exit and before an update restarts the app.
- After an AppImage update, the new copy inherited the old mount's environment and an open handle on it, which kept the old version mounted until Vesper closed. Vesper now relaunches the AppImage itself, without those variables and with inherited descriptors closed.
- **Try again** stayed after a fresh check had found a different update; the “new version available” notification stayed unread after the update was installed.

## Vesper Lite, offline profiles and effects (2026-12-11)

Release builds of both editions were run on the test data folder (`VESPER_HOME`).

| Check | Result |
|---|---|
| Offline profile with a 1.8.9 instance | Game started as the offline player: `--username Builder_42 --uuid 0733fcd5… --accessToken 0 --userType legacy`; log: `Setting user: Builder_42` |
| Offline profile with a 1.21.1 Fabric instance | Game started; log: `Setting user: Builder_42` |
| Accounts page without a licensed account | Offline section locked, with the explanation |
| Accounts page with a licensed account | *Add offline profile* enabled; dialog opens and validates the name |
| Vesper Lite | Starts as "Vesper Lite"; sidebar shows only Home, Library, Discover, Downloads, Diagnostics, Java, Accounts, Settings; fixed home layout |
| Opening Lite while Vesper runs | Lite shows "Vesper is already open and using the same instances and settings…", then exits; once Vesper closes, Lite starts normally |
| Particles | Stars (Midnight), embers (Nether) and petals (Sakura) seen on screen |

Idle cost, measured over 10 s after startup, with the GPU renderer on this machine's Wayland session (i5-7300HQ):

| Configuration | Memory (PSS, all processes) | CPU (share of one core) |
|---|---|---|
| Vesper, effects off | 366 MB | 2.5 % |
| Vesper, effects on, no particles | 368 MB | 2.6 % |
| Vesper, particles (stars, snow or embers) + effects, window focused | 373 MB | 13 % |
| Vesper Lite | 314 MB | 0 % |

Particles stop completely when the window is unfocused or hidden, and while a game runs. The first measurements found the looping shine on the Play buttons costing about 12% of a core on its own, so it now plays only on hover. They also found that the glass blur was being computed for themes whose surfaces are opaque, so it is now skipped there. With WebKit's software renderer (forced for the X11 screenshots), particles cost a full core, so machines with 4 cores or fewer start with them off.

Not checked by hand: typing a name into the offline-profile dialog (key presses can't be injected into the window on this Wayland session). The same call is covered by the unit tests, and the profile used above was created with the same rules.

## Not verified

- **Vesper Lite installers and its update feed** — the Lite packages and `latest-lite.json` are first produced by the next release run.
- **Microsoft sign-in end-to-end** — needs an approved Azure client ID (steps in [MICROSOFT_LOGIN.md](MICROSOFT_LOGIN.md)); therefore launching *from the UI* (which requires an account) was not exercised. The launch pipeline itself was verified through the generated command lines above.
- **Windows and macOS** — not run; CI builds them. Their update installers (NSIS/MSI in passive mode, app-bundle swap) come from the official Tauri updater and were not exercised here.
- **`.deb`/`.rpm` self-update** — installs through `pkexec`, which needs the user's password; not exercised.
- **CurseForge** (needs API key), **Modrinth publishing** (needs token), quick-play into servers, pre-1.6 versions (virtual/legacy asset layouts are implemented but untested).
