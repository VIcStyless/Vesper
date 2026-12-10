import { Fragment, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  GitCompare, HardDrive, Coffee, ScrollText, FileCheck2, Sparkles, Images, Archive, Fingerprint, Braces, FileCog, Server, Palette, Trash2,
  FileSearch, ChevronRight, ChevronDown, Save, FolderOpen, Folder, FileText, Newspaper,
} from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type * as T from "../lib/types";
import { bytes, dateTime } from "../lib/format";
import { Button, Card, Empty, PageHeader, Spinner, Badge, Callout, SearchInput, IconButton } from "../components/ui";
import { useVersions } from "../components/Dialogs";
import { Markdown } from "../components/Markdown";
import { LogViewer } from "./Instance/Logs";
import { FindingCard } from "./Diagnostics";

const InstServers = lazy(() => import("./Instance/InstServers"));

const TOOLS: { id: string; icon: ReactNode }[] = [
  { id: "versions", icon: <GitCompare size={20} /> }, { id: "size", icon: <HardDrive size={20} /> }, { id: "java", icon: <Coffee size={20} /> },
  { id: "logs", icon: <ScrollText size={20} /> }, { id: "packs", icon: <FileCheck2 size={20} /> }, { id: "shaders", icon: <Sparkles size={20} /> },
  { id: "screenshots", icon: <Images size={20} /> }, { id: "backups", icon: <Archive size={20} /> }, { id: "uuid", icon: <Fingerprint size={20} /> },
  { id: "json", icon: <Braces size={20} /> }, { id: "config", icon: <FileCog size={20} /> }, { id: "serverlist", icon: <Server size={20} /> },
  { id: "colors", icon: <Palette size={20} /> }, { id: "cleanup", icon: <Trash2 size={20} /> }, { id: "crashlog", icon: <FileSearch size={20} /> },
];

function InstanceSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  const instances = useApp((s) => s.instances);
  useEffect(() => { if (!value && instances[0]) onChange(instances[0].id); }, [value, instances, onChange]);
  return (
    <select className="select" style={{ maxWidth: 320 }} value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("perf.instance")}>
      {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
    </select>
  );
}

export default function Tools({ tool }: { tool?: string }) {
  const t = useT();
  if (tool?.startsWith("patch:")) return <PatchNotes path={tool.slice(6)} />;
  const active = TOOLS.find((x) => x.id === tool);
  if (!active) {
    return (
      <div className="page">
        <PageHeader title={t("nav.tools")} subtitle={t("tools.subtitle")} />
        <div className="grid auto">
          {TOOLS.map((x) => (
            <Card key={x.id} onClick={() => go({ name: "tools", tool: x.id })}>
              <div className="row"><div className="thumb" style={{ color: "var(--primary)", background: "color-mix(in srgb, var(--primary) 14%, transparent)" }}>{x.icon}</div><strong className="grow">{t(`tools.${x.id}.title`)}</strong><ChevronRight size={16} /></div>
              <div className="small muted" style={{ marginTop: 8 }}>{t(`tools.${x.id}.desc`)}</div>
            </Card>
          ))}
        </div>
      </div>
    );
  }
  const body: Record<string, ReactNode> = {
    versions: <VersionCompare />, size: <SizeTool />, java: <JavaTool />, logs: <LogTool />, packs: <PackTool />, shaders: <ShaderTool />,
    screenshots: <ScreenshotTool />, backups: <BackupTool />, uuid: <UuidTool />, json: <JsonTool />, config: <ConfigTool />,
    serverlist: <ServerListTool />, colors: <ColorTool />, cleanup: <CleanupTool />, crashlog: <CrashLogTool />,
  };
  return (
    <div className="page">
      <PageHeader title={t(`tools.${active.id}.title`)} subtitle={t(`tools.${active.id}.desc`)} back={{ label: t("nav.tools"), onClick: () => go({ name: "tools" }) }} />
      {body[active.id]}
    </div>
  );
}

