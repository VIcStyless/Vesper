// Release tooling used by .github/workflows/release.yml. Node built-ins only, so the
// workflow can run it without installing anything.
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The body of `## [version]` in a Keep a Changelog file, or null when there is none. */
export function changelogSection(markdown, version) {
  const lines = markdown.split(/\r?\n/);
  const heading = new RegExp(`^##\\s+\\[?v?${escapeRe(version)}\\]?(\\s|$)`);
  const start = lines.findIndex((l) => heading.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end).join("\n").trim();
  return body || null;
}

/** Marks where the release notes end; the launcher shows only what comes before it. */
export const NOTES_END = "<!-- vesper:notes-end -->";

export function releaseBody(notes) {
  return `${notes}

${NOTES_END}

---

**Already on Vesper 0.2 or later?** It updates itself: Settings → About → Update.

**Two editions:** files named \`Vesper_…\` are the full app; \`Vesper.Lite_…\` is **Vesper Lite**, a lighter edition for low-end PCs with only the essentials. Both share the same instances.

Download for your platform below or from the website: https://vicstyless.github.io/Vesper/

**Windows:** \`-setup.exe\` or \`.msi\` · **macOS (Intel & Apple Silicon):** \`.dmg\` · **Linux:** \`.AppImage\`, \`.deb\`, \`.rpm\`

Builds are not code-signed yet: Windows SmartScreen may ask you to confirm (More info → Run anyway); on macOS, right-click the app → Open the first time. The \`.sig\` files and \`latest.json\` are for the built-in updater.
`;
}

/** The version declared in package.json, tauri.conf.json and the Cargo workspace. */
export function readVersions(root) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  const tauri = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8")).version;
  const cargoToml = readFileSync(join(root, "Cargo.toml"), "utf8");
  const ws = cargoToml.slice(cargoToml.indexOf("[workspace.package]"));
  const cargo = /^version\s*=\s*"([^"]+)"/m.exec(ws)?.[1] ?? null;
  return { "package.json": pkg, "src-tauri/tauri.conf.json": tauri, "Cargo.toml": cargo };
}

/** Which updater targets each release file serves (see tauri-plugin-updater's target lookup). */
export const UPDATER_FILES = [
  { pattern: /_amd64\.AppImage$/, targets: ["linux-x86_64", "linux-x86_64-appimage"] },
  { pattern: /_amd64\.deb$/, targets: ["linux-x86_64-deb"] },
  { pattern: /\.x86_64\.rpm$/, targets: ["linux-x86_64-rpm"] },
  { pattern: /_x64-setup\.exe$/, targets: ["windows-x86_64", "windows-x86_64-nsis"] },
  { pattern: /_x64_[A-Za-z-]+\.msi$/, targets: ["windows-x86_64-msi"] },
  { pattern: /_universal\.app\.tar\.gz$/, targets: ["darwin-x86_64", "darwin-aarch64", "darwin-x86_64-app", "darwin-aarch64-app"] },
];

/** Every release must serve all of these before it is published. */
export const REQUIRED_TARGETS = UPDATER_FILES.flatMap((f) => f.targets);

export const isUpdaterFile = (name) => UPDATER_FILES.some((f) => f.pattern.test(name));

/**
 * Each edition updates from its own manifest, so Vesper Lite never installs the full app and
 * the other way round. Lite files are named after its product name, "Vesper Lite" (GitHub may
 * show the space as a dot).
 */
export const EDITIONS = { full: "latest.json", lite: "latest-lite.json" };
export const editionOf = (name) => (/^Vesper[ ._-]?Lite[_-]/i.test(name) ? "lite" : "full");

/**
 * Build latest.json from a release's file names and the contents of their .sig files.
 * Returns the manifest and a list of problems; publish only when there are none.
 */
export function buildManifest({ version, notes, pubDate, repo, tag, assets, signatures, edition = "full" }) {
  const platforms = {};
  const problems = [];
  const label = edition === "full" ? "" : ` (${edition})`;
  for (const name of assets) {
    const rule = UPDATER_FILES.find((f) => f.pattern.test(name));
    if (!rule || editionOf(name) !== edition) continue;
    if (!name.includes(`_${version}_`) && !name.includes(`-${version}-`)) {
      problems.push(`${name} is not version ${version}`);
      continue;
    }
    const signature = signatures[`${name}.sig`]?.trim();
    if (!signature) {
      problems.push(`${name} has no signature`);
      continue;
    }
    const url = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
    for (const target of rule.targets) {
      if (platforms[target]) problems.push(`more than one file for ${target}${label}`);
      else platforms[target] = { signature, url };
    }
  }
  for (const target of REQUIRED_TARGETS) if (!platforms[target]) problems.push(`no package for ${target}${label}`);
  return { manifest: { version, notes, pub_date: pubDate, platforms }, problems };
}

const b64 = (s) => Buffer.from(s.trim(), "base64");

function minisignLines(encoded, what) {
  const text = b64(encoded).toString("utf8");
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  if (!lines[0]?.startsWith("untrusted comment:")) throw new Error(`${what} is not in minisign format`);
  return lines;
}

/**
 * Check a Tauri updater signature (base64 of a minisign signature file) against a public key
 * (base64 of a minisign public key file), the way the updater does, including the version
 * bound into the trusted comment.
 */
export function verifyMinisign(pubkeyB64, data, signatureB64, version) {
  try {
    const keyRaw = b64(minisignLines(pubkeyB64, "public key")[1]);
    if (keyRaw.length !== 42 || keyRaw.subarray(0, 2).toString() !== "Ed") throw new Error("unsupported public key");
    const keyId = keyRaw.subarray(2, 10);
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: keyRaw.subarray(10).toString("base64url") }, format: "jwk" });

    const lines = minisignLines(signatureB64, "signature");
    const sigRaw = b64(lines[1]);
    const trusted = lines[2]?.startsWith("trusted comment: ") ? lines[2].slice("trusted comment: ".length) : null;
    const globalSig = lines[3] ? b64(lines[3]) : null;
    if (sigRaw.length !== 74 || trusted === null || globalSig?.length !== 64) throw new Error("malformed signature");
    const alg = sigRaw.subarray(0, 2).toString();
    if (!sigRaw.subarray(2, 10).equals(keyId)) throw new Error("signed with a different key");
    const sig = sigRaw.subarray(10);
    const message = alg === "ED" ? createHash("blake2b512").update(data).digest() : alg === "Ed" ? data : null;
    if (!message) throw new Error(`unknown signature algorithm ${alg}`);
    if (!verify(null, message, key, sig)) throw new Error("signature does not match the file");
    if (!verify(null, Buffer.concat([sig, Buffer.from(trusted, "utf8")]), key, globalSig)) throw new Error("trusted comment was altered");
    const signedVersion = trusted.split("\t").find((f) => f.startsWith("version:"))?.slice("version:".length);
    if (version && signedVersion?.replace(/^v/, "") !== version) throw new Error(`signed for version ${signedVersion ?? "(none)"}, expected ${version}`);
    return { ok: true, trusted };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
