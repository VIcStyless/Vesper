import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, Download, Heart, Clock, Package, Plus, BookmarkPlus } from "lucide-react";
import { useApp } from "../store/app";
import { go, type Route } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Hit, Plan, Collection } from "../lib/types";
import { compactNumber, relativeTime, isoToUnix } from "../lib/format";
import { Button, Card, Empty, PageHeader, SearchInput, Segmented, Spinner, Badge, Callout, Modal } from "../components/ui";
import { PlanDialog, useVersions } from "../components/Dialogs";

const KINDS = ["mod", "modpack", "resourcepack", "shader", "datapack", "plugin", "world"] as const;
type Kind = (typeof KINDS)[number];

export function useInstallTarget(initial?: string) {
  const instances = useApp((s) => s.instances);
  const [target, setTarget] = useState<string>(initial ?? "");
  const inst = instances.find((i) => i.id === target) ?? null;
  return { target, setTarget, inst, instances };
}

export default function Discover({ initial }: { initial: Extract<Route, { name: "discover" }> }) {
  const t = useT();
  const info = useApp((s) => s.info);
  const toast = useApp((s) => s.toast);
  const [source, setSource] = useState<string>(initial.source ?? "modrinth");
  const [kind, setKind] = useState<Kind>((initial.kind as Kind) ?? "mod");
  const [query, setQuery] = useState(initial.query ?? "");
  const [debounced, setDebounced] = useState(initial.query ?? "");
  const { target, setTarget, inst, instances } = useInstallTarget(initial.instance);
  const [version, setVersion] = useState<string>("");
  const [loader, setLoader] = useState<string>(initial.loader ?? "");
  const [sort, setSort] = useState("relevance");
  const [categories, setCategories] = useState<string[]>([]);
  const [allCats, setAllCats] = useState<{ name: string; project_type: string; header: string }[]>([]);
  const [hits, setHits] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [collecting, setCollecting] = useState<Hit | null>(null);
  const { versions } = useVersions(false, false);
  const reqId = useRef(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (inst) { setVersion(inst.minecraft); if (kind === "mod" || kind === "modpack") setLoader(inst.loader === "vanilla" ? "" : inst.loader); } }, [inst?.id, kind]);
  useEffect(() => { const h = setTimeout(() => setDebounced(query), 300); return () => clearTimeout(h); }, [query]);
  useEffect(() => { if (source === "modrinth") void fetchCategories().then(setAllCats).catch(() => setAllCats([])); }, [source]);
  useEffect(() => { if (kind === "world" && source === "modrinth") setSource(info?.curseforgeEnabled ? "curseforge" : "modrinth"); }, [kind, source, info]);

  const doSearch = async (offset: number) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const r = await api.search({ source, query: debounced, kind, gameVersion: version || null, loader: loader || null, categories, sort, offset, limit: 24 });
      if (id !== reqId.current) return;
      setHits(offset === 0 ? r.hits : [...hits, ...r.hits]);
      setTotal(r.total);
    } catch (e) {
      if (id === reqId.current) setError(errorMessage(e));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void doSearch(0); }, [source, kind, debounced, version, loader, sort, categories.join(",")]);

  const install = async (h: Hit) => {
    if (h.kind === "modpack") {
      setPlanning(h.id);
      try {
        toast({ level: "info", title: t("discover.installingPack", { name: h.title }) });
        const i = await api.modpackInstall(h.source, h.id, null);
        await useApp.getState().refreshInstances();
        toast({ level: "success", title: t("discover.packInstalled", { name: i.name }), action: { label: t("common.open"), run: () => go({ name: "instance", id: i.id }) } });
      } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
      setPlanning(null);
      return;
    }
    if (!inst) { toast({ level: "warning", title: t("discover.chooseInstance") }); return; }
    setPlanning(h.id);
    try { setPlan(await api.contentPlan(inst.id, h.source, h.id, null, h.kind === "world" ? "world" : h.kind, null)); } catch (e) { toast({ level: "error", title: t("discover.planFailed"), body: errorMessage(e) }); }
    setPlanning(null);
  };

  const catsForKind = useMemo(() => allCats.filter((c) => c.project_type === (kind === "datapack" ? "mod" : kind) && c.header === "categories").map((c) => c.name), [allCats, kind]);
  const kindsForSource = KINDS.filter((k) => source === "curseforge" || k !== "world");

  return (
    <div className="page">
      <PageHeader title={t("nav.discover")} subtitle={t("discover.subtitle")}
        actions={<Segmented label={t("discover.source")} value={source} onChange={setSource} options={[{ id: "modrinth", label: "Modrinth" }, { id: "curseforge", label: "CurseForge" }]} />} />
      {source === "curseforge" && !info?.curseforgeEnabled && (
        <Callout tone="info" title={t("discover.cfKeyTitle")}>{t("discover.cfKeyBody")} <a href="#" onClick={(e) => { e.preventDefault(); go({ name: "settings", section: "content" }); }}>{t("discover.cfKeyLink")}</a></Callout>
      )}
      <div className="row wrap" style={{ margin: "14px 0", gap: 6 }}>
        {kindsForSource.map((k) => <button key={k} className={`chip ${kind === k ? "active" : ""}`} onClick={() => { setKind(k); setCategories([]); }}>{t(`discover.kind.${k}`)}</button>)}
      </div>
      <div className="row" style={{ alignItems: "flex-start", gap: 18 }}>
        <div className="filters">
          <Card>
            <div className="col">
              <label className="field"><span className="label">{t("discover.installInto")}</span>
                <select className="select" value={target} onChange={(e) => setTarget(e.target.value)} disabled={kind === "modpack"}>
                  <option value="">{t("discover.noInstance")}</option>
                  {instances.filter((i) => !i.archived).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.minecraft} {i.loader})</option>)}
                </select>
              </label>
              <label className="field"><span className="label">{t("discover.gameVersion")}</span>
                <select className="select" value={version} onChange={(e) => setVersion(e.target.value)}>
                  <option value="">{t("discover.anyVersion")}</option>
                  {versions.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
                </select>
              </label>
              {(kind === "mod" || kind === "modpack") && (
                <label className="field"><span className="label">{t("create.loader")}</span>
                  <select className="select" value={loader} onChange={(e) => setLoader(e.target.value)}>
                    <option value="">{t("discover.anyLoader")}</option>
                    {["fabric", "quilt", "forge", "neoforge"].map((l) => <option key={l} value={l}>{t(`loader.${l}`)}</option>)}
                  </select>
                </label>
              )}
              <label className="field"><span className="label">{t("discover.sort")}</span>
                <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
                  {["relevance", "downloads", "follows", "newest", "updated"].map((s) => <option key={s} value={s}>{t(`discover.sort.${s}`)}</option>)}
                </select>
              </label>
            </div>
          </Card>
          {catsForKind.length > 0 && (
            <Card>
              <div className="field-label" style={{ marginBottom: 8 }}>{t("discover.categories")}</div>
              <div className="row wrap" style={{ gap: 6 }}>
                {catsForKind.map((c) => (
                  <button key={c} className={`chip ${categories.includes(c) ? "active" : ""}`} onClick={() => setCategories(categories.includes(c) ? categories.filter((x) => x !== c) : [...categories, c])}>{c}</button>
                ))}
              </div>
            </Card>
          )}
        </div>
        <div className="grow col" style={{ gap: 12 }}>
          <SearchInput value={query} onChange={setQuery} placeholder={t("discover.search", { kind: t(`discover.kind.${kind}`) })} autoFocus />
          {!loading && !error && <div className="small faint">{t("discover.results", { count: total })}</div>}
          {error ? <Callout tone="error" title={t("discover.error")}>{error}</Callout> : hits.length === 0 && loading ? <Spinner /> : hits.length === 0 ? (
            <Empty icon={<Compass size={26} />} title={t("discover.noResults")} />
          ) : (
            <>
              {hits.map((h) => (
                <Card key={h.source + h.id} pad={false} className="hit hover" onClick={() => go({ name: "project", source: h.source, id: h.id, instance: target || undefined })}>
                  <div className="thumb">{h.iconUrl ? <img src={h.iconUrl} alt="" loading="lazy" /> : <Package size={28} />}</div>
                  <div className="grow col" style={{ gap: 4 }}>
                    <div className="row"><strong className="ellipsis" style={{ fontSize: "1.05em" }}>{h.title}</strong>{h.author && <span className="small faint">{t("discover.by", { author: h.author })}</span>}</div>
                    <div className="small muted clamp-2">{h.description}</div>
                    <div className="meta">
                      <span><Download size={13} /> {compactNumber(h.downloads)}</span>
                      {h.follows > 0 && <span><Heart size={13} /> {compactNumber(h.follows)}</span>}
                      <span><Clock size={13} /> {relativeTime(isoToUnix(h.updated))}</span>
                      {h.categories.slice(0, 4).map((c) => <Badge key={c}>{c}</Badge>)}
                    </div>
                  </div>
                  <div className="col" onClick={(e) => e.stopPropagation()} style={{ alignItems: "flex-end" }}>
                    <Button variant="primary" size="sm" icon={<Plus size={14} />} loading={planning === h.id} onClick={() => install(h)}>
                      {h.kind === "modpack" ? t("discover.installPack") : inst ? t("discover.install") : t("discover.installEllipsis")}
                    </Button>
                    {h.kind !== "modpack" && <Button size="sm" variant="ghost" icon={<BookmarkPlus size={14} />} onClick={() => setCollecting(h)}>{t("discover.collect")}</Button>}
                  </div>
                </Card>
              ))}
              {hits.length < total && <Button loading={loading} onClick={() => doSearch(hits.length)}>{t("discover.loadMore")}</Button>}
            </>
          )}
        </div>
      </div>
      {plan && <PlanDialog plan={plan} onClose={() => setPlan(null)} />}
      {collecting && <AddToCollection hit={collecting} onClose={() => setCollecting(null)} />}
    </div>
  );
}