function VersionCompare() {
  const t = useT();
  const { versions, latest } = useVersions(true, true);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [r, setR] = useState<T.VersionComparison | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (!b && latest) setB(latest); if (!a && versions[1]) setA(versions.find((v) => v.type === "release" && v.id !== latest)?.id ?? ""); }, [latest, versions, a, b]);
  return (
    <div className="col">
      <Card className="row wrap">
        <select className="select" style={{ width: 200 }} value={a} onChange={(e) => setA(e.target.value)} aria-label="A">{versions.map((v) => <option key={v.id}>{v.id}</option>)}</select>
        <GitCompare size={18} />
        <select className="select" style={{ width: 200 }} value={b} onChange={(e) => setB(e.target.value)} aria-label="B">{versions.map((v) => <option key={v.id}>{v.id}</option>)}</select>
        <Button variant="primary" loading={busy} onClick={async () => { setBusy(true); setErr(null); try { setR(await api.versionCompare(a, b)); } catch (e) { setErr(errorMessage(e)); } setBusy(false); }}>{t("tools.versions.compare")}</Button>
      </Card>
      {err && <Callout tone="error">{err}</Callout>}
      {r && (
        <>
          <Card><table className="table"><thead><tr><th /><th>{r.a}</th><th>{r.b}</th></tr></thead><tbody>{r.fields.map(([f, x, y]) => <tr key={f}><td>{f}</td><td style={{ color: x !== y ? "var(--warning)" : undefined }}>{x}</td><td style={{ color: x !== y ? "var(--warning)" : undefined }}>{y}</td></tr>)}</tbody></table></Card>
          <div className="grid cols-3">
            <Card><h3 style={{ color: "var(--success)" }}>{t("tools.versions.added")} ({r.librariesAdded.length})</h3><div className="tiny mono" style={{ maxHeight: 300, overflow: "auto" }}>{r.librariesAdded.map((l) => <div key={l}>{l}</div>)}</div></Card>
            <Card><h3 style={{ color: "var(--danger)" }}>{t("tools.versions.removed")} ({r.librariesRemoved.length})</h3><div className="tiny mono" style={{ maxHeight: 300, overflow: "auto" }}>{r.librariesRemoved.map((l) => <div key={l}>{l}</div>)}</div></Card>
            <Card><h3 style={{ color: "var(--warning)" }}>{t("tools.versions.changed")} ({r.librariesChanged.length})</h3><div className="tiny mono" style={{ maxHeight: 300, overflow: "auto" }}>{r.librariesChanged.map(([l, x, y]) => <div key={l}>{l}: {x} → {y}</div>)}</div></Card>
          </div>
        </>
      )}
    </div>
  );
}

function SizeTool() {
  const [id, setId] = useState("");
  const [r, setR] = useState<T.SizeReport | null>(null);
  const t = useT();
  useEffect(() => { setR(null); if (id) void api.sizeReport(id).then(setR); }, [id]);
  return (
    <div className="col">
      <InstanceSelect value={id} onChange={setId} />
      {!r ? (id ? <Spinner /> : null) : (
        <div className="grid cols-2">
          <Card><div className="card-title"><h3>{t("tools.size.folders")}</h3><Badge>{bytes(r.total)}</Badge></div>
            {r.folders.map(([n, b]) => <div key={n} className="row small" style={{ marginBottom: 6 }}><span style={{ width: 150 }} className="ellipsis">{n}</span><div className="progress grow"><div style={{ width: `${(b / Math.max(1, r.total)) * 100}%` }} /></div><span style={{ width: 80, textAlign: "right" }}>{bytes(b)}</span></div>)}</Card>
          <Card><div className="card-title"><h3>{t("tools.size.largest")}</h3></div>
            {r.largest.map(([n, b]) => <div key={n} className="row small"><span className="grow ellipsis mono">{n}</span><span className="faint">{bytes(b)}</span></div>)}</Card>
        </div>
      )}
    </div>
  );
}

