import { useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Plus, FileUp, RefreshCcw, ScanSearch, Trash2, ExternalLink, Undo2, Layers, Package, ArrowUpCircle, Library, Power, PowerOff, Save } from "lucide-react";
import { useApp } from "../../store/app";
import { go } from "../../store/nav";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, ContentEntry, UpdateInfo, ModProfile, Collection, Plan, WorldInfo } from "../../lib/types";
import { bytes } from "../../lib/format";
import { Button, Card, Empty, IconButton, SearchInput, Segmented, Toggle, Modal, Badge, Spinner, Confirm, Prompt, Callout } from "../../components/ui";
import { PlanDialog } from "../../components/Dialogs";

type Kind = "mod" | "resourcepack" | "shader" | "datapack";

export default function Content({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [kind, setKind] = useState<Kind>(inst.loader === "vanilla" ? "resourcepack" : "mod");
  const [world, setWorld] = useState<string>("");
  const [worlds, setWorlds] = useState<WorldInfo[]>([]);
  const [items, setItems] = useState<ContentEntry[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "enabled" | "disabled" | "untracked">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [updates, setUpdates] = useState<UpdateInfo[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string[] | null>(null);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const effKind = kind === "datapack" ? (world ? `datapack@${world}` : "") : kind;

  const load = async () => {
    if (!effKind) { setItems([]); return; }
    try { setItems(await api.contentList(inst.id, effKind)); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); setItems([]); }
  };
  useEffect(() => { setItems(null); setSelected(new Set()); void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inst.id, effKind]);
  useEffect(() => { if (kind === "datapack") void api.worlds(inst.id).then((w) => { setWorlds(w); if (!world && w[0]) setWorld(w[0].folder); }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [kind, inst.id]);

  // Drag & drop files from the OS.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent(async (ev) => {
      if (ev.payload.type === "over" || ev.payload.type === "enter") setDragOver(true);
      else if (ev.payload.type === "leave") setDragOver(false);
      else if (ev.payload.type === "drop") {
        setDragOver(false);
        if (!effKind) return;
        try {
          const added = await api.contentAddLocal(inst.id, effKind, ev.payload.paths);
          toast({ level: "success", title: t("content.added", { count: added.length }) });
          await load();
        } catch (e) { toast({ level: "error", title: t("content.addFailed"), body: errorMessage(e) }); }
      }
    }).then((u) => (unlisten = u));
    return () => unlisten?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inst.id, effKind]);

  const shown = useMemo(() => {
    const ql = q.toLowerCase();
    return (items ?? []).filter((e) =>
      (filter === "all" || (filter === "enabled" && e.enabled) || (filter === "disabled" && !e.enabled) || (filter === "untracked" && !e.link)) &&
      (!ql || `${e.title} ${e.fileName} ${e.meta?.id ?? ""} ${e.authors.join(" ")}`.toLowerCase().includes(ql)));
  }, [items, q, filter]);

  const toggle = async (e: ContentEntry, enabled: boolean) => {
    try { await api.contentSetEnabled(inst.id, e.relPath, enabled); await load(); } catch (err) { toast({ level: "error", title: t("common.failed"), body: errorMessage(err) }); }
  };
  const bulkToggle = async (enabled: boolean) => {
    for (const rel of selected) {
      const e = items?.find((x) => x.relPath === rel);
      if (e && e.enabled !== enabled) await api.contentSetEnabled(inst.id, rel, enabled).catch(() => undefined);
    }
    setSelected(new Set());
    await load();
  };
  const checkUpdates = async () => {
    setChecking(true);
    try {
      const u = await api.contentUpdates(inst.id);
      setUpdates(u);
      if (u.length === 0) toast({ level: "success", title: t("content.upToDate") });
    } catch (e) { toast({ level: "error", title: t("content.updateCheckFailed"), body: errorMessage(e) }); }
    setChecking(false);
  };
  const addFiles = async () => {
    const files = await openDialog({ multiple: true, directory: false, filters: [{ name: t(`discover.kind.${kind}`), extensions: kind === "mod" ? ["jar"] : ["zip"] }] });
    if (!files || !effKind) return;
    try {
      const added = await api.contentAddLocal(inst.id, effKind, Array.isArray(files) ? files : [files]);
      toast({ level: "success", title: t("content.added", { count: added.length }) });
      await load();
    } catch (e) { toast({ level: "error", title: t("content.addFailed"), body: errorMessage(e) }); }
  };

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row wrap">
        <Segmented label={t("content.kind")} value={kind} onChange={setKind} options={(["mod", "resourcepack", "shader", "datapack"] as Kind[]).map((k) => ({ id: k, label: t(`discover.kind.${k}`) }))} />
        {kind === "datapack" && (
          <select className="select" style={{ width: 220 }} value={world} onChange={(e) => setWorld(e.target.value)} aria-label={t("content.world")}>
            {worlds.length === 0 && <option value="">{t("worlds.none")}</option>}
            {worlds.map((w) => <option key={w.folder} value={w.folder}>{w.name}</option>)}
          </select>
        )}
        <span className="grow" />
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => go({ name: "discover", kind, instance: inst.id, loader: inst.loader })}>{t("content.browse")}</Button>
        <Button icon={<FileUp size={15} />} onClick={addFiles} disabled={!effKind}>{t("content.addFiles")}</Button>
        <Button icon={<RefreshCcw size={15} />} loading={checking} onClick={checkUpdates}>{t("content.checkUpdates")}</Button>
        <IconButton label={t("content.identify")} icon={<ScanSearch size={16} />} onClick={async () => {
          try { const n = await api.contentIdentify(inst.id); toast({ level: "success", title: t("content.identified", { count: n }) }); await load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
        }} />
        {kind === "mod" && <IconButton label={t("content.profiles")} icon={<Layers size={16} />} onClick={() => setProfilesOpen(true)} />}
        <IconButton label={t("content.collections")} icon={<Library size={16} />} onClick={() => setCollectionsOpen(true)} />
      </div>

      {updates && updates.length > 0 && <UpdatesPanel inst={inst} updates={updates} onPlan={setPlan} onClose={() => setUpdates(null)} />}

      <div className="row wrap">
        <SearchInput value={q} onChange={setQ} placeholder={t("content.search")} />
        <Segmented label={t("content.filter")} value={filter} onChange={setFilter} options={(["all", "enabled", "disabled", "untracked"] as const).map((f) => ({ id: f, label: t(`content.filter.${f}`) }))} />
      </div>

      {selected.size > 0 && (
        <Card className="row">
          <strong>{t("library.selected", { count: selected.size })}</strong>
          <span className="grow" />
          <Button size="sm" icon={<Power size={14} />} onClick={() => bulkToggle(true)}>{t("content.enable")}</Button>
          <Button size="sm" icon={<PowerOff size={14} />} onClick={() => bulkToggle(false)}>{t("content.disable")}</Button>
          <Button size="sm" variant="danger" icon={<Trash2 size={14} />} onClick={() => setConfirmRemove(Array.from(selected))}>{t("common.remove")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>{t("common.clear")}</Button>
        </Card>
      )}

      <div className={`drop-zone small ${dragOver ? "over" : ""}`}>{t("content.dropHint", { kind: t(`discover.kind.${kind}`) })}</div>

      {items === null ? <Spinner /> : shown.length === 0 ? (
        <Empty icon={<Package size={26} />} title={items.length === 0 ? t("content.empty", { kind: t(`discover.kind.${kind}`) }) : t("library.noMatches")}
          body={kind === "mod" && inst.loader === "vanilla" ? t("content.vanillaHint") : undefined}
          action={<Button variant="primary" onClick={() => go({ name: "discover", kind, instance: inst.id, loader: inst.loader })}>{t("content.browse")}</Button>} />
      ) : (
        <ContentList inst={inst} items={shown} selected={selected} setSelected={setSelected} onToggle={toggle} onRemove={(rel) => setConfirmRemove([rel])} onChanged={load} />
      )}

      {plan && <PlanDialog plan={plan} onClose={() => setPlan(null)} onDone={() => { setUpdates(null); void load(); }} />}
      {confirmRemove && (
        <Confirm danger title={t("content.removeTitle", { count: confirmRemove.length })} body={t("content.removeBody")} confirmLabel={t("common.remove")} onClose={() => setConfirmRemove(null)}
          onConfirm={async () => { await api.contentRemove(inst.id, confirmRemove); setSelected(new Set()); await load(); }} />
      )}
      {profilesOpen && <ProfilesDialog inst={inst} onClose={() => { setProfilesOpen(false); void load(); }} />}
      {collectionsOpen && <CollectionsDialog inst={inst} kind={kind} onPlan={(p) => { setCollectionsOpen(false); setPlan(p); }} onClose={() => setCollectionsOpen(false)} />}
    </div>
  );
}

