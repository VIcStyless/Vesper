<p align="center">
  <a href="https://vicstyless.github.io/Vesper/"><img src="docs/assets/banner.png" alt="Vesper — the Minecraft launcher, reimagined" width="100%"></a>
</p>

<p align="center">
  <a href="https://vicstyless.github.io/Vesper/"><img src="https://img.shields.io/badge/Download-Vesper-7c5cff?style=for-the-badge&logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0id2hpdGUiPjxwYXRoIGQ9Ik0xMiAxNmw1LTVoLTN2LThoLTR2OEg3bDUgNXptLTcgMmgxNHYySDV6Ii8+PC9zdmc+" alt="Download Vesper"></a>
  <a href="https://github.com/VIcStyless/Vesper/releases/latest"><img src="https://img.shields.io/github/v/release/VIcStyless/Vesper?style=for-the-badge&color=3d8bff&label=latest" alt="Latest release"></a>
  <a href="https://github.com/VIcStyless/Vesper/releases"><img src="https://img.shields.io/github/downloads/VIcStyless/Vesper/total?style=for-the-badge&color=2dd4bf&label=downloads" alt="Downloads"></a>
  <a href="https://github.com/VIcStyless/Vesper/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/VIcStyless/Vesper/ci.yml?branch=main&style=for-the-badge&label=build" alt="Build status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-ffd27a?style=for-the-badge" alt="License GPL-3.0"></a>
</p>

<p align="center">
  <b>Windows · macOS · Linux</b> &nbsp;·&nbsp; English · Español &nbsp;·&nbsp; <a href="README.es.md">Leer en español</a>
</p>

<p align="center">
  Vesper is a <b>free, open-source launcher for Minecraft: Java Edition</b> that feels like a premium app.<br>
  Install any version with Fabric, Quilt, Forge or NeoForge, discover mods and modpacks, diagnose crashes in plain language,<br>
  back up and roll back instances, and make every pixel of the launcher your own.
</p>

<br>

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="Vesper home dashboard" width="88%">
</p>

## ✨ Highlights

<table>
<tr>
<td width="33%" valign="top">

### 🚀 Play anything
Every Minecraft version from the old alphas to the latest **26.x** releases, with **Fabric, Quilt, Forge and NeoForge**. Vesper downloads and verifies every file and picks the right **Java** automatically (official Mojang runtimes).

</td>
<td width="33%" valign="top">

### 🧩 Mods without the mess
Search **Modrinth** and **CurseForge**, preview what will be installed (dependencies included), update with one click and **roll back** if something breaks. The **conflict analyzer** spots duplicates, missing dependencies and known bad combos.

</td>
<td width="33%" valign="top">

### 🩺 Crashes, explained
When the game crashes, Vesper tells you **what happened, the likely cause, which mod is suspected, how confident it is and how to fix it** — out-of-memory, wrong Java, mixin errors, graphics drivers and more.

</td>
</tr>
<tr>
<td valign="top">

### 🛟 Snapshots & rollback
Save the full state of an instance, compare snapshots, **recover a single deleted mod or config**, or roll everything back. Scheduled and automatic backups before updates.

</td>
<td valign="top">

### 🎨 Make it yours
**12 built-in themes**, a live theme editor (every color, font, radius, blur, animated and image backgrounds — even a screenshot as wallpaper), **background particles and effects** that match each theme, a drag-and-drop dashboard, keyboard shortcuts and a **command palette** (<kbd>Ctrl</kbd>+<kbd>K</kbd>).

</td>
<td valign="top">

### ⚡ Fast & private
A native Rust core with a lightweight UI. No account needed to browse, no telemetry, tokens kept in your **system keychain**, an import tool to bring your instances from **Prism, MultiMC, the official launcher and CurseForge**, and **signed one-click updates**.

</td>
</tr>
</table>

## 📸 Screenshots

| Library | Mods |
|:---:|:---:|
| <img src="docs/screenshots/library.png" alt="Library"> | <img src="docs/screenshots/mods.png" alt="Mod manager"> |
| **Discover** | **Themes** |
| <img src="docs/screenshots/discover.png" alt="Discover mods and modpacks"> | <img src="docs/screenshots/themes.png" alt="Theme gallery"> |
| **Aurora theme** | **Sakura theme** |
| <img src="docs/screenshots/theme-aurora.png" alt="Aurora theme"> | <img src="docs/screenshots/theme-sakura.png" alt="Sakura theme"> |
| **Cyberpunk theme** | **En español** |
| <img src="docs/screenshots/theme-cyberpunk.png" alt="Cyberpunk theme"> | <img src="docs/screenshots/spanish.png" alt="Spanish interface"> |

