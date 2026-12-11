#!/usr/bin/env node
// Last step of the release workflow. Every updater package of the draft release is checked
// against the public key compiled into the app and against its version; only then is
// latest.json written and the release made public, so users never see a release that is
// incomplete or that the updater would reject.
// Usage: GH_TOKEN=... node scripts/release/publish.mjs <owner/repo> <release-id> [--dry-run] [--skip-platform=darwin]
// --skip-platform publishes without that platform's packages (when its build couldn't run);
// everything that is present is still verified.
import { readFileSync } from "node:fs";
import { buildManifest, changelogSection, EDITIONS, isUpdaterFile, verifyMinisign } from "./lib.mjs";

const [repo, releaseId, ...flags] = process.argv.slice(2);
const dryRun = flags.includes("--dry-run");
const skipped = flags.filter((f) => f.startsWith("--skip-platform=")).map((f) => f.slice("--skip-platform=".length));
const token = process.env.GH_TOKEN;
const fail = (msg) => {
  console.error(`::error::${msg.replaceAll("\n", "%0A")}`);
  process.exit(1);
};
if (!repo || !releaseId || !token) fail("usage: GH_TOKEN=... publish.mjs <owner/repo> <release-id> [--dry-run]");

const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
async function gh(path, init = {}) {
  const url = path.startsWith("https://") ? path : `https://api.github.com/${path}`;
  const res = await fetch(url, { ...init, headers: { ...headers, ...init.headers } });
  if (!res.ok) fail(`${init.method ?? "GET"} ${url}: HTTP ${res.status} ${await res.text()}`);
  return res;
}
const download = async (asset) =>
  Buffer.from(await (await gh(`repos/${repo}/releases/assets/${asset.id}`, { headers: { Accept: "application/octet-stream" } })).arrayBuffer());

const release = await (await gh(`repos/${repo}/releases/${releaseId}`)).json();
if (!release.draft) fail(`${release.tag_name} is already public`);
const tag = release.tag_name;
const version = tag.replace(/^v/, "");
const assets = await (await gh(`repos/${repo}/releases/${releaseId}/assets?per_page=100`)).json();

const signatures = {};
for (const a of assets.filter((a) => a.name.endsWith(".sig"))) signatures[a.name] = (await download(a)).toString("utf8").trim();

const notes = changelogSection(readFileSync("CHANGELOG.md", "utf8"), version) ?? "";
const pubDate = new Date().toISOString();
const problems = [];
const manifests = {};
for (const [edition, file] of Object.entries(EDITIONS)) {
  const built = buildManifest({ version, notes, pubDate, repo, tag, assets: assets.map((a) => a.name), signatures, edition });
  manifests[file] = built.manifest;
  problems.push(...built.problems.filter((p) => !skipped.some((s) => p.startsWith(`no package for ${s}-`))));
}

const pubkey = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).plugins.updater.pubkey;
for (const a of assets.filter((a) => isUpdaterFile(a.name) && signatures[`${a.name}.sig`])) {
  const result = verifyMinisign(pubkey, await download(a), signatures[`${a.name}.sig`], version);
  if (result.ok) console.log(`verified ${a.name} (${(a.size / 1048576).toFixed(1)} MB)`);
  else problems.push(`${a.name}: ${result.error}`);
}
if (problems.length) fail(`not publishing ${tag}:\n${problems.join("\n")}`);

if (dryRun) {
  console.log(JSON.stringify(manifests, null, 2));
  process.exit(0);
}
for (const [file, manifest] of Object.entries(manifests)) {
  for (const old of assets.filter((a) => a.name === file)) await gh(`repos/${repo}/releases/assets/${old.id}`, { method: "DELETE" });
  await gh(`https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${file}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(manifest, null, 2),
  });
  console.log(`${file}: updates for ${Object.keys(manifest.platforms).join(", ")}`);
}
await gh(`repos/${repo}/releases/${releaseId}`, { method: "PATCH", body: JSON.stringify({ draft: false, make_latest: "true" }) });
console.log(`published ${tag}`);
