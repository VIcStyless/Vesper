import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import en from "./en";
import es from "./es";
import { translate } from "./index";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|ts)$/.test(f) && !f.endsWith(".test.ts") ? [p] : [];
  });
}

const has = (d: Record<string, string>, k: string) => k in d || `${k}.other` in d;

const DYNAMIC: Record<string, string[]> = {
  "analyzer.category": ["duplicate", "missing-dependency", "version", "loader", "incompatible", "unknown", "known-conflict", "performance", "config"],
  "automation.action": ["snapshot", "notify", "checkUpdates", "analyze", "organizeScreenshots", "cleanupScan", "launch", "checkMinecraft", "identifyContent"],
  "automation.condition": ["instance", "loader", "tag", "group", "minecraft"],
  "automation.param": ["label", "instance", "worlds", "title", "body"],
  "automation.template": ["0", "1", "2", "3", "4", "5"],
  "automation.trigger": ["beforeLaunch", "exited", "crashed", "beforeUpdate", "launcherStarted", "schedule", "manual"],
  "content.filter": ["all", "enabled", "disabled", "untracked"],
  "diagnostics.confidence": ["high", "medium", "low"],
  "discover.kind": ["mod", "modpack", "resourcepack", "shader", "datapack", "plugin", "world"],
  "discover.sort": ["relevance", "downloads", "follows", "newest", "updated"],
  "downloads.filter": ["all", "active", "completed", "failed", "cancelled"],
  "downloads.state": ["queued", "running", "completed", "failed", "cancelled"],
  "fx.style": ["stars", "fireflies", "snow", "embers", "petals", "bubbles", "pixels"],
  "xp.studio": ["name", "desc"],
  "xp.nexus": ["name", "desc"],
  "xp.command": ["name", "desc"],
  "xp.atelier": ["name", "desc"],
  "xp.voxel": ["name", "desc"],
  "xp.classic": ["name", "desc"],
  instance: ["includeWorlds", "includeScreenshots", "includeLogs"],
  "library.groupBy": ["none", "group", "loader", "version"],
  "library.sort": ["lastPlayed", "name", "playtime", "created"],
  loader: ["vanilla", "fabric", "quilt", "forge", "neoforge"],
  nav: ["home", "library", "discover", "servers", "downloads", "diagnostics", "performance", "java", "automation", "studio", "tools", "community", "themes", "extensions", "accounts", "settings"],
  "nav.group": ["play", "manage", "personalize", "system"],
  "notifications.filter": ["all", "unread", "download", "update", "backup", "crash", "automation"],
  "perf.profile": ["balanced", "low-end", "high-fps", "modded", "shaders", "max-quality", "balanced.desc", "low-end.desc", "high-fps.desc", "modded.desc", "shaders.desc", "max-quality.desc"],
  "perf.severity": ["error", "warning", "info"],
  "project.channel": ["release", "beta", "alpha"],
  "project.dep": ["required", "optional", "incompatible", "embedded"],
  "settings.after": ["keep", "minimize", "close"],
  "settings.notify": ["download", "update", "backup", "crash", "automation", "content", "launcher"],
  "settings.open": ["data", "backups", "logs", "trash"],
  "settings.section": ["general", "accounts", "java", "downloads", "content", "appearance", "notifications", "shortcuts", "accessibility", "data", "about"],
  shortcuts: ["palette", "home", "library", "discover", "servers", "downloads", "settings", "playLast", "newInstance", "notifications", "toggleSidebar", "back"],
  "snapshots.kind": ["manual", "auto", "pre-update", "scheduled", "pre-restore"],
  "studio.diff": ["added", "removed", "changed"],
  "themes.bg": ["none", "aurora", "image", "video"],
  "themes.density": ["compact", "comfortable", "spacious"],
  "themes.font": ["system", "inter", "roboto", "noto", "ubuntu", "fira", "jetbrains", "serif", "rounded"],
  "themes.group": ["base", "text", "brand", "status", "elements", "shape", "typography", "effects", "background"],
  "themes.shadow": ["none", "soft", "medium", "strong"],
  "themes.token": ["bg", "bgElevated", "surface", "surfaceHover", "border", "text", "textMuted", "textFaint", "primary", "primaryText", "secondary", "accent", "success", "warning", "danger", "sidebarBg", "sidebarText", "titlebarBg", "cardBg", "inputBg", "playFrom", "playTo"],
  tools: ["versions", "size", "java", "logs", "packs", "shaders", "screenshots", "backups", "uuid", "json", "config", "serverlist", "colors", "cleanup", "crashlog"].flatMap((x) => [`${x}.title`, `${x}.desc`]),
  "update.blocked": ["unsupportedInstall", "translocated", "noPackage"],
  "update.busy": ["closeGame", "waitDownloads"],
  "update.footer": ["unsupportedInstall", "translocated", "noPackage"],
  "update.kind": ["appimage", "deb", "rpm", "nsis", "msi", "app"],
  "tools.cleanup.item": ["natives", "installers", "trash", "old-logs"],
  "version.type": ["release", "snapshot", "old_beta", "old_alpha"],
  widget: ["hero", "recent", "favorites", "playtime", "news", "featured", "recentContent", "downloads", "java", "launcher", "account", "quickSettings", "system", "servers", "crashes"].flatMap((x) => [x, `${x}.desc`]),
  "worlds.mode": ["all", "survival", "creative", "adventure", "spectator", "hardcore"],
};

describe("i18n", () => {
  const files = walk(join(__dirname, ".."));
  const used = new Set<string>();
  for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/\bt\("([a-zA-Z0-9_.-]+)"/g)) used.add(m[1]);

  it("has an English string for every static key used in the UI", () => {
    const missing = [...used].filter((k) => !has(en, k));
    expect(missing).toEqual([]);
  });

  it("covers every dynamic key family", () => {
    const missing = Object.entries(DYNAMIC).flatMap(([p, ks]) => ks.map((k) => `${p}.${k}`)).filter((k) => !has(en, k));
    expect(missing).toEqual([]);
  });

  it("Spanish has exactly the same keys as English", () => {
    expect(Object.keys(es).filter((k) => !(k in en))).toEqual([]);
    expect(Object.keys(en).filter((k) => !(k in es))).toEqual([]);
  });

  it("keeps placeholders consistent across languages", () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    const bad = Object.keys(en).filter((k) => k in es && vars(en[k]) !== vars(es[k]) && !k.endsWith(".one"));
    expect(bad).toEqual([]);
  });

  it("interpolates and pluralizes", () => {
    expect(translate("en", "library.subtitle", { count: 1 })).toBe("1 instance");
    expect(translate("en", "library.subtitle", { count: 3 })).toBe("3 instances");
    expect(translate("es", "home.morning", { name: "Alex" })).toContain("Alex");
  });
});
