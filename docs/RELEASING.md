# Releasing

Releases are built and published by [`.github/workflows/release.yml`](../.github/workflows/release.yml) when a `v*` tag is pushed. Installed copies of Vesper (0.2.0 and later) find new releases through `latest.json` and update themselves in one click.

## Cutting a release

```bash
pnpm release:bump 0.3.0     # sets the version in package.json, src-tauri/tauri.conf.json, Cargo.toml (+ Cargo.lock)
                            # and adds a "## [0.3.0]" stub to CHANGELOG.md
$EDITOR CHANGELOG.md        # describe the release for users
git commit -am "Vesper 0.3.0"
git tag -a v0.3.0 -m "Vesper 0.3.0"
git push origin main v0.3.0
```

The `CHANGELOG.md` section becomes the top of the release page and is what the launcher shows under **What's new** before updating (everything before the `<!-- vesper:notes-end -->` marker).

## What the workflow does

1. **prepare** checks that the tag matches the version in all three manifests and that `CHANGELOG.md` has a section for it, then creates a **draft** release (or reuses the draft when re-run).
2. **build** (Linux, Windows, macOS universal) × (Vesper, Vesper Lite) builds the installers with `--config src-tauri/tauri.release.conf.json`, which turns on `createUpdaterArtifacts`; Lite jobs add `--config src-tauri/tauri.lite.conf.json`. Each job signs its updater packages with the key from the `release` environment. Everything is uploaded to the draft.
3. **publish** downloads every updater package and its `.sig`, verifies each one against the public key in `src-tauri/tauri.conf.json` and the release version ([`scripts/release/publish.mjs`](../scripts/release/publish.mjs)), writes `latest.json` (Vesper) and `latest-lite.json` (Vesper Lite) and makes the release public. A release missing any package of either edition is not published.

If anything fails, the release stays a draft and nobody (including the updater) sees it. Fix the cause and use **Re-run failed jobs**; the publish step can be re-run on its own.

## latest.json

One entry per updater target, as the Tauri updater looks them up (`{os}-{arch}-{installer}`, then `{os}-{arch}`):

| Target | Package |
|---|---|
| `linux-x86_64`, `linux-x86_64-appimage` | `Vesper_<v>_amd64.AppImage` |
| `linux-x86_64-deb` | `Vesper_<v>_amd64.deb` |
| `linux-x86_64-rpm` | `Vesper-<v>-1.x86_64.rpm` |
| `windows-x86_64`, `windows-x86_64-nsis` | `Vesper_<v>_x64-setup.exe` |
| `windows-x86_64-msi` | `Vesper_<v>_x64_en-US.msi` |
| `darwin-x86_64`, `darwin-aarch64` (+ `-app`) | `Vesper_<v>_universal.app.tar.gz` |

Vesper checks `https://github.com/VIcStyless/Vesper/releases/latest/download/latest.json` and Vesper Lite checks `latest-lite.json` next to it (Lite files are named `Vesper.Lite_…`), so neither edition can install the other; GitHub only resolves `latest` to published releases.

## How each installation updates

| Installed from | What the update does |
|---|---|
| Windows `-setup.exe` | Runs the new installer in passive mode; Vesper restarts |
| Windows `.msi` | Runs `msiexec` in passive mode; Vesper restarts |
| macOS `.dmg` (app in Applications) | Replaces the app bundle and restarts. If macOS is running the app from a temporary location (App Translocation), move it to Applications first |
| Linux AppImage | Replaces the AppImage file in place and restarts |
| Linux `.deb` / `.rpm` | Installs the new package through `pkexec` (asks for the password) and restarts |
| Anything else (development builds, Arch packages, copied binaries) | Not updated in place; Settings → About links to the website |

Vesper won't start an update while Minecraft is running or downloads are in progress.

## The signing key

- **Public key**: `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` (key ID `3F430DE11FF3AE85`). It is compiled into every build.
- **Private key and password**: GitHub environment **release** → secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The environment only accepts `v*` tags, so other branches and pull requests can't read them.
- **Maintainer copy**: `~/.tauri/vesper-updater.key`, `~/.tauri/vesper-updater.key.pub` and `~/.tauri/vesper-updater.password` on the maintainer's machine. Keep a backup in a password manager.

**If the private key is lost**, installed copies can't accept new updates. Generate a new pair, put the new public key in `tauri.conf.json`, and users download that release by hand once.

**If the private key leaks**, generate a new pair (`pnpm tauri signer generate -w ~/.tauri/vesper-updater.key`), replace the public key in `tauri.conf.json` and both secrets, and release. Until users install that release, their copies still trust the old key.

To build signed packages locally (for testing the updater):

```bash
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/vesper-updater.key)" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat ~/.tauri/vesper-updater.password)" \
pnpm tauri build --config src-tauri/tauri.release.conf.json
```
