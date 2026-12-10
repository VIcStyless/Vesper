import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, Heart, Package, ExternalLink, Clock, Scale, Users, Plus, BookmarkPlus, ChevronDown, ChevronRight } from "lucide-react";
import { useApp } from "../store/app";
import { go, useNav } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { ProjectDetail, ContentVersion, Plan, Hit } from "../lib/types";
import { bytes, compactNumber, isoDate } from "../lib/format";
import { Button, Card, Spinner, Tabs, Badge, Empty, Callout } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { PlanDialog } from "../components/Dialogs";
import { AddToCollection, useInstallTarget } from "./Discover";

export default function Project({ source, id, instance }: { source: string; id: string; instance?: string }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const back = useNav((s) => s.back);
  const [p, setP] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"description" | "gallery" | "versions" | "dependencies" | "related">("description");
  const { target, setTarget, inst, instances } = useInstallTarget(instance);
  const [versions, setVersions] = useState<ContentVersion[] | null>(null);
  const [onlyCompatible, setOnlyCompatible] = useState(true);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [img, setImg] = useState<string | null>(null);
  const [collect, setCollect] = useState(false);
  useEffect(() => { api.project(source, id).then(setP).catch((e) => setError(errorMessage(e))); }, [source, id]);
  useEffect(() => {
    setVersions(null);
    const mod = p?.kind === "mod" || p?.kind === "modpack";
    api.projectVersions(source, id, onlyCompatible && inst ? inst.minecraft : null, onlyCompatible && inst && mod && inst.loader !== "vanilla" ? inst.loader : null)
      .then(setVersions).catch(() => setVersions([]));
  }, [source, id, inst, onlyCompatible, p?.kind]);

  const install = async (versionId: string | null) => {
    if (!p) return;
    if (p.kind === "modpack") {
      setBusy(versionId ?? "main");
      try {
        const i = await api.modpackInstall(source, p.id, versionId);
        await useApp.getState().refreshInstances();
        toast({ level: "success", title: t("discover.packInstalled", { name: i.name }), action: { label: t("common.open"), run: () => go({ name: "instance", id: i.id }) } });
      } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
      setBusy(null);
      return;
    }
    if (!inst) { toast({ level: "warning", title: t("discover.chooseInstance") }); return; }
    setBusy(versionId ?? "main");
    try { setPlan(await api.contentPlan(inst.id, source, p.id, versionId, p.kind, null)); } catch (e) { toast({ level: "error", title: t("discover.planFailed"), body: errorMessage(e) }); }
    setBusy(null);
  };

  if (error) return <div className="page"><Callout tone="error" title={t("project.loadFailed")}>{error}</Callout></div>;
  if (!p) return <div className="page"><Spinner large /></div>;
  return (
    <div className="page">
      <button className="back-link" onClick={back}>← {t("common.back")}</button>
      <div className="row" style={{ gap: 20, alignItems: "flex-start", marginBottom: 20 }}>
        <div className="thumb xl">{p.iconUrl ? <img src={p.iconUrl} alt="" /> : <Package size={40} />}</div>
        <div className="grow col" style={{ gap: 6 }}>
          <div className="row"><h1>{p.title}</h1><Badge tone="primary">{t(`discover.kind.${p.kind}`)}</Badge><Badge>{p.source}</Badge></div>
          <div className="muted">{p.description}</div>
          <div className="row wrap small faint" style={{ gap: 14 }}>
            <span className="row"><Download size={14} /> {compactNumber(p.downloads)}</span>
            {p.follows > 0 && <span className="row"><Heart size={14} /> {compactNumber(p.follows)}</span>}
            {p.updated && <span className="row"><Clock size={14} /> {isoDate(p.updated)}</span>}
            {p.license && <span className="row"><Scale size={14} /> {p.license}</span>}
            {p.authors.length > 0 && <span className="row"><Users size={14} /> {p.authors.join(", ")}</span>}
          </div>
          <div className="row wrap" style={{ gap: 6 }}>{p.categories.map((c) => <Badge key={c}>{c}</Badge>)}{p.loaders.map((l) => <Badge key={l} tone={`loader-${l}`}>{l}</Badge>)}</div>
        </div>
        <Card style={{ width: 300 }}>
          <div className="col">
            {p.kind !== "modpack" && (
              <label className="field"><span className="label">{t("discover.installInto")}</span>
                <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">{t("discover.noInstance")}</option>
                  {instances.filter((i) => !i.archived).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.minecraft} {i.loader})</option>)}
                </select>
              </label>
            )}
            <Button variant="primary" icon={<Plus size={16} />} loading={busy === "main"} onClick={() => install(null)} disabled={p.kind !== "modpack" && !inst}>
              {p.kind === "modpack" ? t("discover.installPack") : t("project.installLatest")}
            </Button>
            {p.kind !== "modpack" && <Button variant="ghost" icon={<BookmarkPlus size={15} />} onClick={() => setCollect(true)}>{t("discover.collect")}</Button>}
            <div className="row wrap">{p.links.map((l) => <Button key={l.url} size="sm" variant="ghost" icon={<ExternalLink size={13} />} onClick={() => void openUrl(l.url)}>{l.label}</Button>)}</div>
            {(p.clientSide || p.serverSide) && <div className="tiny faint">{t("project.sides", { client: p.clientSide || "?", server: p.serverSide || "?" })}</div>}
          </div>
        </Card>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "description", label: t("project.description") },
        { id: "gallery", label: t("project.gallery"), count: p.gallery.length },
        { id: "versions", label: t("project.versions"), count: versions?.length },
        { id: "dependencies", label: t("project.dependencies") },
        { id: "related", label: t("project.related") },
      ]} />
      {tab === "description" && <Card><Markdown source={p.bodyFormat === "markdown" ? p.body : undefined} html={p.bodyFormat === "html" ? p.body : undefined} /></Card>}
      {tab === "gallery" && (p.gallery.length === 0 ? <Empty icon={<Package size={26} />} title={t("project.noGallery")} /> : (
        <div className="gallery">{p.gallery.map((g) => <figure key={g.url} style={{ margin: 0 }}><img src={g.url} alt={g.title ?? ""} loading="lazy" referrerPolicy="no-referrer" onClick={() => setImg(g.url)} />{g.title && <figcaption className="small muted">{g.title}</figcaption>}</figure>)}</div>
      ))}
      {tab === "versions" && (
        <div className="col">
          {inst && <label className="row small" style={{ cursor: "pointer" }}><input type="checkbox" checked={onlyCompatible} onChange={(e) => setOnlyCompatible(e.target.checked)} />{t("project.onlyCompatible", { name: inst.name })}</label>}
          {!versions ? <Spinner /> : versions.length === 0 ? <Empty icon={<Package size={26} />} title={t("project.noVersions")} /> : versions.slice(0, 100).map((v) => <VersionRow key={v.id} v={v} busy={busy === v.id} canInstall={p.kind === "modpack" || !!inst} onInstall={() => install(v.id)} />)}
        </div>
      )}
      {tab === "dependencies" && <Dependencies versions={versions} source={source} />}
      {tab === "related" && <Related p={p} />}
      {img && <div className="lightbox" onClick={() => setImg(null)}><img src={img} alt="" referrerPolicy="no-referrer" /></div>}
      {plan && <PlanDialog plan={plan} onClose={() => setPlan(null)} />}
      {collect && <AddToCollection hit={{ source, id: p.id, title: p.title, iconUrl: p.iconUrl, kind: p.kind }} onClose={() => setCollect(false)} />}
    </div>
  );
}