## 🧰 Everything inside

<details open>
<summary><b>Instances</b></summary>

- Fully isolated instances: version, loader, mods, resource packs, shaders, configs, worlds, servers, Java, memory, JVM/game arguments, environment variables and wrapper commands (gamemoderun, mangohud, prime-run…).
- Clone, archive, tag, group, favorite, compare and batch-edit instances; custom icons (modpacks show their real logo).
- Import `.mrpack`, CurseForge zips, Prism/MultiMC exports and **instances from other launchers on your computer**; export as a Vesper backup or a Modrinth modpack.
- **Desktop shortcuts** that launch an instance directly, and **Continue your last world** straight from the home screen.
</details>

<details>
<summary><b>Content & modpacks</b></summary>

- Unified search for mods, modpacks, resource packs, shaders, data packs and plugins with version, loader, category and sort filters.
- Project pages with gallery, versions, changelogs, dependencies and related content.
- Install plans that resolve required dependencies and warn about incompatibilities **before** downloading; update previews; per-mod rollback; mod profiles; reusable collections.
- **Modpack Studio**: turn an instance into a modpack, build versioned `.mrpack` releases, compare releases and publish to Modrinth.
- Safe modpack updates that keep your own changes (worlds, options, edited configs).
</details>

<details>
<summary><b>Diagnostics, performance & Java</b></summary>