function JavaTool() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const [rows, setRows] = useState<{ name: string; mc: string; required: number; ok: boolean; msg: string }[] | null>(null);
  useEffect(() => {
    void (async () => {
      const java = await api.javaDetect();
      const out = [];
      for (const i of instances.slice(0, 30)) {
        try {
          const [req] = await api.javaRequirement(i.minecraft);
          const chosen = i.java.path ? java.find((j) => j.path === i.java.path) : java.find((j) => j.major === req) ?? java.find((j) => j.major > req);
          const [ok, msg] = chosen ? await api.javaCompat(req, chosen.major) : [false, t("tools.java.missing", { major: req })];
          out.push({ name: i.name, mc: i.minecraft, required: req, ok, msg: chosen ? `Java ${chosen.major}: ${msg}` : msg });
        } catch { /* skip versions that can't be resolved offline */ }
      }
      setRows(out);
    })();
  }, [instances, t]);
  return !rows ? <Spinner /> : rows.length === 0 ? <Empty icon={<Coffee size={26} />} title={t("library.emptyTitle")} /> : (
    <Card pad={false}><table className="table"><thead><tr><th>{t("tools.java.instance")}</th><th>Minecraft</th><th>{t("tools.java.requires")}</th><th>{t("tools.java.status")}</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.mc}</td><td>Java {r.required}</td><td><Badge tone={r.ok ? "success" : "danger"}>{r.ok ? "OK" : "!"}</Badge> <span className="small muted">{r.msg}</span></td></tr>)}</tbody></table></Card>
  );
}

function LogTool() {
  const t = useT();
  const [lines, setLines] = useState<string[] | null>(null);
  const [name, setName] = useState("");
  return (
    <div className="col">
      <div className="row"><Button icon={<FolderOpen size={15} />} onClick={async () => {
        const f = await openDialog({ filters: [{ name: "Log", extensions: ["log", "txt"] }] });
        if (typeof f === "string") { setName(f); setLines((await api.readJsonFile(f)).split(/\r?\n/)); }
      }}>{t("tools.logs.open")}</Button><span className="small faint mono ellipsis">{name}</span></div>
      {lines ? <LogViewer lines={lines} follow={false} /> : <Empty icon={<ScrollText size={26} />} title={t("tools.logs.hint")} />}
    </div>
  );
}