function VersionRow({ v, busy, canInstall, onInstall }: { v: ContentVersion; busy: boolean; canInstall: boolean; onInstall: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const file = v.files.find((f) => f.primary) ?? v.files[0];
  return (
    <Card pad={false}>
      <div className="list-row">
        <button className="btn ghost icon sm" aria-label={t("content.changelog")} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
        <div className="grow">
          <div className="row"><strong>{v.name}</strong><Badge tone={v.channel === "release" ? "success" : "warning"}>{t(`project.channel.${v.channel}`)}</Badge></div>
          <div className="tiny faint">{v.versionNumber} · {isoDate(v.date)} · {v.loaders.join(", ")} · {v.gameVersions.slice(0, 6).join(", ")}{v.gameVersions.length > 6 ? "…" : ""}{file ? ` · ${bytes(file.size)}` : ""}</div>
        </div>
        <span className="small faint">{compactNumber(v.downloads)}</span>
        <Button size="sm" loading={busy} disabled={!canInstall || !file?.url} onClick={onInstall}>{t("discover.install")}</Button>
      </div>
      {open && <div style={{ padding: "0 16px 14px 52px" }}>{v.changelog ? <Markdown source={v.changelog} /> : <span className="small muted">{t("project.noChangelog")}</span>}</div>}
    </Card>
  );
}

function Dependencies({ versions, source }: { versions: ContentVersion[] | null; source: string }) {
  const t = useT();
  const deps = useMemo(() => {
    const latest = versions?.[0];
    return latest?.dependencies.filter((d) => d.projectId) ?? [];
  }, [versions]);
  const [projects, setProjects] = useState<Record<string, ProjectDetail>>({});
  useEffect(() => {
    deps.slice(0, 20).forEach((d) => {
      if (d.projectId && !projects[d.projectId]) void api.project(source, d.projectId).then((p) => setProjects((s) => ({ ...s, [d.projectId!]: p }))).catch(() => undefined);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps, source]);
  if (!versions) return <Spinner />;
  if (deps.length === 0) return <Empty icon={<Package size={26} />} title={t("project.noDependencies")} />;
  return (
    <Card pad={false}>
      {deps.map((d) => {
        const p = projects[d.projectId!];
        return (
          <div key={d.projectId} className="list-row clickable" onClick={() => go({ name: "project", source, id: d.projectId! })}>
            <div className="thumb">{p?.iconUrl ? <img src={p.iconUrl} alt="" /> : <Package size={16} />}</div>
            <div className="grow"><strong>{p?.title ?? d.projectId}</strong><div className="tiny faint clamp-2">{p?.description}</div></div>
            <Badge tone={d.kind === "required" ? "danger" : d.kind === "incompatible" ? "warning" : undefined}>{t(`project.dep.${d.kind}`)}</Badge>
          </div>
        );
      })}
    </Card>
  );
}

function Related({ p }: { p: ProjectDetail }) {
  const t = useT();
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => {
    api.search({ source: p.source, query: "", kind: p.kind, categories: p.source === "modrinth" ? p.categories.slice(0, 1) : [], sort: "downloads", offset: 0, limit: 12 })
      .then((r) => setHits(r.hits.filter((h) => h.id !== p.id))).catch(() => setHits([]));
  }, [p]);
  if (!hits) return <Spinner />;
  return (
    <div className="grid auto">
      {hits.map((h) => (
        <Card key={h.id} onClick={() => go({ name: "project", source: h.source, id: h.id })}>
          <div className="row"><div className="thumb">{h.iconUrl ? <img src={h.iconUrl} alt="" /> : <Package size={16} />}</div><div className="grow"><strong className="ellipsis">{h.title}</strong><div className="tiny faint">{compactNumber(h.downloads)} {t("discover.downloads")}</div></div></div>
          <div className="small muted clamp-2" style={{ marginTop: 8 }}>{h.description}</div>
        </Card>
      ))}
    </div>
  );
}
