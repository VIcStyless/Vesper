#!/usr/bin/env node
// First step of the release workflow: checks that the tag matches the version in every
// manifest and that CHANGELOG.md describes it, then writes the release body.
// Usage: node scripts/release/prepare.mjs v1.2.3 [body-file]   (prints version=1.2.3)
import { readFileSync, writeFileSync } from "node:fs";
import { changelogSection, readVersions, releaseBody } from "./lib.mjs";

const [tag, bodyFile = "release-body.md"] = process.argv.slice(2);
const fail = (msg) => {
  console.error(`::error::${msg}`);
  process.exit(1);
};
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) fail(`"${tag}" is not a release tag like v1.2.3`);
const version = tag.slice(1);

const versions = readVersions(process.cwd());
const wrong = Object.entries(versions).filter(([, v]) => v !== version);
if (wrong.length) fail(`tag ${tag} does not match ${wrong.map(([f, v]) => `${f} (${v})`).join(", ")}; run pnpm release:bump ${version}`);

const notes = changelogSection(readFileSync("CHANGELOG.md", "utf8"), version);
if (!notes) fail(`CHANGELOG.md has no "## [${version}]" section`);
if (/^\s*-\s*$/m.test(notes)) fail(`the CHANGELOG.md section for ${version} still has an empty bullet`);
writeFileSync(bodyFile, releaseBody(notes));
console.log(`version=${version}`);