let catCache: { name: string; project_type: string; header: string }[] | null = null;
async function fetchCategories() {
  if (catCache) return catCache;
  catCache = await api.categories();
  return catCache;
}

export function AddToCollection({ hit, onClose }: { hit: { source: string; id: string; title: string; iconUrl: string | null; kind: string }; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<Collection[]>([]);
  const [name, setName] = useState("");
  useEffect(() => { void api.collections().then(setList); }, []);
  const add = async (c: Collection) => {
    if (c.items.some((i) => i.projectId === hit.id)) return onClose();
    await api.collectionSave({ ...c, items: [...c.items, { source: hit.source, projectId: hit.id, title: hit.title, iconUrl: hit.iconUrl, kind: hit.kind }] });
    toast({ level: "success", title: t("discover.addedToCollection", { name: c.name }) });
    onClose();
  };
  return (
    <Modal title={t("discover.collect")} onClose={onClose}>
      {list.map((c) => <div key={c.id} className="list-row clickable" onClick={() => add(c)}><div className="grow"><strong>{c.name}</strong><div className="tiny faint">{t("content.collectionItems", { count: c.items.length })}</div></div></div>)}
      <div className="row"><input className="input" placeholder={t("discover.newCollection")} value={name} onChange={(e) => setName(e.target.value)} />
        <Button variant="primary" disabled={!name.trim()} onClick={async () => add(await api.collectionSave({ id: "", name: name.trim(), description: "", items: [], createdAt: 0 }))}>{t("common.create")}</Button></div>
    </Modal>
  );
}