function ContentList({ inst, items, selected, setSelected, onToggle, onRemove, onChanged }: {
  inst: Instance; items: ContentEntry[]; selected: Set<string>; setSelected: (s: Set<string>) => void;
  onToggle: (e: ContentEntry, v: boolean) => void; onRemove: (rel: string) => void; onChanged: () => void;
}) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const parent = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: items.length, getScrollElement: () => parent.current, estimateSize: () => 64, overscan: 10 });
  return (
    <Card pad={false}>
      <div ref={parent} style={{ maxHeight: "calc(100vh - 420px)", minHeight: 200, overflow: "auto" }}>
        <div style={{ height: v.getTotalSize(), position: "relative" }}>
          {v.getVirtualItems().map((row) => {
            const e = items[row.index];
            const sel = selected.has(e.relPath);
            return (
              <div key={e.relPath} className="list-row" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 64, transform: `translateY(${row.start}px)`, opacity: e.enabled ? 1 : 0.55 }}>
                <input type="checkbox" checked={sel} aria-label={t("library.select")} onChange={() => { const n = new Set(selected); if (sel) n.delete(e.relPath); else n.add(e.relPath); setSelected(n); }} />
                <ContentIcon inst={inst} entry={e} />
                <div className="grow">
                  <div className="row"><span className="ellipsis" style={{ fontWeight: 600 }}>{e.title}</span>{e.version && <span className="small faint ellipsis">{e.version}</span>}{e.meta && e.meta.loader !== "fabric" && e.meta.loader !== inst.loader && inst.loader !== "quilt" && <Badge tone="warning">{e.meta.loader}</Badge>}</div>
                  <div className="tiny faint ellipsis">{e.fileName} · {bytes(e.size)}{e.authors.length ? ` · ${e.authors.slice(0, 3).join(", ")}` : ""}</div>
                </div>
                {e.link ? <Badge tone="success">{e.link.source}</Badge> : <Badge>{t("content.local")}</Badge>}
                {e.link && <IconButton size="sm" label={t("content.openProject")} icon={<ExternalLink size={14} />} onClick={() => go({ name: "project", source: e.link!.source, id: e.link!.projectId, instance: inst.id })} />}
                {e.link && <IconButton size="sm" label={t("content.rollback")} icon={<Undo2 size={14} />} onClick={async () => {
                  try { await api.contentRollback(inst.id, e.link!.projectId); toast({ level: "success", title: t("content.rolledBack") }); onChanged(); } catch (err) { toast({ level: "warning", title: t("content.rollbackUnavailable"), body: errorMessage(err) }); }
                }} />}
                <Toggle label={e.enabled ? t("content.disable") : t("content.enable")} checked={e.enabled} onChange={(val) => onToggle(e, val)} />
                <IconButton size="sm" label={t("common.remove")} icon={<Trash2 size={14} />} onClick={() => onRemove(e.relPath)} />
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

const iconCache = new Map<string, string | null>();
function ContentIcon({ inst, entry }: { inst: Instance; entry: ContentEntry }) {
  const [src, setSrc] = useState<string | null>(entry.link?.iconUrl ?? null);
  useEffect(() => {
    if (entry.link?.iconUrl || !entry.meta?.icon) return;
    const key = `${inst.id}:${entry.relPath}:${entry.modified}`;
    if (iconCache.has(key)) { setSrc(iconCache.get(key) ?? null); return; }
    void api.contentIcon(inst.id, entry.relPath, entry.meta.icon).then((d) => { iconCache.set(key, d); setSrc(d); }).catch(() => undefined);
  }, [inst.id, entry]);
  return <div className="thumb">{src ? <img src={src} alt="" loading="lazy" /> : <Package size={18} />}</div>;
}

function UpdatesPanel({ inst, updates, onPlan, onClose }: { inst: Instance; updates: UpdateInfo[]; onPlan: (p: Plan) => void; onClose: () => void }) {
  const t = useT();
  const [sel, setSel] = useState<Set<string>>(new Set(updates.map((u) => u.relPath)));
  const [show, setShow] = useState<string | null>(null);
  return (
    <Card>
      <div className="card-title"><ArrowUpCircle size={18} color="var(--success)" /><h3>{t("content.updatesAvailable", { count: updates.length })}</h3>
        <Button size="sm" variant="ghost" onClick={onClose}>{t("common.dismiss")}</Button>
        <Button size="sm" variant="primary" disabled={sel.size === 0} onClick={async () => onPlan(await api.contentPlanUpdates(inst.id, updates.filter((u) => sel.has(u.relPath))))}>{t("content.reviewUpdates", { count: sel.size })}</Button>
      </div>
      <div className="list" style={{ maxHeight: 280, overflow: "auto" }}>
        {updates.map((u) => (
          <div key={u.relPath} className="list-row">
            <input type="checkbox" checked={sel.has(u.relPath)} aria-label={u.title} onChange={() => { const n = new Set(sel); if (n.has(u.relPath)) n.delete(u.relPath); else n.add(u.relPath); setSel(n); }} />
            <div className="thumb">{u.iconUrl ? <img src={u.iconUrl} alt="" /> : <Package size={16} />}</div>
            <div className="grow"><div style={{ fontWeight: 600 }}>{u.title}</div><div className="tiny faint">{u.currentVersion} → <span style={{ color: "var(--success)" }}>{u.latest.versionNumber}</span></div></div>
            {u.latest.changelog && <Button size="sm" variant="ghost" onClick={() => setShow(show === u.relPath ? null : u.relPath)}>{t("content.changelog")}</Button>}
          </div>
        ))}
      </div>
      {show && <pre className="small selectable" style={{ maxHeight: 200, overflow: "auto", whiteSpace: "pre-wrap" }}>{updates.find((u) => u.relPath === show)?.latest.changelog}</pre>}
    </Card>
  );
}

function ProfilesDialog({ inst, onClose }: { inst: Instance; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<ModProfile[]>([]);
  const [naming, setNaming] = useState(false);
  const load = () => void api.modProfiles(inst.id).then(setList);
  useEffect(load, [inst.id]);
  return (
    <Modal title={t("content.profiles")} onClose={onClose} icon={<Layers size={20} />} footer={<Button icon={<Save size={15} />} variant="primary" onClick={() => setNaming(true)}>{t("content.saveProfile")}</Button>}>
      <Callout tone="info">{t("content.profilesHint")}</Callout>
      {list.length === 0 ? <div className="muted small">{t("content.noProfiles")}</div> : list.map((p) => (
        <div key={p.name} className="list-row">
          <div className="grow"><strong>{p.name}</strong><div className="tiny faint">{t("content.profileMods", { count: p.enabled.length })}</div></div>
          <Button size="sm" onClick={async () => { const n = await api.modProfileApply(inst.id, p.name); toast({ level: "success", title: t("content.profileApplied", { count: n }) }); onClose(); }}>{t("common.apply")}</Button>
          <IconButton size="sm" label={t("common.delete")} icon={<Trash2 size={14} />} onClick={async () => { await api.modProfileDelete(inst.id, p.name); load(); }} />
        </div>
      ))}
      {naming && <Prompt title={t("content.saveProfile")} label={t("content.profileName")} confirmLabel={t("common.save")} onClose={() => setNaming(false)} onSubmit={async (n) => { await api.modProfileSave(inst.id, n); load(); }} />}
    </Modal>
  );
}

function CollectionsDialog({ inst, kind, onPlan, onClose }: { inst: Instance; kind: Kind; onPlan: (p: Plan) => void; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<Collection[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { void api.collections().then(setList); }, []);
  return (
    <Modal title={t("content.collections")} onClose={onClose} icon={<Library size={20} />}>
      <div className="small muted">{t("content.collectionsHint")}</div>
      {list.length === 0 ? <div className="muted small">{t("content.noCollections")}</div> : list.map((c) => (
        <div key={c.id} className="list-row">
          <div className="grow"><strong>{c.name}</strong><div className="tiny faint">{t("content.collectionItems", { count: c.items.length })}</div></div>
          <Button size="sm" loading={busy === c.id} onClick={async () => {
            setBusy(c.id);
            try { onPlan(await api.collectionPlan(inst.id, c.id)); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
            setBusy(null);
          }}>{t("content.installCollection")}</Button>
        </div>
      ))}
      <Button variant="ghost" onClick={() => { onClose(); go({ name: "discover", kind, instance: inst.id }); }}>{t("content.addToCollectionHint")}</Button>
    </Modal>
  );
}