function PackTool() {
  const t = useT();
  const [path, setPath] = useState("");
  const [inst, setInst] = useState("");
  const [report, setReport] = useState<T.PackReport | null>(null);
  const [filter, setFilter] = useState("block");
  const [textures, setTextures] = useState<string[]>([]);
  const [images, setImages] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = async (p: string) => {
    setPath(p); setErr(null); setReport(null); setImages({});
    try { setReport(await api.packValidate(p, inst || null)); setTextures(await api.packTextures(p, filter)); } catch (e) { setErr(errorMessage(e)); }
  };
  useEffect(() => { if (path) void api.packTextures(path, filter).then(setTextures).catch(() => setTextures([])); }, [filter, path]);
  useEffect(() => {
    textures.slice(0, 48).forEach((e) => { if (!images[e]) void api.packImage(path, e).then((d) => setImages((s) => ({ ...s, [e]: d }))).catch(() => undefined); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textures]);
  return (
    <div className="col">
      <Card className="row wrap">
        <Button icon={<FolderOpen size={15} />} onClick={async () => { const f = await openDialog({ filters: [{ name: "Pack", extensions: ["zip"] }] }); if (typeof f === "string") void load(f); }}>{t("tools.packs.choose")}</Button>
        <span className="small muted">{t("tools.packs.against")}</span><InstanceSelect value={inst} onChange={setInst} />
      </Card>
      {err && <Callout tone="error">{err}</Callout>}
      {report && (
        <div className="grid cols-2" style={{ alignItems: "start" }}>
          <Card>
            <div className="card-title"><h3 className="ellipsis">{report.name}</h3><Badge tone={report.errors.length ? "danger" : "success"}>{report.errors.length ? t("tools.packs.invalid") : t("tools.packs.valid")}</Badge></div>
            <div className="kv small"><span>pack_format</span><span>{report.packFormat ?? "—"}{report.supported ? ` (${report.supported})` : ""}</span>
              <span>{t("tools.packs.expected")}</span><span>{report.expectedFormat ?? t("tools.packs.unknown")}</span>
              <span>{t("tools.packs.description")}</span><span>{report.description || "—"}</span>
              <span>{t("tools.packs.namespaces")}</span><span>{report.namespaces.join(", ") || "—"}</span>
              {Object.entries(report.counts).map(([k, v]) => <Fragment key={k}><span>{k}</span><span>{v}</span></Fragment>)}</div>
            {report.errors.map((e, i) => <div key={i} className="small" style={{ color: "var(--danger)" }}>✖ {e}</div>)}
            {report.warnings.slice(0, 20).map((e, i) => <div key={i} className="small" style={{ color: "var(--warning)" }}>⚠ {e}</div>)}
          </Card>
          <Card>
            <div className="card-title"><h3>{t("tools.packs.preview")}</h3></div>
            <SearchInput value={filter} onChange={setFilter} placeholder={t("tools.packs.filter")} />
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(64px, 1fr))", gap: 8, marginTop: 10, maxHeight: 420, overflow: "auto" }}>
              {textures.slice(0, 48).map((e) => <div key={e} title={e} className="thumb lg" style={{ width: "100%", height: 64 }}>{images[e] ? <img src={images[e]} alt={e} /> : <Spinner />}</div>)}
            </div>
            <div className="tiny faint">{t("tools.packs.showing", { shown: Math.min(48, textures.length), total: textures.length })}</div>
          </Card>
        </div>
      )}
    </div>
  );
}

function ShaderTool() {
  const t = useT();
  const [id, setId] = useState("");
  const [items, setItems] = useState<T.ContentEntry[] | null>(null);
  const [loaderOk, setLoaderOk] = useState<boolean | null>(null);
  const toast = useApp((s) => s.toast);
  const load = async () => {
    setItems(await api.contentList(id, "shader"));
    const mods = await api.contentList(id, "mod").catch(() => []);
    setLoaderOk(mods.some((m) => m.enabled && ["iris", "oculus", "optifine", "optifabric"].includes(m.meta?.id ?? "")));
  };
  useEffect(() => { if (id) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);
  return (
    <div className="col">
      <div className="row"><InstanceSelect value={id} onChange={setId} /><Button onClick={() => go({ name: "discover", kind: "shader", instance: id })}>{t("content.browse")}</Button></div>
      {loaderOk === false && <Callout tone="warning" title={t("tools.shaders.noLoader")}>{t("tools.shaders.noLoaderBody")}</Callout>}
      {!items ? <Spinner /> : items.length === 0 ? <Empty icon={<Sparkles size={26} />} title={t("content.empty", { kind: t("discover.kind.shader") })} /> : (
        <Card pad={false}>{items.map((e) => (
          <div key={e.relPath} className="list-row">
            <Sparkles size={18} /><div className="grow"><strong>{e.title}</strong><div className="tiny faint">{bytes(e.size)}</div></div>
            <Button size="sm" onClick={async () => { await api.contentSetEnabled(id, e.relPath, !e.enabled); await load(); }}>{e.enabled ? t("content.disable") : t("content.enable")}</Button>
            <IconButton size="sm" label={t("common.remove")} icon={<Trash2 size={14} />} onClick={async () => { try { await api.contentRemove(id, [e.relPath]); await load(); } catch (err) { toast({ level: "error", title: t("common.failed"), body: errorMessage(err) }); } }} />
          </div>
        ))}</Card>
      )}
    </div>
  );
}

function ScreenshotTool() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const toast = useApp((s) => s.toast);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const load = () => Promise.all(instances.map(async (i) => [i.id, (await api.screenshots(i.id).catch(() => [])).length] as const)).then((r) => setCounts(Object.fromEntries(r)));
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [instances]);
  return !counts ? <Spinner /> : (
    <Card pad={false}>
      {instances.map((i) => (
        <div key={i.id} className="list-row">
          <div className="grow"><strong>{i.name}</strong><div className="tiny faint">{t("tools.screenshots.count", { count: counts[i.id] ?? 0 })}</div></div>
          <Button size="sm" disabled={!counts[i.id]} onClick={async () => { const n = await api.organizeScreenshots(i.id); toast({ level: "success", title: t("screenshots.organized", { count: n }) }); }}>{t("screenshots.organize")}</Button>
          <Button size="sm" variant="ghost" onClick={() => go({ name: "instance", id: i.id, tab: "screenshots" })}>{t("common.open")}</Button>
        </div>
      ))}
    </Card>
  );
}

