# Changelog

All notable changes to Vesper are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-11

> Vesper updates to 0.3.0 in one click. Vesper Lite is new: download it once from the website, and from then on it updates itself too.

### Added

- **Vesper Lite**, a second edition for older and low-end PCs. It keeps what you need to play — instances, versions and loaders, mods and modpacks, downloads, crash help, Java and accounts — and leaves out particles, glass effects, the customizable dashboard and the extra tools. It shares your instances with Vesper and updates itself from its own feed. Only one of the two can be open at a time, so they never write to the same files at once.
- **Premium accounts and offline profiles.** The Accounts page now separates premium Microsoft accounts from offline profiles. Offline profiles play single player, LAN and offline-mode servers under any name, and unlock only while a Microsoft account that owns Minecraft: Java Edition is signed in. Microsoft accounts without the game still play the official demo.
- **Background particles**: stars, fireflies, snow, embers, petals, bubbles and block particles. "Match theme" picks one for each theme, for example embers in Nether, snow in Arctic and petals in Sakura. You can choose the amount, and particles drift away from the cursor.
- **Effects**: a spotlight that follows the cursor across cards, ripples on button presses, a spray of sparks when you press Play, and a shine on the Play button. Each can be switched off in *Settings → Appearance → Effects*.
- A step-by-step guide to setting up Microsoft sign-in: [docs/MICROSOFT_LOGIN.md](docs/MICROSOFT_LOGIN.md).

### Performance

- Effects stop when the window is hidden or out of focus and while Minecraft is running, and follow the reduced-motion setting. Computers with 4 cores or fewer start with particles off.
- Glass blur is now skipped for themes whose surfaces are opaque. It wasn't visible there, but it cost GPU time on every frame.

## [0.2.0] - 2026-12-11

> Vesper 0.1.0 can't update itself, so download 0.2.0 once from the website. From then on, every update is one click.

### Added

- **One-click updates.** When a new version is out, press **Update** in Settings → About, on the dashboard's Launcher widget or in the title bar. Vesper downloads the package for your system, checks its signature, installs it and restarts.
- Works with the Windows installer and MSI, the macOS app, the Linux AppImage, and the `.deb` and `.rpm` packages (which ask for your password, like any system package).
- Updates wait until Minecraft is closed and downloads have finished, so a game session is never cut short.
- Settings → About shows how this copy was installed and whether it can update itself, and the release notes of a new version before you install it.

### Security

- Every update is signed. Vesper only installs a package whose signature matches the public key built into the app and names the version being installed, so an old or altered package can't be passed off as a new one.
- Releases are assembled as drafts and published only after every package has been verified, so the updater never sees a half-finished release.

## [0.1.0] - 2026-12-10

First public preview.

- Instances with their own Minecraft version, loader, Java, memory, mods, worlds and settings; snapshots with rollback; scheduled backups.
- Every Minecraft release and snapshot from Mojang's manifest; Fabric, Quilt, Forge and NeoForge.
- Modrinth and CurseForge discovery, dependency resolution, a mod conflict analyzer and Modpack Studio (`.mrpack` import and export).
- Managed Java runtimes, crash diagnostics, world and server managers, a performance center, automations and built-in tools.
- Twelve themes and a theme editor, a drag-and-drop dashboard, a command palette, English and Spanish.
- Microsoft sign-in (needs an approved application ID), importing from Prism Launcher, MultiMC, CurseForge and the official launcher, desktop shortcuts.
