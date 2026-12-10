import { useEffect, useMemo, useState } from "react";
import { Users, Download, Trash2, RefreshCcw, Share2, ClipboardPaste, Package, Sparkles, Palette, Check } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import { writeText } from "../lib/clipboard";
import { parseTheme, type Theme } from "../theme/schema";
import { BUILTIN_THEMES } from "../theme/builtins";
import type { Hit, Collection, Loader } from "../lib/types";
import { compactNumber } from "../lib/format";
import { Button, Card, Empty, Modal, PageHeader, Spinner, Tabs, Badge, Callout } from "../components/ui";
import { ThemePreview } from "./Themes";

interface IndexTheme { theme: unknown; downloads?: number }
interface CommunityIndex { name?: string; themes?: IndexTheme[] }

function b64(s: string) { return btoa(String.fromCharCode(...new TextEncoder().encode(s))); }
function unb64(s: string) { return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))); }

interface Setup { v: 1; name: string; minecraft: string; loader: Loader; loaderVersion: string | null; profile: string | null; jvmArgs: string; content: { source: string; projectId: string; title: string; kind: string }[] }

export default function Community() {
  const t = useT();
  const [tab, setTab] = useState<"themes" | "share" | "recommended">("themes");
  return (
    <div className="page">
      <PageHeader title={t("nav.community")} subtitle={t("community.subtitle")} />
      <Callout tone="info">{t("community.noAccount")}</Callout>
      <div style={{ height: 14 }} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "themes", label: t("community.themes"), icon: <Palette size={15} /> }, { id: "share", label: t("community.share"), icon: <Share2 size={15} /> }, { id: "recommended", label: t("community.recommended"), icon: <Sparkles size={15} /> }]} />
      {tab === "themes" && <ThemeMarket />}
      {tab === "share" && <Sharing />}
      {tab === "recommended" && <Recommended />}
    </div>
  );
}

