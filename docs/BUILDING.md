# Building and running

## Prerequisites

- **Rust** 1.88+ (edition 2024) — <https://rustup.rs>
- **Node.js** 20+ and **pnpm** 9+
- Platform libraries for Tauri 2:
  - **Arch / CachyOS**: `sudo pacman -S webkit2gtk-4.1 gtk3 libayatana-appindicator librsvg openssl base-devel`
  - **Fedora**: `sudo dnf install webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel`
  - **Ubuntu / Debian**: `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev build-essential`
  - **Windows**: Microsoft C++ Build Tools and WebView2 (preinstalled on Windows 10/11)
  - **macOS**: Xcode Command Line Tools
- Linux credential storage uses the Secret Service (GNOME Keyring, KWallet). Without one, Vesper falls back to a 0600 file and says so in Settings → Data.

## Develop

```bash
pnpm install
pnpm tauri dev            # hot-reloading UI + Rust backend
```

Use a throwaway data directory while developing: `VESPER_HOME=/tmp/vesper-dev pnpm tauri dev`.

## Build

```bash
pnpm tauri build                          # optimized binary + installers (.deb/.rpm/.AppImage, .msi/.exe, .dmg)
pnpm tauri build --debug --no-bundle      # fast local binary at target/debug/vesper
VESPER_MSA_CLIENT_ID=<guid> pnpm tauri build   # embed your approved Microsoft client ID
```

These builds are unsigned for the updater and need no key. Release builds add `--config src-tauri/tauri.release.conf.json` and the signing key; see [RELEASING.md](RELEASING.md).

The CLI: `cargo build -p vesper-cli --release` → `target/release/vesper`.

## Test

```bash
cargo test --workspace    # Rust unit tests (engine, security, parsers, analyzers)
pnpm test                 # frontend tests (i18n coverage, theme validation, prefs sanitization)
pnpm typecheck
```

## Running

- `vesper --page=library` opens a page; `vesper --instance=<id>` opens an instance; `vesper --launch=<id>` launches it (desktop shortcuts).
- Linux on Wayland: the launcher runs natively; Minecraft itself (GLFW/LWJGL) runs through XWayland unless the version supports Wayland. If WebKitGTK renders a blank window on some NVIDIA setups, set `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
