import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Plus, LayoutGrid, List, Star, Archive, Trash2, CheckSquare, Tag, FolderInput, Copy, GitCompare, X, Library as LibraryIcon } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Instance, InstanceDiff } from "../lib/types";
import { duration, relativeTime } from "../lib/format";
import { Button, Card, Empty, IconButton, LoaderBadge, PageHeader, SearchInput, Segmented, Confirm, Prompt, Modal, Badge } from "../components/ui";
import { PlayButton } from "../components/Shell";
import { InstanceIcon, iconColor } from "../components/InstanceIcon";
import { useExperience } from "../experience/experiences";
import { COLLECTIONS } from "../experience/Collections";

type Sort = "lastPlayed" | "name" | "playtime" | "created";

export default function Library() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const toast = useApp((s) => s.toast);
  const running = useApp((s) => s.running);
  const experience = useExperience();
  const Collection = COLLECTIONS[experience.id];
  const [q, setQ] = useState("");
  const [loader, setLoader] = useState("all");
  const [show, setShow] = useState<"active" | "favorites" | "archived">("active");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState<Sort>("lastPlayed");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [prompt, setPrompt] = useState<null | "group" | "tag">(null);
  const [compare, setCompare] = useState<InstanceDiff | null>(null);

  const tags = useMemo(() => Array.from(new Set(instances.flatMap((i) => i.tags))).sort(), [instances]);
  const filtered = useMemo(() => {
    const ql = q.toLowerCase();
    const list = instances.filter((i) =>
      (show === "archived" ? i.archived : !i.archived) && (show !== "favorites" || i.favorite) && (loader === "all" || i.loader === loader) && (!tag || i.tags.includes(tag)) &&
      (!ql || `${i.name} ${i.minecraft} ${i.loader} ${i.group} ${i.tags.join(" ")}`.toLowerCase().includes(ql)),
    );
    const by: Record<Sort, (a: Instance, b: Instance) => number> = {
      lastPlayed: (a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || b.createdAt - a.createdAt,
      name: (a, b) => a.name.localeCompare(b.name),
      playtime: (a, b) => b.playtimeSecs - a.playtimeSecs,
      created: (a, b) => b.createdAt - a.createdAt,
    };
    return list.sort((a, b) => (Number(b.favorite) - Number(a.favorite)) || by[sort](a, b));
  }, [instances, q, loader, show, tag, sort]);

  const groups = useMemo(() => {
    const key = (i: Instance) => prefs.libraryGroupBy === "group" ? i.group || t("library.ungrouped") : prefs.libraryGroupBy === "loader" ? t(`loader.${i.loader}`) : prefs.libraryGroupBy === "version" ? i.minecraft : "";
    const map = new Map<string, Instance[]>();
    for (const i of filtered) map.set(key(i), [...(map.get(key(i)) ?? []), i]);
    return Array.from(map.entries());
  }, [filtered, prefs.libraryGroupBy, t]);

  const toggleSel = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id); else n.add(id);
    setSelected(n);
  };
  const batch = async (fn: (i: Instance) => Promise<unknown>, done: string) => {
    const list = instances.filter((i) => selected.has(i.id));
    const results = await Promise.allSettled(list.map(fn));
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    if (failed.length) toast({ level: "error", title: t("library.batchFailed", { count: failed.length }), body: errorMessage(failed[0].reason) });
    else toast({ level: "success", title: done });
    await useApp.getState().refreshInstances();
  };

  return (
    <div className="page">
      <PageHeader
        title={t("nav.library")}
        subtitle={t("library.subtitle", { count: instances.filter((i) => !i.archived).length })}
        actions={<>
          <Button icon={<CheckSquare size={16} />} variant={selecting ? "primary" : "default"} onClick={() => { setSelecting(!selecting); setSelected(new Set()); }}>{t("library.select")}</Button>
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => useApp.getState().set({ createOpen: true })}>{t("library.new")}</Button>
        </>}
      />
      <div className="row wrap" style={{ marginBottom: 16 }}>
        <SearchInput value={q} onChange={setQ} placeholder={t("library.search")} />
        <select className="select" style={{ width: 150 }} value={loader} onChange={(e) => setLoader(e.target.value)} aria-label={t("create.loader")}>
          <option value="all">{t("library.allLoaders")}</option>
          {["vanilla", "fabric", "quilt", "forge", "neoforge"].map((l) => <option key={l} value={l}>{t(`loader.${l}`)}</option>)}
        </select>
        {tags.length > 0 && (
          <select className="select" style={{ width: 140 }} value={tag} onChange={(e) => setTag(e.target.value)} aria-label={t("library.tag")}>
            <option value="">{t("library.allTags")}</option>
            {tags.map((x) => <option key={x} value={x}>#{x}</option>)}
          </select>
        )}
        <select className="select" style={{ width: 160 }} value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t("library.sort")}>
          {(["lastPlayed", "name", "playtime", "created"] as Sort[]).map((s) => <option key={s} value={s}>{t(`library.sort.${s}`)}</option>)}
        </select>
        <select className="select" style={{ width: 150 }} value={prefs.libraryGroupBy} onChange={(e) => setPrefs({ libraryGroupBy: e.target.value as typeof prefs.libraryGroupBy })} aria-label={t("library.groupBy")}>
          {(["none", "group", "loader", "version"] as const).map((s) => <option key={s} value={s}>{t(`library.groupBy.${s}`)}</option>)}
        </select>
        <Segmented label={t("library.show")} value={show} onChange={setShow} options={[{ id: "active", label: t("library.show.active") }, { id: "favorites", label: <Star size={14} /> }, { id: "archived", label: <Archive size={14} /> }]} />
        {!Collection && <Segmented label={t("library.view")} value={prefs.libraryView} onChange={(v) => setPrefs({ libraryView: v })} options={[{ id: "grid", label: <LayoutGrid size={15} /> }, { id: "list", label: <List size={15} /> }]} />}
      </div>

      {selecting && (
        <Card className="row wrap" style={{ marginBottom: 16, position: "sticky", top: 0, zIndex: 4 }}>
          <strong>{t("library.selected", { count: selected.size })}</strong>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(filtered.map((i) => i.id)))}>{t("library.selectAll")}</Button>
          <span className="grow" />
          <Button size="sm" icon={<Star size={14} />} disabled={!selected.size} onClick={() => batch((i) => api.saveInstance({ ...i, favorite: !i.favorite }), t("library.updated"))}>{t("library.toggleFavorite")}</Button>
          <Button size="sm" icon={<Archive size={14} />} disabled={!selected.size} onClick={() => batch((i) => api.saveInstance({ ...i, archived: !i.archived }), t("library.updated"))}>{show === "archived" ? t("library.unarchive") : t("library.archive")}</Button>
          <Button size="sm" icon={<FolderInput size={14} />} disabled={!selected.size} onClick={() => setPrompt("group")}>{t("library.moveToGroup")}</Button>
          <Button size="sm" icon={<Tag size={14} />} disabled={!selected.size} onClick={() => setPrompt("tag")}>{t("library.addTag")}</Button>
          <Button size="sm" icon={<Copy size={14} />} disabled={!selected.size} onClick={() => batch((i) => api.snapshotCreate(i.id, t("library.batchSnapshot"), false), t("library.snapshotsCreated"))}>{t("library.snapshot")}</Button>
          <Button size="sm" icon={<GitCompare size={14} />} disabled={selected.size !== 2} onClick={async () => {
            const [a, b] = Array.from(selected);
            try { setCompare(await api.compareInstances(a, b)); } catch (e) { toast({ level: "error", title: t("library.compareFailed"), body: errorMessage(e) }); }
          }}>{t("library.compare")}</Button>
          <Button size="sm" variant="danger" icon={<Trash2 size={14} />} disabled={!selected.size} onClick={() => setConfirmDelete(true)}>{t("common.delete")}</Button>
          <IconButton size="sm" label={t("common.close")} icon={<X size={14} />} onClick={() => { setSelecting(false); setSelected(new Set()); }} />
        </Card>
      )}

      {filtered.length === 0 ? (
        <Empty icon={<LibraryIcon size={26} />} title={instances.length === 0 ? t("library.emptyTitle") : t("library.noMatches")} body={instances.length === 0 ? t("library.emptyBody") : undefined}
          action={instances.length === 0 ? <Button variant="primary" icon={<Plus size={16} />} onClick={() => useApp.getState().set({ createOpen: true })}>{t("library.new")}</Button> : undefined} />
      ) : Collection ? (
        <Collection groups={groups} selecting={selecting} selected={selected} onSelect={toggleSel} running={running} />
      ) : prefs.libraryView === "grid" ? (
        groups.map(([g, list]) => (
          <div key={g} className={g ? "section" : ""}>
            {g && <h2 className="section-title">{g} <Badge>{list.length}</Badge></h2>}
            <div className="grid auto">
              {list.map((i) => (
                <InstanceCard key={i.id} inst={i} running={!!running[i.id]} selecting={selecting} selected={selected.has(i.id)} onSelect={() => toggleSel(i.id)} />
              ))}
            </div>
          </div>
        ))
      ) : (
        <VirtualList items={filtered} selecting={selecting} selected={selected} onSelect={toggleSel} />
      )}

      {confirmDelete && (
        <Confirm danger title={t("library.deleteTitle", { count: selected.size })} body={t("library.deleteBody")} confirmLabel={t("common.delete")} onClose={() => setConfirmDelete(false)}
          onConfirm={async () => { await batch((i) => api.deleteInstance(i.id), t("library.deleted")); setSelected(new Set()); }} />
      )}
      {prompt && (
        <Prompt title={prompt === "group" ? t("library.moveToGroup") : t("library.addTag")} label={prompt === "group" ? t("create.group") : t("library.tag")} confirmLabel={t("common.apply")} onClose={() => setPrompt(null)}
          onSubmit={(v) => batch((i) => api.saveInstance(prompt === "group" ? { ...i, group: v } : { ...i, tags: Array.from(new Set([...i.tags, v.replace(/^#/, "")])) }), t("library.updated"))} />
      )}
      {compare && <CompareModal diff={compare} names={Array.from(selected).map((id) => instances.find((i) => i.id === id)?.name ?? id)} onClose={() => setCompare(null)} />}
    </div>
  );
}

function InstanceCard({ inst, running, selecting, selected, onSelect }: { inst: Instance; running: boolean; selecting: boolean; selected: boolean; onSelect: () => void }) {
  const t = useT();
  return (
    <Card pad={false} className="instance-card hover" onClick={() => (selecting ? onSelect() : go({ name: "instance", id: inst.id }))} aria-label={inst.name}
      style={selected ? { outline: "2px solid var(--primary)" } : undefined}>
      <div className="banner" style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${iconColor(inst.icon)} 42%, transparent), color-mix(in srgb, var(--primary) 22%, transparent))` }}>
        <div className="inst-icon-wrap"><InstanceIcon icon={inst.icon} id={inst.id} /></div>
        {inst.favorite && <Star className="fav" size={16} fill="var(--accent)" color="var(--accent)" aria-label={t("library.favorite")} />}
        {selecting && <input type="checkbox" checked={selected} readOnly style={{ position: "absolute", left: 10, top: 10 }} aria-label={t("library.select")} />}
      </div>
      {!selecting && <div className={`play-fab ${running ? "running" : ""}`} onClick={(e) => e.stopPropagation()}><PlayButton id={inst.id} size="sm" /></div>}
      <div className="body">
        <div className="ellipsis" style={{ fontWeight: 650, fontSize: "1.05em" }}>{inst.name}</div>
        <div className="row wrap" style={{ gap: 6 }}>
          <Badge>{inst.minecraft}</Badge>
          <LoaderBadge loader={inst.loader} version={inst.loaderVersion} />
          {inst.modpack && <Badge tone="primary">{t("library.modpack")}</Badge>}
        </div>
        <div className="tiny faint" style={{ marginTop: "auto" }}>
          {inst.lastPlayed ? t("library.playedAgo", { when: relativeTime(inst.lastPlayed) }) : t("library.neverPlayed")} · {duration(inst.playtimeSecs)}
        </div>
      </div>
    </Card>
  );
}

function VirtualList({ items, selecting, selected, onSelect }: { items: Instance[]; selecting: boolean; selected: Set<string>; onSelect: (id: string) => void }) {
  const t = useT();
  const parent = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: items.length, getScrollElement: () => parent.current, estimateSize: () => 62, overscan: 8 });
  return (
    <Card pad={false} style={{ height: "calc(100vh - 290px)", overflow: "auto" }} >
      <div ref={parent} style={{ height: "100%", overflow: "auto" }}>
        <div style={{ height: v.getTotalSize(), position: "relative" }}>
          {v.getVirtualItems().map((row) => {
            const i = items[row.index];
            return (
              <div key={i.id} className="list-row clickable" style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${row.start}px)`, height: 62 }}
                onClick={() => (selecting ? onSelect(i.id) : go({ name: "instance", id: i.id }))}>
                {selecting && <input type="checkbox" checked={selected.has(i.id)} readOnly aria-label={t("library.select")} />}
                <InstanceIcon icon={i.icon} id={i.id} size="sm" />
                <div className="grow">
                  <div className="row"><span className="ellipsis" style={{ fontWeight: 600 }}>{i.name}</span>{i.favorite && <Star size={13} fill="var(--accent)" color="var(--accent)" />}</div>
                  <div className="tiny faint">{i.group || "—"} {i.tags.map((x) => `#${x}`).join(" ")}</div>
                </div>
                <Badge>{i.minecraft}</Badge>
                <LoaderBadge loader={i.loader} version={i.loaderVersion} />
                <span className="small faint" style={{ width: 90, textAlign: "right" }}>{duration(i.playtimeSecs)}</span>
                <span className="small faint" style={{ width: 110, textAlign: "right" }}>{relativeTime(i.lastPlayed)}</span>
                {!selecting && <div onClick={(e) => e.stopPropagation()}><PlayButton id={i.id} size="sm" /></div>}
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

function CompareModal({ diff, names, onClose }: { diff: InstanceDiff; names: string[]; onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t("library.compareTitle")} onClose={onClose} size="wide" icon={<GitCompare size={20} />}>
      <table className="table">
        <thead><tr><th>{t("library.field")}</th><th>{names[0]}</th><th>{names[1]}</th></tr></thead>
        <tbody>
          {diff.fields.map(([f, a, b]) => <tr key={f}><td>{f}</td><td className="mono">{a || "—"}</td><td className="mono">{b || "—"}</td></tr>)}
          {diff.differentVersions.map(([m, a, b]) => <tr key={m}><td>{m}</td><td className="mono">{a}</td><td className="mono">{b}</td></tr>)}
        </tbody>
      </table>
      {diff.fields.length === 0 && diff.differentVersions.length === 0 && diff.onlyA.length === 0 && diff.onlyB.length === 0 && <div className="muted">{t("library.identical")}</div>}
      <div className="grid cols-2">
        <div><h3>{t("library.onlyIn", { name: names[0] })}</h3><div className="small muted">{diff.onlyA.join(", ") || "—"}</div></div>
        <div><h3>{t("library.onlyIn", { name: names[1] })}</h3><div className="small muted">{diff.onlyB.join(", ") || "—"}</div></div>
      </div>
    </Modal>
  );
}
