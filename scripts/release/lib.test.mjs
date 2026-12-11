import { describe, expect, it } from "vitest";
import { buildManifest, changelogSection, editionOf, REQUIRED_TARGETS, releaseBody, NOTES_END, verifyMinisign } from "./lib.mjs";

// A throwaway key pair made with `tauri signer generate`; the payload was signed with
// `tauri signer sign --app-version 1.2.3`.
const PUBKEY = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEU5MTFBQUQ2MDhCQ0IzQjcKUldTM3M3d0kxcW9SNmZXeVdkU0RFQ1RTaWEybWRsZzV6SG8wZXZ1eWplamZuc3hnV0ZtNkk5Rm8K";
const SIGNATURE = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTM3M3d0kxcW9SNlZqeHJCVTgxVVNVTUFYL01KME9iNVVvbFRpWGk4WFdYZTd5SzJvMDZ0eElSZ1VvdDdOQjhQNGRQK0tsZEJJRVl0MWRwdUtQTjlrYnlXMjl1Mm9SNEE4PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2OTY5MDM4CWZpbGU6cGF5bG9hZC50eHQJdmVyc2lvbjoxLjIuMwppa3VqblpjNWF2TStWdVpsVXNSZW0xWDdhaDlGazg5czNWSTFscEp1OUUyN0JkQ0lQMUNVQ0xQZmxQUGw1eVRFOVB3K3lTa3RYamM1K0tnbE02TDhEdz09Cg==";
const PAYLOAD = Buffer.from("Vesper updater test payload\n");

describe("verifyMinisign", () => {
  it("accepts a valid signature bound to the version", () => {
    const r = verifyMinisign(PUBKEY, PAYLOAD, SIGNATURE, "1.2.3");
    expect(r).toMatchObject({ ok: true });
  });
  it("rejects a modified file", () => {
    expect(verifyMinisign(PUBKEY, Buffer.from("Vesper updater test payload!\n"), SIGNATURE, "1.2.3")).toMatchObject({ ok: false, error: "signature does not match the file" });
  });
  it("rejects a signature made for another version", () => {
    expect(verifyMinisign(PUBKEY, PAYLOAD, SIGNATURE, "1.2.4").ok).toBe(false);
  });
  it("rejects an altered trusted comment", () => {
    const text = Buffer.from(SIGNATURE, "base64").toString().replace("version:1.2.3", "version:9.9.9");
    expect(verifyMinisign(PUBKEY, PAYLOAD, Buffer.from(text).toString("base64"), "9.9.9")).toMatchObject({ ok: false, error: "trusted comment was altered" });
  });
  it("rejects another key", () => {
    const other = Buffer.from("untrusted comment: minisign public key: 3F430DE11FF3AE85\nRWSFrvMf4Q1DPzOq+fP1AqV3k32UFiO89rxZ0logLylPpSBsCJ1LlyJn\n").toString("base64");
    expect(verifyMinisign(other, PAYLOAD, SIGNATURE, "1.2.3")).toMatchObject({ ok: false, error: "signed with a different key" });
  });
});

describe("changelogSection", () => {
  const md = "# Changelog\n\n## [0.2.0] - 2026-12-11\n\n### Added\n- Updates\n\n## [0.1.0] - 2026-12-10\n\n- First\n";
  it("extracts one version", () => {
    expect(changelogSection(md, "0.2.0")).toBe("### Added\n- Updates");
    expect(changelogSection(md, "0.1.0")).toBe("- First");
  });
  it("returns null for a missing version", () => expect(changelogSection(md, "0.3.0")).toBeNull());
  it("does not match a version prefix", () => expect(changelogSection(md, "0.2")).toBeNull());
  it("keeps the notes before the marker", () => expect(releaseBody("notes").startsWith(`notes\n\n${NOTES_END}`)).toBe(true));
});

describe("buildManifest", () => {
  const files = ["Vesper_0.2.0_amd64.AppImage", "Vesper_0.2.0_amd64.deb", "Vesper-0.2.0-1.x86_64.rpm", "Vesper_0.2.0_x64-setup.exe", "Vesper_0.2.0_x64_en-US.msi", "Vesper_0.2.0_universal.app.tar.gz"];
  const signatures = Object.fromEntries(files.map((f) => [`${f}.sig`, `sig-of-${f}\n`]));
  const input = { version: "0.2.0", notes: "n", pubDate: "2026-12-11T00:00:00.000Z", repo: "VIcStyless/Vesper", tag: "v0.2.0", signatures };

  it("serves every target", () => {
    const { manifest, problems } = buildManifest({ ...input, assets: [...files, ...files.map((f) => `${f}.sig`), "Vesper_0.2.0_universal.dmg"] });
    expect(problems).toEqual([]);
    expect(Object.keys(manifest.platforms).sort()).toEqual([...REQUIRED_TARGETS].sort());
    expect(manifest.platforms["darwin-aarch64"]).toEqual({ signature: "sig-of-Vesper_0.2.0_universal.app.tar.gz", url: "https://github.com/VIcStyless/Vesper/releases/download/v0.2.0/Vesper_0.2.0_universal.app.tar.gz" });
    expect(manifest.platforms["windows-x86_64"].url.endsWith("_x64-setup.exe")).toBe(true);
    expect(manifest.platforms["linux-x86_64"].url.endsWith(".AppImage")).toBe(true);
  });
  it("reports missing packages and signatures", () => {
    const { problems } = buildManifest({ ...input, assets: files.slice(1), signatures: { ...signatures, "Vesper_0.2.0_amd64.deb.sig": "" } });
    expect(problems).toContain("Vesper_0.2.0_amd64.deb has no signature");
    expect(problems).toContain("no package for linux-x86_64");
  });
  it("keeps the editions apart", () => {
    const lite = files.map((f) => f.replace(/^Vesper/, "Vesper.Lite"));
    const sigs = { ...signatures, ...Object.fromEntries(lite.map((f) => [`${f}.sig`, `sig-of-${f}`])) };
    const all = [...files, ...lite];
    const full = buildManifest({ ...input, signatures: sigs, assets: all });
    const l = buildManifest({ ...input, signatures: sigs, assets: all, edition: "lite" });
    expect(full.problems).toEqual([]);
    expect(l.problems).toEqual([]);
    expect(Object.values(full.manifest.platforms).every((p) => !p.url.includes("Lite"))).toBe(true);
    expect(Object.values(l.manifest.platforms).every((p) => p.url.includes("Vesper.Lite_") || p.url.includes("Vesper.Lite-"))).toBe(true);
    // A release without Lite files must not publish.
    expect(buildManifest({ ...input, assets: files, edition: "lite" }).problems).toContain("no package for linux-x86_64 (lite)");
  });
  it("tells the editions apart by file name", () => {
    expect(editionOf("Vesper_0.3.0_amd64.AppImage")).toBe("full");
    expect(editionOf("Vesper-0.3.0-1.x86_64.rpm")).toBe("full");
    expect(editionOf("Vesper.Lite_0.3.0_amd64.AppImage")).toBe("lite");
    expect(editionOf("Vesper Lite_0.3.0_x64-setup.exe")).toBe("lite");
    expect(editionOf("Vesper.Lite-0.3.0-1.x86_64.rpm")).toBe("lite");
  });
  it("rejects files from another version", () => {
    const { problems } = buildManifest({ ...input, assets: ["Vesper_0.1.0_amd64.AppImage"] });
    expect(problems).toContain("Vesper_0.1.0_amd64.AppImage is not version 0.2.0");
  });
});