function BackupTool() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const toast = useApp((s) => s.toast);
  const [data, setData] = useState<{ id: string; worlds: T.WorldBackup[]; snaps: T.SnapshotInfo[] }[] | null>(null);
  useEffect(() => { void Promise.all(instances.map(async (i) => ({ id: i.id, worlds: await api.worldBackups(i.id).catch(() => []), snaps: await api.snapshots(i.id).catch(() => []) }))).then(setData); }, [instances]);
  if (!data) return <Spinner />;
  const all = data.filter((d) => d.worlds.length || d.snaps.length);
  return (
    <div className="col">
      <Button style={{ alignSelf: "flex-start" }} icon={<FolderOpen size={15} />} onClick={() => void api.openFolder("backups")}>{t("tools.backups.openFolder")}</Button>
      {all.length === 0 ? <Empty icon={<Archive size={26} />} title={t("tools.backups.none")} /> : all.map((d) => (
        <Card key={d.id}>
          <div className="card-title"><h3>{instances.find((i) => i.id === d.id)?.name}</h3><Badge>{t("tools.backups.worlds", { count: d.worlds.length })}</Badge><Badge>{t("tools.backups.snapshots", { count: d.snaps.length })}</Badge></div>
          {d.worlds.slice(0, 6).map((w) => (
            <div key={w.file} className="row small"><Archive size={14} /><span className="grow">{w.folder} · {dateTime(w.createdAt)}</span><span className="faint">{bytes(w.size)}</span>
              <Button size="sm" variant="ghost" onClick={async () => { try { await api.worldRestore(d.id, w.file); toast({ level: "success", title: t("worlds.restored") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); } }}>{t("worlds.restore")}</Button></div>
          ))}
          <Button size="sm" variant="ghost" onClick={() => go({ name: "instance", id: d.id, tab: "snapshots" })}>{t("tools.backups.manageSnapshots")}</Button>
        </Card>
      ))}
    </div>
  );
}

function UuidTool() {
  const t = useT();
  const [q, setQ] = useState("");
  const [r, setR] = useState<T.PlayerProfile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lookup = async () => { setBusy(true); setErr(null); setR(null); try { setR(await api.uuidLookup(q)); } catch (e) { setErr(errorMessage(e)); } setBusy(false); };
  return (
    <div className="col">
      <Card className="row"><input className="input" placeholder={t("tools.uuid.placeholder")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && lookup()} /><Button variant="primary" loading={busy} onClick={lookup} disabled={!q.trim()}>{t("tools.uuid.lookup")}</Button></Card>
      <div className="tiny faint">{t("tools.uuid.privacy")}</div>
      {err && <Callout tone="error">{err}</Callout>}
      {r && (
        <Card className="row" style={{ alignItems: "flex-start", gap: 20 }}>
          {r.skinUrl && <img src={r.skinUrl} alt="skin" style={{ width: 128, imageRendering: "pixelated", background: "var(--input-bg)", borderRadius: 8 }} referrerPolicy="no-referrer" />}
          <div className="kv selectable"><span>{t("tools.uuid.name")}</span><span>{r.name}</span><span>UUID</span><span className="mono">{r.uuid}</span><span>{t("tools.uuid.model")}</span><span>{r.slim ? "Slim (Alex)" : "Classic (Steve)"}</span><span>{t("tools.uuid.cape")}</span><span>{r.capeUrl ? t("common.yes") : t("common.no")}</span></div>
        </Card>
      )}
    </div>
  );
}

