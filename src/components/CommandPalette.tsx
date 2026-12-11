import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, Play, FolderOpen, Archive, Palette, Compass, Download, Plus, Settings, Wrench, Server, Zap } from "lucide-react";
import { useApp } from "../store/app";
import { routeAvailable } from "../lib/edition";
import { go, type Route } from "../store/nav";
import { NAV_ITEMS } from "../store/prefs";
import { useT } from "../i18n";
import { fuzzyScore } from "../lib/format";
import { api, errorMessage } from "../lib/ipc";
import { BUILTIN_THEMES } from "../theme/builtins";
import { NAV_META } from "./Shell";
import { InstanceIcon } from "./InstanceIcon";

interface Item { id: string; group: string; label: string; keywords: string; icon: ReactNode; hint?: string; run: () => void; boost?: number }

const LOADERS = ["fabric", "forge", "quilt", "neoforge"];
const KINDS: Record<string, string> = { mod: "mod", mods: "mod", modpack: "modpack", modpacks: "modpack", shader: "shader", shaders: "shader", resourcepack: "resourcepack", resourcepacks: "resourcepack", texture: "resourcepack", textures: "resourcepack", datapack: "datapack", datapacks: "datapack", plugin: "plugin", plugins: "plugin" };

export function CommandPalette() {
  const t = useT();
  const open = useApp((s) => s.paletteOpen);
  const set = useApp((s) => s.set);
  const instances = useApp((s) => s.instances);
  const userThemes = useApp((s) => s.userThemes);
  const servers = useServersCache(open);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
    }
  }, [open]);

  const close = () => set({ paletteOpen: false });
  const toast = useApp.getState().toast;

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const nav = (r: Route) => () => { go(r); close(); };
    for (const n of NAV_ITEMS.filter(routeAvailable)) {
      const Icon = NAV_META[n].icon;
      out.push({ id: `nav-${n}`, group: t("palette.group.pages"), label: t(`nav.${n}`), keywords: `${n} ${t(`nav.${n}`)} open go`, icon: <Icon size={16} />, run: nav({ name: n } as Route) });
    }
    const actions: [string, string, ReactNode, () => void][] = [
      ["new-instance", t("palette.action.newInstance"), <Plus size={16} />, () => { close(); set({ createOpen: true }); }],
      ["theme-editor", t("palette.action.themeEditor"), <Palette size={16} />, nav({ name: "themes", edit: "new" })],
      ["failed-downloads", t("palette.action.failedDownloads"), <Download size={16} />, nav({ name: "downloads", filter: "failed" })],
      ["find-mods", t("palette.action.findMods"), <Compass size={16} />, nav({ name: "discover", kind: "mod" })],
      ["find-modpacks", t("palette.action.findModpacks"), <Compass size={16} />, nav({ name: "discover", kind: "modpack" })],
      ["java", t("palette.action.java"), <Zap size={16} />, nav({ name: "java" })],
      ["cleanup", t("palette.action.cleanup"), <Wrench size={16} />, nav({ name: "tools", tool: "cleanup" })],
      ["add-server", t("palette.action.addServer"), <Server size={16} />, nav({ name: "servers" })],
      ["accounts", t("palette.action.addAccount"), <Settings size={16} />, () => { close(); set({ loginOpen: true }); }],
      ["update upgrade version", t("palette.action.updateVesper"), <Download size={16} />, nav({ name: "settings", section: "about" })],
    ];
    const pageOf: Record<string, string> = { "theme-editor": "themes", cleanup: "tools", "add-server": "servers" };
    for (const [id, label, icon, run] of actions) if (routeAvailable(pageOf[id] ?? "home")) out.push({ id, group: t("palette.group.actions"), label, keywords: `${label} ${id}`, icon, run });
    for (const i of instances) {
      out.push({ id: `play-${i.id}`, group: t("palette.group.instances"), label: t("palette.launch", { name: i.name }), keywords: `launch play start run jugar iniciar ${i.name} ${i.minecraft} ${i.loader}`, icon: <Play size={16} />, run: () => { close(); void useApp.getState().launch(i.id); }, hint: `${i.minecraft} · ${i.loader}` });
      out.push({ id: `open-${i.id}`, group: t("palette.group.instances"), label: t("palette.openInstance", { name: i.name }), keywords: `open ${i.name} abrir`, icon: <InstanceIcon icon={i.icon} id={i.id} size="sm" />, run: nav({ name: "instance", id: i.id }) });
      out.push({
        id: `backup-${i.id}`, group: t("palette.group.instances"), label: t("palette.backup", { name: i.name }), keywords: `backup snapshot create instance respaldo copia ${i.name}`, icon: <Archive size={16} />,
        run: () => {
          close();
          api.snapshotCreate(i.id, t("palette.backupLabel"), false).catch((e) => toast({ level: "error", title: t("snapshots.failed"), body: errorMessage(e) }));
        },
      });
      out.push({ id: `folder-${i.id}`, group: t("palette.group.instances"), label: t("palette.openFolder", { name: i.name }), keywords: `folder files carpeta ${i.name}`, icon: <FolderOpen size={16} />, run: () => { close(); void api.openFolder("instance", i.id); } });
    }
    for (const th of [...BUILTIN_THEMES, ...userThemes]) {
      out.push({ id: `theme-${th.id}`, group: t("palette.group.themes"), label: t("palette.applyTheme", { name: th.name }), keywords: `theme tema apply ${th.name}`, icon: <Palette size={16} />, run: () => { useApp.getState().setPrefs({ themeId: th.id }); close(); } });
    }
    for (const s of routeAvailable("servers") ? servers : []) {
      out.push({ id: `srv-${s.id}`, group: t("palette.group.servers"), label: s.name, keywords: `server servidor ${s.name} ${s.address}`, icon: <Server size={16} />, hint: s.address, run: nav({ name: "servers" }) });
    }
    for (const sec of ["general", "accounts", "java", "downloads", "content", "appearance", "shortcuts", "accessibility", "data"]) {
      out.push({ id: `settings-${sec}`, group: t("palette.group.settings"), label: t(`settings.section.${sec}`), keywords: `settings ajustes ${sec} ${t(`settings.section.${sec}`)}`, icon: <Settings size={16} />, run: nav({ name: "settings", section: sec }) });
    }
    for (const tool of !routeAvailable("tools") ? [] : ["versions", "size", "java", "logs", "packs", "screenshots", "backups", "uuid", "json", "config", "serverlist", "colors", "cleanup", "crashlog"]) {
      out.push({ id: `tool-${tool}`, group: t("palette.group.tools"), label: t(`tools.${tool}.title`), keywords: `tool herramienta ${tool} ${t(`tools.${tool}.title`)}`, icon: <Wrench size={16} />, run: nav({ name: "tools", tool }) });
    }
    return out;
  }, [instances, userThemes, servers, t]);

  const results = useMemo(() => {
    const query = q.trim();
    const dynamic: Item[] = [];
    // Natural-language intents.
    const m = /^(find|search|buscar|busca)\s+(.*)$/i.exec(query);
    if (m) {
      const words = m[2].toLowerCase().split(/\s+/).filter(Boolean);
      const loader = words.find((w) => LOADERS.includes(w));
      const kindWord = words.find((w) => w in KINDS);
      const rest = words.filter((w) => w !== loader && w !== kindWord).join(" ");
      dynamic.push({
        id: "nl-find", group: t("palette.group.suggested"), boost: 1000,
        label: t("palette.findIntent", { kind: t(`discover.kind.${kindWord ? KINDS[kindWord] : "mod"}`), loader: loader ?? "", query: rest }),
        keywords: query, icon: <Compass size={16} />,
        run: () => { go({ name: "discover", kind: kindWord ? KINDS[kindWord] : "mod", loader, query: rest }); close(); },
      });
    }
    const lm = /^(launch|play|start|run|jugar|iniciar|lanzar)\s+(?:my\s+|mi\s+)?(.*?)(?:\s+instance|\s+instancia)?$/i.exec(query);
    if (lm && lm[2]) {
      const best = instances.map((i) => ({ i, s: fuzzyScore(lm[2], i.name) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0];
      if (best) dynamic.push({ id: "nl-launch", group: t("palette.group.suggested"), boost: 1000, label: t("palette.launch", { name: best.i.name }), keywords: query, icon: <Play size={16} />, run: () => { close(); void useApp.getState().launch(best.i.id); } });
    }
    const scored = items
      .map((it) => ({ it, s: Math.max(fuzzyScore(query, it.label) * 1.2, fuzzyScore(query, it.keywords)) + (it.boost ?? 0) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, query ? 40 : 24)
      .map((x) => x.it);
    if (query.length >= 2 && !m) {
      dynamic.push({ id: "search-mr", group: t("palette.group.suggested"), label: t("palette.searchModrinth", { query }), keywords: query, icon: <Search size={16} />, run: () => { go({ name: "discover", query }); close(); } });
    }
    return [...dynamic, ...scored];
  }, [q, items, instances, t]);

  useEffect(() => {
    listRef.current?.querySelector(".palette-item.active")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!open) return null;
  let lastGroup = "";
  return (
    <div className="palette" onMouseDown={(e) => e.target === e.currentTarget && close()} role="dialog" aria-modal="true" aria-label={t("palette.open")}>
      <div className="palette-box">
        <div className="palette-input">
          <Search size={18} />
          <input
            autoFocus
            value={q}
            placeholder={t("palette.placeholderLong")}
            aria-label={t("palette.placeholderLong")}
            aria-controls="palette-list"
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") results[sel]?.run();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" id="palette-list" ref={listRef} role="listbox">
          {results.length === 0 && <div className="empty small">{t("palette.noResults")}</div>}
          {results.map((r, idx) => {
            const header = r.group !== lastGroup ? <div className="palette-group">{r.group}</div> : null;
            lastGroup = r.group;
            return (
              <div key={r.id}>
                {header}
                <div className={`palette-item ${idx === sel ? "active" : ""}`} role="option" aria-selected={idx === sel} onMouseMove={() => setSel(idx)} onClick={() => r.run()}>
                  {r.icon}
                  <span className="ellipsis">{r.label}</span>
                  {r.hint && <span className="hint small">{r.hint}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function useServersCache(open: boolean) {
  const [servers, setServers] = useState<{ id: string; name: string; address: string }[]>([]);
  useEffect(() => {
    if (open) void api.servers().then(setServers).catch(() => setServers([]));
  }, [open]);
  return servers;
}