function ThemeMarket() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const userThemes = useApp((s) => s.userThemes);
  const settings = useApp((s) => s.settings);
  const [themes, setThemes] = useState<{ theme: Theme; origin: string; downloads?: number }[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const load = async () => {
    setThemes(null);
    const out: { theme: Theme; origin: string; downloads?: number }[] = [];
    const errs: string[] = [];
    const add = (idx: CommunityIndex, origin: string) => {
      for (const e of idx.themes ?? []) {
        const p = parseTheme(e.theme);
        if (p.ok) out.push({ theme: { ...p.theme, background: { type: p.theme.background.type === "aurora" ? "aurora" : "none", value: "", dim: 0.5, blur: 0 } }, origin, downloads: e.downloads });
        else errs.push(`${origin}: ${p.error}`);
      }
    };
    try { add(await (await fetch("/community/index.json")).json(), t("community.bundled")); } catch (e) { errs.push(errorMessage(e)); }
    try { const remote = await api.communityIndex(); if (remote) add(JSON.parse(remote), new URL(settings?.communityIndexUrl ?? "https://x").host); } catch (e) { errs.push(errorMessage(e)); }
    setThemes(out);
    setErrors(errs);
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [settings?.communityIndexUrl]);
  const installed = (id: string) => userThemes.find((u) => u.id === id);
  const install = async (th: Theme) => {
    if (BUILTIN_THEMES.some((b) => b.id === th.id)) return;
    await api.userThemeSave(th.id, JSON.stringify(th));
    await useApp.getState().refreshThemes();
    toast({ level: "success", title: t("themes.imported", { name: th.name }), action: { label: t("common.apply"), run: () => useApp.getState().setPrefs({ themeId: th.id }) } });
  };
  return (
    <div className="col">
      <div className="row"><span className="small muted grow">{settings?.communityIndexUrl ? t("community.remoteSource", { url: settings.communityIndexUrl }) : t("community.noRemote")}</span>
        <Button size="sm" variant="ghost" onClick={() => go({ name: "settings", section: "content" })}>{t("community.configure")}</Button>
        <Button size="sm" icon={<RefreshCcw size={14} />} onClick={load}>{t("common.refresh")}</Button></div>
      {errors.map((e, i) => <Callout key={i} tone="warning">{e}</Callout>)}
      {!themes ? <Spinner /> : themes.length === 0 ? <Empty icon={<Palette size={26} />} title={t("community.noThemes")} /> : (
        <div className="grid auto">
          {themes.map(({ theme, origin, downloads }) => {
            const have = installed(theme.id);
            const outdated = have && have.version !== theme.version;
            return (
              <Card key={origin + theme.id} pad={false} className="theme-card">
                <ThemePreview theme={theme} />
                <div style={{ padding: 12 }}>
                  <div className="row"><strong className="grow ellipsis">{theme.name}</strong><Badge>{origin}</Badge></div>
                  <div className="tiny faint clamp-2">{theme.description} {theme.author && `— ${theme.author}`}</div>
                  <div className="row" style={{ marginTop: 10 }}>
                    {!have ? <Button size="sm" variant="primary" icon={<Download size={14} />} onClick={() => install(theme)}>{t("community.install")}</Button>
                      : outdated ? <Button size="sm" variant="primary" icon={<RefreshCcw size={14} />} onClick={() => install(theme)}>{t("community.update", { version: theme.version })}</Button>
                      : <Badge tone="success"><Check size={11} /> {t("community.installed")}</Badge>}
                    {have && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={async () => { await api.userThemeDelete(theme.id); await useApp.getState().refreshThemes(); }}>{t("common.remove")}</Button>}
                    {downloads !== undefined && <span className="tiny faint">{compactNumber(downloads)}</span>}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Sharing() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { void api.collections().then(setCollections); }, []);
  const shareSetup = async (id: string) => {
    setBusy(id);
    try {
      const inst = instances.find((i) => i.id === id)!;
      const kinds = ["mod", "resourcepack", "shader"];
      const content = (await Promise.all(kinds.map((k) => api.contentList(id, k)))).flat().filter((e) => e.link && e.enabled).map((e) => ({ source: e.link!.source, projectId: e.link!.projectId, title: e.link!.title, kind: e.kind }));
      const setup: Setup = { v: 1, name: inst.name, minecraft: inst.minecraft, loader: inst.loader, loaderVersion: inst.loaderVersion, profile: inst.performanceProfile, jvmArgs: inst.java.jvmArgs, content };
      await writeText(`VESPER-SETUP:${b64(JSON.stringify(setup))}`);
      toast({ level: "success", title: t("community.setupCopied", { count: content.length }), body: t("community.setupPrivacy") });
    } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
    setBusy(null);
  };
  return (
    <div className="col">
      <div className="row"><Button variant="primary" icon={<ClipboardPaste size={15} />} onClick={() => setPaste(true)}>{t("community.importCode")}</Button><span className="small muted">{t("community.codeHint")}</span></div>
      <div className="grid cols-2" style={{ alignItems: "start" }}>
        <Card>
          <div className="card-title"><Package size={17} /><h3>{t("community.shareSetups")}</h3></div>
          <div className="small muted" style={{ marginBottom: 8 }}>{t("community.shareSetupsHint")}</div>
          {instances.length === 0 ? <div className="small muted">{t("library.emptyTitle")}</div> : instances.map((i) => (
            <div key={i.id} className="list-row"><div className="grow"><strong>{i.name}</strong><div className="tiny faint">{i.minecraft} · {i.loader}</div></div>
              <Button size="sm" icon={<Share2 size={14} />} loading={busy === i.id} onClick={() => shareSetup(i.id)}>{t("community.copyCode")}</Button></div>
          ))}
        </Card>
        <Card>
          <div className="card-title"><Users size={17} /><h3>{t("community.shareCollections")}</h3></div>
          {collections.length === 0 ? <div className="small muted">{t("content.noCollections")}</div> : collections.map((c) => (
            <div key={c.id} className="list-row"><div className="grow"><strong>{c.name}</strong><div className="tiny faint">{t("content.collectionItems", { count: c.items.length })}</div></div>
              <Button size="sm" icon={<Share2 size={14} />} onClick={async () => { await writeText(`VESPER-COLLECTION:${b64(JSON.stringify({ v: 1, name: c.name, description: c.description, items: c.items }))}`); toast({ level: "success", title: t("community.collectionCopied") }); }}>{t("community.copyCode")}</Button>
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={async () => { await api.collectionDelete(c.id); setCollections(await api.collections()); }} /></div>
          ))}
        </Card>
      </div>
      {paste && <PasteCode onClose={() => setPaste(false)} onCollections={async () => setCollections(await api.collections())} />}
    </div>
  );
}

function PasteCode({ onClose, onCollections }: { onClose: () => void; onCollections: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => {
    const c = code.trim();
    try {
      if (c.startsWith("VESPER-SETUP:")) return { kind: "setup" as const, data: JSON.parse(unb64(c.slice(13))) as Setup };
      if (c.startsWith("VESPER-COLLECTION:")) return { kind: "collection" as const, data: JSON.parse(unb64(c.slice(18))) as Omit<Collection, "id" | "createdAt"> };
      if (c.startsWith("VESPER-THEME:")) return { kind: "theme" as const, data: JSON.parse(unb64(c.slice(13))) as unknown };
    } catch { return null; }
    return null;
  }, [code]);
  const apply = async () => {
    if (!parsed) return;
    setBusy(true);
    setErr(null);
    try {
      if (parsed.kind === "theme") {
        const p = parseTheme(parsed.data);
        if (!p.ok) throw new Error(p.error);
        await api.userThemeSave(p.theme.id, JSON.stringify({ ...p.theme, background: { ...p.theme.background, value: "" } }));
        await useApp.getState().refreshThemes();
      } else if (parsed.kind === "collection") {
        const d = parsed.data;
        if (!d.name || !Array.isArray(d.items)) throw new Error("invalid collection");
        await api.collectionSave({ id: "", name: String(d.name).slice(0, 80), description: String(d.description ?? "").slice(0, 500), items: d.items.filter((i) => i && typeof i.projectId === "string" && ["modrinth", "curseforge"].includes(i.source)).slice(0, 500), createdAt: 0 });
        onCollections();
      } else {
        const s = parsed.data;
        if (s.v !== 1 || !s.minecraft) throw new Error("invalid setup");
        const inst = await api.createInstance({ name: String(s.name).slice(0, 80), minecraft: s.minecraft, loader: s.loader, loaderVersion: s.loaderVersion });
        if (s.profile || s.jvmArgs) await api.saveInstance({ ...inst, performanceProfile: s.profile, java: { ...inst.java, jvmArgs: String(s.jvmArgs ?? "") } });
        const col = await api.collectionSave({ id: "", name: `${s.name} (setup)`, description: "", items: s.content.map((c) => ({ ...c, iconUrl: null })), createdAt: 0 });
        await useApp.getState().refreshInstances();
        const plan = await api.collectionPlan(inst.id, col.id);
        await api.contentApply(plan);
        await api.collectionDelete(col.id);
        go({ name: "instance", id: inst.id });
      }
      toast({ level: "success", title: t("community.imported") });
      onClose();
    } catch (e) { setErr(errorMessage(e)); }
    setBusy(false);
  };
  return (
    <Modal title={t("community.importCode")} onClose={onClose} size="wide" footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!parsed} onClick={apply}>{t("community.import")}</Button></>}>
      <textarea className="input mono" rows={5} value={code} placeholder="VESPER-SETUP:… / VESPER-COLLECTION:… / VESPER-THEME:…" onChange={(e) => setCode(e.target.value)} />
      {parsed?.kind === "setup" && <Callout tone="info" title={parsed.data.name}>{t("community.setupPreview", { mc: parsed.data.minecraft, loader: parsed.data.loader, count: parsed.data.content.length })}</Callout>}
      {parsed?.kind === "collection" && <Callout tone="info" title={parsed.data.name}>{t("content.collectionItems", { count: parsed.data.items.length })}</Callout>}
      {parsed?.kind === "theme" && <Callout tone="info">{t("community.themeCode")}</Callout>}
      {code.trim() && !parsed && <Callout tone="warning">{t("community.unknownCode")}</Callout>}
      {err && <Callout tone="error">{err}</Callout>}
    </Modal>
  );
}

function Recommended() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const top = useMemo(() => [...instances].filter((i) => i.loader !== "vanilla").sort((a, b) => b.playtimeSecs - a.playtimeSecs)[0], [instances]);
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => {
    if (!top) { setHits([]); return; }
    void (async () => {
      const installed = new Set((await api.contentList(top.id, "mod").catch(() => [])).map((e) => e.link?.projectId).filter(Boolean));
      const r = await api.search({ source: "modrinth", query: "", kind: "mod", gameVersion: top.minecraft, loader: top.loader, sort: "follows", offset: 0, limit: 40 }).catch(() => null);
      setHits((r?.hits ?? []).filter((h) => !installed.has(h.id)).slice(0, 18));
    })();
  }, [top]);
  if (!top) return <Empty icon={<Sparkles size={26} />} title={t("community.noModdedInstance")} />;
  return (
    <div className="col">
      <div className="small muted">{t("community.recommendedFor", { name: top.name, mc: top.minecraft, loader: top.loader })}</div>
      {!hits ? <Spinner /> : (
        <div className="grid auto">
          {hits.map((h) => (
            <Card key={h.id} onClick={() => go({ name: "project", source: h.source, id: h.id, instance: top.id })}>
              <div className="row"><div className="thumb">{h.iconUrl ? <img src={h.iconUrl} alt="" /> : <Package size={16} />}</div><div className="grow"><strong className="ellipsis">{h.title}</strong><div className="tiny faint">{compactNumber(h.follows)} ♥ · {compactNumber(h.downloads)} ↓</div></div></div>
              <div className="small muted clamp-2" style={{ marginTop: 8 }}>{h.description}</div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
