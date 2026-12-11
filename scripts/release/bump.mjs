#!/usr/bin/env node
// Set the app version everywhere it is declared and start its CHANGELOG section.
// Usage: pnpm release:bump 1.2.3
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const version = process.argv[2]?.replace(/^v/, "");
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("usage: pnpm release:bump <major.minor.patch>");
  process.exit(1);
}
const edit = (file, fn) => {
  const before = readFileSync(file, "utf8");
  const after = fn(before);
  if (after === before) return;
  writeFileSync(file, after);
  console.log(`updated ${file}`);
};
edit("package.json", (s) => s.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`));
edit("src-tauri/tauri.conf.json", (s) => s.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`));
edit("Cargo.toml", (s) => s.replace(/(\[workspace\.package\][^[]*?\nversion\s*=\s*")[^"]+(")/, `$1${version}$2`));
edit("CHANGELOG.md", (s) =>
  s.includes(`## [${version}]`) ? s : s.replace(/^(# Changelog\n(?:.*\n)*?)(?=## \[)/m, `$1## [${version}] - ${new Date().toISOString().slice(0, 10)}\n\n### Added\n\n- \n\n`),
);
execFileSync("cargo", ["update", "--workspace", "--offline"], { stdio: "inherit" });
console.log(`\nNext: describe the release in CHANGELOG.md, commit, then:\n  git tag -a v${version} -m "Vesper ${version}" && git push origin main v${version}`);