- Crash analysis with confidence levels, suspect mods, fixes, crash history, comparison and one-click diagnostic export.
- Live logs with search and level filters (Minecraft's XML logs are converted to readable text).
- Performance center: CPU per core, RAM, GPU, temperatures, disks and the game process; an assistant that explains every recommendation and only applies it with your consent.
- Java manager: detects installed runtimes, downloads Mojang's official runtimes (or Eclipse Temurin) and explains compatibility per version.
</details>

<details>
<summary><b>Worlds, servers & automation</b></summary>

- World manager: icons, modes, seeds, playtime, backups, restore, import/export, duplicate, rename and transfer between instances.
- Server library with collections, notes, live status, latency, player counts, history and one-click join.
- Automation rules — *before launch*, *after a crash*, *before updates*, *on a schedule*… → snapshot, notify, check updates, analyze, organize screenshots.
</details>

<details>
<summary><b>Customization, extensions & tools</b></summary>

- Theme engine, layout editor (sidebar position/width/order), welcome text, density, reduced motion, full keyboard navigation.
- Sandboxed **extensions** with a permission-checked API for dashboard widgets and pages.
- 15 built-in tools: version comparison, size analyzer, resource-pack validator & texture previewer, UUID lookup, JSON viewer, config editor, color-code previewer, cleanup and more.
- A `vesper` **command-line interface** for scripting.
</details>

## ⬇️ Download

Get the latest version from the **[website](https://vicstyless.github.io/Vesper/)** or the **[releases page](https://github.com/VIcStyless/Vesper/releases/latest)**.

| Platform | File | Notes |
|---|---|---|
| **Windows 10/11** | `.msi` or `-setup.exe` | Builds aren't code-signed yet: on the SmartScreen prompt choose **More info → Run anyway**. |
| **macOS** (Intel & Apple Silicon) | `.dmg` | Unsigned: the first time, right-click the app → **Open**. |
| **Linux** | `.AppImage`, `.deb`, `.rpm` | AppImage: `chmod +x Vesper_*.AppImage` and run. Tested on CachyOS/Arch. |

**Two editions.** **Vesper** is the full launcher. **Vesper Lite** (files named `Vesper.Lite_…`) is for older or low-end PCs: only the essentials (instances, mods and modpacks, downloads, crash help, Java, accounts), with no particles, blur or extra tools and lower memory use. Both share the same instances, so you can switch whenever you like.

**On your phone:** [Vesper for Android](https://github.com/VIcStyless/Vesper-Android/releases/latest) runs Minecraft: Java Edition on Android with the Amethyst engine; [Vesper for iPhone & iPad](https://github.com/VIcStyless/Vesper-iOS) is on the way.

**Updates are one click.** When a new version is out, Vesper shows an **Update** button (title bar, *Settings → About* and the dashboard). It downloads the package for your system, checks its signature against the key built into the app, installs it and restarts. Nothing is installed without you pressing the button, and updates wait until Minecraft is closed. *(Vesper 0.1.0 predates the updater: download 0.2.0 or later once by hand.)*

> [!IMPORTANT]
> **Early preview.** Microsoft only lets approved applications sign in to Minecraft, and Vesper's application ID isn't approved yet. Until then you can install versions, mods and modpacks, manage worlds and servers and use every tool, but **signing in to play needs an approved application ID** (developers can set their own in *Settings → Accounts*). Setup steps: [docs/MICROSOFT_LOGIN.md](docs/MICROSOFT_LOGIN.md).
>
> **Premium, demo and offline:** a Microsoft account that owns Java Edition plays everything; one without the game plays the official demo; **offline profiles** (single player and LAN under any name) unlock once a premium account is signed in. Vesper never offers cracked play.

## 🛠️ Build from source

```bash
pnpm install
pnpm tauri dev        # run in development
pnpm tauri build      # installers for your platform
```

Requirements and platform notes: **[docs/BUILDING.md](docs/BUILDING.md)** · Releasing: **[docs/RELEASING.md](docs/RELEASING.md)** · Changes: **[CHANGELOG.md](CHANGELOG.md)** · Architecture: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** · Extensions: **[docs/EXTENSIONS.md](docs/EXTENSIONS.md)** · Themes: **[docs/THEMES.md](docs/THEMES.md)** · Test results: **[docs/TESTING.md](docs/TESTING.md)**

## 💜 Credits

<table>
<tr>
<td width="140" align="center">
  <a href="https://vicstyles-links.fly.dev"><img src="https://github.com/VIcStyless.png?size=200" width="110" alt="VicStyles" style="border-radius:50%"></a>
</td>
<td>

**Vesper is created and designed by [VicStyles](https://github.com/VIcStyless)** — a student and developer from Spain who loves Linux, PCs and building things.

<a href="https://youtube.com/@VicStyles"><img src="https://img.shields.io/badge/YouTube-VicStyles-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="YouTube"></a>
<a href="https://instagram.com/vicstylesss"><img src="https://img.shields.io/badge/Instagram-vicstylesss-E4405F?style=for-the-badge&logo=instagram&logoColor=white" alt="Instagram"></a>
<a href="https://x.com/itsvicstyles"><img src="https://img.shields.io/badge/X-itsvicstyles-000000?style=for-the-badge&logo=x&logoColor=white" alt="X"></a>
<a href="https://www.tiktok.com/@vicstylesfnbr"><img src="https://img.shields.io/badge/TikTok-vicstylesfnbr-000000?style=for-the-badge&logo=tiktok&logoColor=white" alt="TikTok"></a>
<a href="https://twitch.tv/vicstylesfn"><img src="https://img.shields.io/badge/Twitch-vicstylesfn-9146FF?style=for-the-badge&logo=twitch&logoColor=white" alt="Twitch"></a>
<a href="https://github.com/VIcStyless"><img src="https://img.shields.io/badge/GitHub-VIcStyless-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub"></a>
<a href="https://reddit.com/user/ItsVicStyles/"><img src="https://img.shields.io/badge/Reddit-ItsVicStyles-FF4500?style=for-the-badge&logo=reddit&logoColor=white" alt="Reddit"></a>
<a href="https://steamcommunity.com/profiles/76561199127074388/"><img src="https://img.shields.io/badge/Steam-VicStyles-000000?style=for-the-badge&logo=steam&logoColor=white" alt="Steam"></a>
<a href="https://www.roblox.com/users/2397800511/profile"><img src="https://img.shields.io/badge/Roblox-VicStyles-000000?style=for-the-badge&logo=roblox&logoColor=white" alt="Roblox"></a>

🔗 **All links:** [vicstyles-links.fly.dev](https://vicstyles-links.fly.dev)

</td>
</tr>
</table>

Built with [Tauri](https://tauri.app), [Rust](https://www.rust-lang.org), [React](https://react.dev) and [SQLite](https://sqlite.org); content from the [Modrinth](https://modrinth.com) and [CurseForge](https://www.curseforge.com) APIs; icons by [Lucide](https://lucide.dev) and [Simple Icons](https://simpleicons.org). Thanks to the Fabric, Quilt, Forge and NeoForge teams and to Eclipse Adoptium.

## 📄 License

Vesper is free software under the **[GNU GPL v3.0 or later](LICENSE)**.

Minecraft is a trademark of Mojang Studios. Vesper is not affiliated with, endorsed by or sponsored by Mojang or Microsoft. Vesper never bypasses game ownership checks.