function JsonNode({ k, v, depth }: { k: string; v: unknown; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const isObj = v !== null && typeof v === "object";
  if (!isObj) return <div className="mono small" style={{ paddingLeft: depth * 14 }}><span className="muted">{k}: </span><span style={{ color: typeof v === "string" ? "var(--success)" : typeof v === "number" ? "var(--secondary)" : "var(--accent)" }}>{JSON.stringify(v)}</span></div>;
  const entries = Array.isArray(v) ? v.map((x, i) => [String(i), x] as const) : Object.entries(v as Record<string, unknown>);
  return (
    <div>
      <div className="mono small row" style={{ paddingLeft: depth * 14, cursor: "pointer", gap: 4 }} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<span className="muted">{k}</span><span className="faint">{Array.isArray(v) ? `[${entries.length}]` : `{${entries.length}}`}</span></div>
      {open && entries.slice(0, 500).map(([ck, cv]) => <JsonNode key={ck} k={ck} v={cv} depth={depth + 1} />)}
    </div>
  );
}

function JsonTool() {
  const t = useT();
  const [text, setText] = useState("");
  const parsed = useMemo(() => { if (!text.trim()) return null; try { return { ok: true as const, v: JSON.parse(text) as unknown }; } catch (e) { return { ok: false as const, e: String(e) }; } }, [text]);
  return (
    <div className="grid cols-2" style={{ alignItems: "start" }}>
      <Card>
        <div className="row" style={{ marginBottom: 8 }}><Button size="sm" icon={<FolderOpen size={14} />} onClick={async () => { const f = await openDialog({ filters: [{ name: "JSON", extensions: ["json", "mcmeta", "json5"] }] }); if (typeof f === "string") setText(await api.readJsonFile(f)); }}>{t("tools.json.open")}</Button>
          {parsed?.ok && <Button size="sm" onClick={() => setText(JSON.stringify(parsed.v, null, 2))}>{t("tools.json.format")}</Button>}</div>
        <textarea className="input mono" style={{ minHeight: 420 }} value={text} placeholder={t("tools.json.paste")} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </Card>
      <Card style={{ maxHeight: 520, overflow: "auto" }}>
        {!parsed ? <div className="muted small">{t("tools.json.empty")}</div> : parsed.ok ? <JsonNode k="root" v={parsed.v} depth={0} /> : <Callout tone="error" title={t("tools.json.invalid")}>{parsed.e}</Callout>}
      </Card>
    </div>
  );
}

function ConfigTool() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [id, setId] = useState("");
  const [dir, setDir] = useState("config");
  const [entries, setEntries] = useState<T.FileEntry[]>([]);
  const [file, setFile] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [orig, setOrig] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { if (id) api.filesList(id, dir).then(setEntries).catch(() => setEntries([])); }, [id, dir]);
  const openFile = async (rel: string) => { try { const c = await api.fileRead(id, rel); setFile(rel); setContent(c); setOrig(c); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); } };
  return (
    <div className="col">
      <div className="row"><InstanceSelect value={id} onChange={(v) => { setId(v); setDir("config"); setFile(null); }} />
        <div className="seg">{["config", "", "defaultconfigs", "kubejs"].map((d) => <button key={d} className={dir === d ? "active" : ""} onClick={() => setDir(d)}>{d || t("tools.config.root")}</button>)}</div></div>
      <div className="split">
        <Card pad={false} style={{ maxHeight: "calc(100vh - 300px)", overflow: "auto" }}>
          <div style={{ padding: 8 }}><SearchInput value={q} onChange={setQ} placeholder={t("tools.config.filter")} /></div>
          {dir && dir.includes("/") && <div className="list-row clickable" onClick={() => setDir(dir.split("/").slice(0, -1).join("/"))}><Folder size={15} /> ..</div>}
          {entries.filter((e) => !q || e.name.toLowerCase().includes(q.toLowerCase())).map((e) => (
            <div key={e.rel} className="list-row clickable" style={{ padding: "6px 12px", background: file === e.rel ? "color-mix(in srgb, var(--primary) 12%, transparent)" : undefined }} onClick={() => (e.isDir ? setDir(e.rel) : void openFile(e.rel))}>
              {e.isDir ? <Folder size={15} /> : <FileText size={15} />}<span className="small ellipsis grow">{e.name}</span>{!e.isDir && <span className="tiny faint">{bytes(e.size)}</span>}
            </div>
          ))}
        </Card>
        <Card>
          {!file ? <Empty icon={<FileCog size={26} />} title={t("tools.config.pick")} /> : (
            <div className="col">
              <div className="row"><span className="mono small grow ellipsis">{file}</span>{content !== orig && <Badge tone="warning">{t("instSettings.unsaved")}</Badge>}
                <Button size="sm" variant="primary" icon={<Save size={14} />} disabled={content === orig} onClick={async () => { try { await api.fileWrite(id, file, content); setOrig(content); toast({ level: "success", title: t("tools.config.saved") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); } }}>{t("common.save")}</Button></div>
              <textarea className="input mono" style={{ minHeight: "calc(100vh - 380px)", fontSize: 12.5 }} value={content} spellCheck={false} onChange={(e) => setContent(e.target.value)} />
              <div className="tiny faint">{t("tools.config.backupNote")}</div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function ServerListTool() {
  const [id, setId] = useState("");
  const inst = useApp((s) => s.instances.find((i) => i.id === id));
  return <div className="col"><InstanceSelect value={id} onChange={setId} />{inst && <Suspense fallback={<Spinner />}><InstServers inst={inst} /></Suspense>}</div>;
}

const MC_COLORS: Record<string, string> = { "0": "#000000", "1": "#0000AA", "2": "#00AA00", "3": "#00AAAA", "4": "#AA0000", "5": "#AA00AA", "6": "#FFAA00", "7": "#AAAAAA", "8": "#555555", "9": "#5555FF", a: "#55FF55", b: "#55FFFF", c: "#FF5555", d: "#FF55FF", e: "#FFFF55", f: "#FFFFFF" };
export function renderMcText(src: string): ReactNode[] {
  const out: ReactNode[] = [];
  let style: React.CSSProperties = { color: "#FFFFFF" };
  let buf = "";
  const flush = (k: number) => { if (buf) { out.push(<span key={k} style={{ ...style }}>{buf}</span>); buf = ""; } };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if ((c === "&" || c === "§") && i + 1 < src.length) {
      const code = src[i + 1].toLowerCase();
      if (code in MC_COLORS || "klmnor".includes(code)) {
        flush(i);
        if (code in MC_COLORS) style = { color: MC_COLORS[code] };
        else if (code === "l") style = { ...style, fontWeight: 700 };
        else if (code === "o") style = { ...style, fontStyle: "italic" };
        else if (code === "n") style = { ...style, textDecoration: `${style.textDecoration ?? ""} underline`.trim() };
        else if (code === "m") style = { ...style, textDecoration: `${style.textDecoration ?? ""} line-through`.trim() };
        else if (code === "k") style = { ...style, filter: "blur(2px)" };
        else if (code === "r") style = { color: "#FFFFFF" };
        i++;
        continue;
      }
    }
    buf += c;
  }
  flush(src.length);
  return out;
}

function ColorTool() {
  const t = useT();
  const [text, setText] = useState("&6&lVesper &r&7— &bA &dbeautiful &alauncher\n&cHello &nworld&r &e&o✦");
  return (
    <div className="grid cols-2" style={{ alignItems: "start" }}>
      <Card className="col">
        <textarea className="input mono" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row wrap" style={{ gap: 4 }}>
          {Object.entries(MC_COLORS).map(([k, c]) => <button key={k} className="chip" style={{ borderColor: c, color: c }} onClick={() => setText(text + `&${k}`)} title={`&${k}`}>&{k}</button>)}
          {["l", "o", "n", "m", "k", "r"].map((k) => <button key={k} className="chip" onClick={() => setText(text + `&${k}`)}>&{k}</button>)}
        </div>
        <div className="tiny faint">{t("tools.colors.hint")}</div>
      </Card>
      <Card><div className="field-label" style={{ marginBottom: 8 }}>{t("tools.colors.preview")}</div><div className="mc-preview">{renderMcText(text)}</div>
        <div className="field-label" style={{ margin: "12px 0 8px" }}>{t("tools.colors.section")}</div><code className="selectable small">{text.replace(/&([0-9a-fk-or])/gi, "§$1")}</code></Card>
    </div>
  );
}

function CleanupTool() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [scan, setScan] = useState<T.CleanupScan | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const load = () => api.cleanupScan().then((s) => { setScan(s); setSel(new Set(s.items.filter((i) => i.id !== "trash").map((i) => i.id))); });
  useEffect(() => { void load(); }, []);
  return !scan ? <Spinner /> : (
    <div className="col">
      <Callout tone="info">{t("tools.cleanup.confirmNote")}</Callout>
      {scan.items.length === 0 ? <Empty icon={<Trash2 size={26} />} title={t("tools.cleanup.clean")} /> : (
        <Card>
          {scan.items.map((i) => (
            <label key={i.id} className="row" style={{ padding: "8px 0", cursor: "pointer" }}>
              <input type="checkbox" checked={sel.has(i.id)} onChange={() => { const n = new Set(sel); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); setSel(n); }} />
              <div className="grow"><strong>{t(`tools.cleanup.item.${i.id}`)}</strong>{i.path && <div className="tiny faint mono ellipsis">{i.path}</div>}</div><Badge>{bytes(i.bytes)}</Badge>
            </label>
          ))}
          <div className="row" style={{ marginTop: 10 }}>
            <span className="grow small muted">{t("tools.cleanup.selected", { size: bytes(scan.items.filter((i) => sel.has(i.id)).reduce((a, i) => a + i.bytes, 0)) })}</span>
            <Button variant="danger" className="solid" loading={busy} disabled={sel.size === 0} onClick={async () => {
              setBusy(true);
              try { const freed = await api.cleanupRun(Array.from(sel)); toast({ level: "success", title: t("tools.cleanup.freed", { size: bytes(freed) }) }); await load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
              setBusy(false);
            }}>{t("tools.cleanup.run")}</Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function CrashLogTool() {
  const t = useT();
  const [text, setText] = useState("");
  const [findings, setFindings] = useState<T.Finding[] | null>(null);
  return (
    <div className="col">
      <textarea className="input mono" rows={10} placeholder={t("tools.crashlog.paste")} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <Button variant="primary" style={{ alignSelf: "flex-start" }} disabled={!text.trim()} onClick={async () => setFindings(await api.crashAnalyzeText(text))}>{t("tools.crashlog.analyze")}</Button>
      {findings && (findings.length === 0 ? <Callout tone="info">{t("diagnostics.noFindingsBody")}</Callout> : findings.map((f, i) => <FindingCard key={i} f={f} />))}
    </div>
  );
}

function PatchNotes({ path }: { path: string }) {
  const t = useT();
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.patchNotes(path).then(setHtml).catch((e) => setErr(errorMessage(e))); }, [path]);
  return (
    <div className="page">
      <PageHeader title={t("tools.patch.title")} back={{ label: t("nav.home"), onClick: () => go({ name: "home" }) }} actions={<Newspaper size={20} />} />
      {err ? <Callout tone="error">{err}</Callout> : !html ? <Spinner /> : <Card><Markdown html={html} /></Card>}
    </div>
  );
}
