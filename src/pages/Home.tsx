import { useEffect, useMemo, useState, type ReactNode } from "react";
import { UpdateAction } from "../components/AppUpdate";
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, rectSortingStrategy, arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  LayoutGrid, Plus, Check, Trash2, Maximize2, Clock, Star, Newspaper, Sparkles, Download, Coffee, Rocket, UserCircle, SlidersHorizontal,
  Cpu, Server, Stethoscope, PackageOpen, Library, ExternalLink, Gamepad2, Puzzle, Globe2,
} from "lucide-react";
import { useApp, activeAccount } from "../store/app";
import { go } from "../store/nav";
import type { Dashboard, Widget, WidgetSize, WidgetType } from "../store/prefs";
import { useT } from "../i18n";
import { AccountBadge, accountAvatar } from "../components/AccountBits";
import { LITE } from "../lib/edition";
import { api } from "../lib/ipc";
import type * as T from "../lib/types";
import { bytes, compactNumber, duration, relativeTime, isoDate } from "../lib/format";
import { Button, Card, Empty, IconButton, Prompt, Skeleton, Toggle, Badge, Progress, LoaderBadge } from "../components/ui";
import { PlayButton } from "../components/Shell";
import { InstanceIcon } from "../components/InstanceIcon";
import { ExtensionFrame } from "../ext/host";

const WIDGET_TYPES: WidgetType[] = ["hero", "recent", "favorites", "playtime", "news", "featured", "recentContent", "downloads", "java", "launcher", "account", "quickSettings", "system", "servers", "crashes"];
const SIZES: WidgetSize[] = ["s", "m", "l", "xl"];

/** Vesper Lite's home: a fixed, light layout with no network feeds or live system polling. */
const LITE_WIDGETS: Widget[] = [
  { id: "l-hero", type: "hero", size: "xl" },
  { id: "l-recent", type: "recent", size: "l" },
  { id: "l-account", type: "account", size: "s" },
  { id: "l-launcher", type: "launcher", size: "s" },
];

export default function Home() {
  return LITE ? <LiteHome /> : <CustomHome />;
}

function LiteHome() {
  return (
    <div className="page">
      <div className="dash-grid">
        {LITE_WIDGETS.map((w) => <div key={w.id} className={`widget size-${w.size}`}><WidgetBody type={w.type} size={w.size} /></div>)}
      </div>
    </div>
  );
}

function CustomHome() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const extensions = useApp((s) => s.extensions);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [naming, setNaming] = useState(false);
  const dash = prefs.dashboards.find((d) => d.id === prefs.activeDashboard) ?? prefs.dashboards[0];
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const update = (d: Dashboard) => setPrefs({ dashboards: prefs.dashboards.map((x) => (x.id === d.id ? d : x)) });
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = dash.widgets.findIndex((w) => w.id === e.active.id);
    const to = dash.widgets.findIndex((w) => w.id === e.over?.id);
    update({ ...dash, widgets: arrayMove(dash.widgets, from, to) });
  };
  const extWidgets = extensions.filter((e) => e.enabled).flatMap((e) => e.manifest.widgets.map((w) => ({ type: `ext:${e.manifest.id}/${w.id}` as WidgetType, title: w.title })));

  return (
    <div className="page">
      <div className="row between" style={{ marginBottom: 16 }}>
        <div className="row" role="tablist" aria-label={t("home.layouts")}>
          {prefs.dashboards.map((d) => (
            <button key={d.id} role="tab" aria-selected={d.id === dash.id} className={`chip ${d.id === dash.id ? "active" : ""}`} onClick={() => setPrefs({ activeDashboard: d.id })}>{d.name}</button>
          ))}
          {editing && <IconButton size="sm" label={t("home.newLayout")} icon={<Plus size={15} />} onClick={() => setNaming(true)} />}
        </div>
        <div className="row">
          {editing && (
            <>
              <Button size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)}>{t("home.addWidget")}</Button>
              {prefs.dashboards.length > 1 && (
                <Button size="sm" variant="danger" icon={<Trash2 size={15} />} onClick={() => {
                  const rest = prefs.dashboards.filter((d) => d.id !== dash.id);
                  setPrefs({ dashboards: rest, activeDashboard: rest[0].id });
                }}>{t("home.deleteLayout")}</Button>
              )}
            </>
          )}
          <Button size="sm" variant={editing ? "primary" : "ghost"} icon={editing ? <Check size={15} /> : <LayoutGrid size={15} />} onClick={() => setEditing(!editing)}>
            {editing ? t("home.doneEditing") : t("home.customize")}
          </Button>
        </div>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={dash.widgets.map((w) => w.id)} strategy={rectSortingStrategy}>
          <div className="dash-grid">
            {dash.widgets.map((w) => (
              <SortableWidget key={w.id} widget={w} editing={editing}
                onRemove={() => update({ ...dash, widgets: dash.widgets.filter((x) => x.id !== w.id) })}
                onResize={() => update({ ...dash, widgets: dash.widgets.map((x) => (x.id === w.id ? { ...x, size: SIZES[(SIZES.indexOf(x.size) + 1) % SIZES.length] } : x)) })} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      {dash.widgets.length === 0 && <Empty icon={<LayoutGrid size={26} />} title={t("home.emptyLayout")} action={<Button onClick={() => { setEditing(true); setAdding(true); }}>{t("home.addWidget")}</Button>} />}
      {adding && (
        <WidgetPicker
          extra={extWidgets}
          onClose={() => setAdding(false)}
          onPick={(type) => {
            update({ ...dash, widgets: [...dash.widgets, { id: `w-${Date.now().toString(36)}`, type, size: type === "hero" ? "xl" : "m" }] });
            setAdding(false);
          }}
        />
      )}
      {naming && (
        <Prompt title={t("home.newLayout")} label={t("home.layoutName")} confirmLabel={t("common.create")} onClose={() => setNaming(false)}
          onSubmit={(name) => {
            const id = `d-${Date.now().toString(36)}`;
            setPrefs({ dashboards: [...prefs.dashboards, { id, name, widgets: [{ id: `w-${id}`, type: "hero", size: "xl" }] }], activeDashboard: id });
          }} />
      )}
    </div>
  );
}

function SortableWidget({ widget, editing, onRemove, onResize }: { widget: Widget; editing: boolean; onRemove: () => void; onResize: () => void }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: widget.id, disabled: !editing });
  return (
    <div ref={setNodeRef} className={`widget size-${widget.size}`} style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 5 : undefined, opacity: isDragging ? 0.85 : 1 }}>
      <WidgetBody type={widget.type} size={widget.size} />
      {editing && (
        <div className="widget-edit" {...attributes} {...listeners} aria-label={t("home.dragWidget")}>
          <IconButton size="sm" variant="default" label={t("home.resize")} icon={<Maximize2 size={14} />} onPointerDown={(e) => e.stopPropagation()} onClick={onResize} />
          <IconButton size="sm" variant="default" label={t("common.remove")} icon={<Trash2 size={14} />} onPointerDown={(e) => e.stopPropagation()} onClick={onRemove} />
        </div>
      )}
    </div>
  );
}

function WidgetPicker({ onPick, onClose, extra }: { onPick: (t: WidgetType) => void; onClose: () => void; extra: { type: WidgetType; title: string }[] }) {
  const t = useT();
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide" role="dialog" aria-label={t("home.addWidget")}>
        <div className="modal-head"><h2>{t("home.addWidget")}</h2></div>
        <div className="modal-body">
          <div className="grid auto-sm">
            {WIDGET_TYPES.map((w) => (
              <Card key={w} onClick={() => onPick(w)}>
                <div style={{ fontWeight: 600 }}>{t(`widget.${w}`)}</div>
                <div className="small muted">{t(`widget.${w}.desc`)}</div>
              </Card>
            ))}
            {extra.map((w) => (
              <Card key={w.type} onClick={() => onPick(w.type)}>
                <div className="row" style={{ fontWeight: 600 }}><Puzzle size={15} />{w.title}</div>
                <div className="small muted">{t("widget.extension")}</div>
              </Card>
            ))}
          </div>
        </div>
        <div className="modal-foot"><Button onClick={onClose}>{t("common.close")}</Button></div>
      </div>
    </div>
  );
}

function W({ title, icon, action, children }: { title: string; icon: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <div className="card-title">{icon}<h3>{title}</h3>{action}</div>
      <div className="col grow" style={{ minHeight: 0 }}>{children}</div>
    </Card>
  );
}

export function WidgetBody({ type, size }: { type: WidgetType; size: WidgetSize }) {
  const t = useT();
  if (type.startsWith("ext:")) {
    const [extId, widgetId] = type.slice(4).split("/");
    return <ExtWidget extId={extId} widgetId={widgetId} />;
  }
  switch (type) {
    case "hero": return <HeroWidget />;
    case "recent": return <InstanceListWidget mode="recent" size={size} />;
    case "favorites": return <InstanceListWidget mode="favorites" size={size} />;
    case "playtime": return <PlaytimeWidget />;
    case "news": return <NewsWidget size={size} />;
    case "featured": return <FeaturedWidget size={size} />;
    case "recentContent": return <RecentContentWidget />;
    case "downloads": return <DownloadsWidget />;
    case "java": return <JavaWidget />;
    case "launcher": return <LauncherWidget />;
    case "account": return <AccountWidget />;
    case "quickSettings": return <QuickSettingsWidget />;
    case "system": return <SystemWidget />;
    case "servers": return <ServersWidget />;
    case "crashes": return <CrashesWidget />;
    default: return <W title={t("widget.unknown")} icon={<Puzzle size={16} />}><span className="muted">{type}</span></W>;
  }
}

function HeroWidget() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const prefs = useApp((s) => s.prefs);
  const account = activeAccount(useApp((s) => s.accounts));
  const last = useMemo(() => [...instances].filter((i) => !i.archived).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || Number(b.favorite) - Number(a.favorite) || b.createdAt - a.createdAt)[0], [instances]);
  const [lastWorld, setLastWorld] = useState<T.WorldInfo | null>(null);
  useEffect(() => {
    setLastWorld(null);
    if (!last?.lastPlayed || !supportsQuickPlay(last.minecraft)) return;
    void api.worlds(last.id).then((w) => setLastWorld(w.find((x) => x.lastPlayed) ?? null)).catch(() => undefined);
  }, [last?.id, last?.lastPlayed, last?.minecraft]);
  const running = useApp((s) => (last ? !!s.running[last.id] : false));
  const hour = new Date().getHours();
  const greeting = prefs.welcome.title || t(hour < 12 ? "home.morning" : hour < 19 ? "home.afternoon" : "home.evening", { name: account?.name ?? t("home.player") });
  return (
    <Card className="hero-card">
      <svg className="hero-block" viewBox="-220 -260 440 520" aria-hidden>
        <path d="M0 -250 L216 -125 L0 0 L-216 -125 Z" fill="color-mix(in srgb, var(--primary) 55%, white)" opacity="0.9" />
        <path d="M-216 -125 L0 0 L0 250 L-216 125 Z" fill="var(--primary)" opacity="0.75" />
        <path d="M216 -125 L0 0 L0 250 L216 125 Z" fill="var(--secondary)" opacity="0.7" />
      </svg>
      {prefs.welcome.enabled && <div className="greeting">{greeting}</div>}
      <div className="muted" style={{ marginTop: 4, marginBottom: 22 }}>
        {prefs.welcome.subtitle || (last ? (last.lastPlayed ? t("home.lastPlayed", { name: last.name, when: relativeTime(last.lastPlayed) }) : t("home.readyToPlay", { name: last.name })) : t("home.noInstances"))}
      </div>
      <div className="row wrap">
        {last ? (
          <>
            <PlayButton id={last.id} hero />
            {lastWorld && !running && (
              <Button size="lg" icon={<Globe2 size={18} />} onClick={() => void useApp.getState().launch(last.id, { world: lastWorld.folder })} title={t("home.continueWorldHint")}>
                {t("home.continueWorld", { world: lastWorld.name })}
              </Button>
            )}
            <div className="row" style={{ marginLeft: 6 }}>
              <InstanceIcon icon={last.icon} id={last.id} size="sm" />
              <div>
                <div style={{ fontWeight: 650 }}>{last.name}</div>
                <div className="row tiny"><span className="faint">{last.minecraft}</span><LoaderBadge loader={last.loader} /></div>
              </div>
            </div>
          </>
        ) : (
          <Button variant="play" className="hero" icon={<Plus size={20} />} onClick={() => useApp.getState().set({ createOpen: true })}>{t("home.createFirst")}</Button>
        )}
      </div>
    </Card>
  );
}

/** Quick Play into a world exists since 23w14a / 1.20 (and every year-numbered release). */
export function supportsQuickPlay(mc: string): boolean {
  const snap = /^(\d{2})w(\d{2})[a-z]$/.exec(mc);
  if (snap) return Number(snap[1]) > 23 || (Number(snap[1]) === 23 && Number(snap[2]) >= 14);
  const m = /^(\d+)\.(\d+)/.exec(mc);
  if (!m) return false;
  return m[1] === "1" ? Number(m[2]) >= 20 : Number(m[1]) >= 24;
}

function InstanceListWidget({ mode, size }: { mode: "recent" | "favorites"; size: WidgetSize }) {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const list = useMemo(() => {
    const base = instances.filter((i) => !i.archived && (mode === "recent" ? i.lastPlayed : i.favorite));
    return base.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, size === "xl" ? 8 : size === "l" ? 6 : 4);
  }, [instances, mode, size]);
  return (
    <W title={t(mode === "recent" ? "widget.recent" : "widget.favorites")} icon={mode === "recent" ? <Clock size={16} /> : <Star size={16} />}
      action={<Button size="sm" variant="ghost" onClick={() => go({ name: "library" })}>{t("common.viewAll")}</Button>}>
      {list.length === 0 ? <div className="muted small">{t(mode === "recent" ? "home.noRecent" : "home.noFavorites")}</div> : (
        <div className="list">
          {list.map((i) => (
            <div key={i.id} className="list-row clickable" onClick={() => go({ name: "instance", id: i.id })}>
              <InstanceIcon icon={i.icon} id={i.id} size="sm" />
              <div className="grow">
                <div className="ellipsis" style={{ fontWeight: 600 }}>{i.name}</div>
                <div className="tiny faint">{i.minecraft} · {duration(i.playtimeSecs)} · {relativeTime(i.lastPlayed)}</div>
              </div>
              <div onClick={(e) => e.stopPropagation()}><PlayButton id={i.id} size="sm" /></div>
            </div>
          ))}
        </div>
      )}
    </W>
  );
}

function PlaytimeWidget() {
  const t = useT();
  const [stats, setStats] = useState<T.PlayStats | null>(null);
  useEffect(() => { void api.playStats(14).then(setStats).catch(() => undefined); }, []);
  const days = useMemo(() => {
    const out: { day: string; secs: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      out.push({ day: key, secs: stats?.perDay.find(([k]) => k === key)?.[1] ?? 0 });
    }
    return out;
  }, [stats]);
  const max = Math.max(1, ...days.map((d) => d.secs));
  return (
    <W title={t("widget.playtime")} icon={<Gamepad2 size={16} />}>
      {!stats ? <Skeleton h={90} /> : (
        <>
          <div className="row" style={{ gap: 24 }}>
            <div className="stat"><span className="value">{duration(stats.totalSecs)}</span><span className="label">{t("home.totalPlaytime")}</span></div>
            <div className="stat"><span className="value">{stats.sessions}</span><span className="label">{t("home.sessions")}</span></div>
          </div>
          <div className="chart-bars" role="img" aria-label={t("home.last14")}>
            {days.map((d) => <div key={d.day} style={{ height: `${(d.secs / max) * 100}%` }} title={`${d.day}: ${duration(d.secs)}`} />)}
          </div>
          <div className="tiny faint">{t("home.last14")}</div>
        </>
      )}
    </W>
  );
}

function NewsWidget({ size }: { size: WidgetSize }) {
  const t = useT();
  const [news, setNews] = useState<T.NewsItem[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { api.news().then(setNews).catch(() => setError(true)); }, []);
  const n = size === "xl" ? 6 : size === "l" ? 4 : 3;
  return (
    <W title={t("widget.news")} icon={<Newspaper size={16} />}>
      {error ? <div className="muted small">{t("home.newsError")}</div> : !news ? <Skeleton h={120} /> : (
        <div className="list">
          {news.slice(0, n).map((item) => (
            <div key={item.id} className="list-row clickable" onClick={() => item.link ? void openUrl(item.link) : go({ name: "tools", tool: `patch:${item.contentPath ?? ""}` })}>
              {item.image ? <img className="thumb lg" src={item.image} alt="" /> : <div className="thumb lg"><Newspaper size={20} /></div>}
              <div className="grow">
                <div className="row"><span className="ellipsis" style={{ fontWeight: 600 }}>{item.title}</span>{item.kind !== "news" && <Badge tone={item.kind === "release" ? "success" : "warning"}>{t(`version.type.${item.kind}`)}</Badge>}</div>
                <div className="small muted clamp-2">{item.text}</div>
                <div className="tiny faint">{isoDate(item.date)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </W>
  );
}

function FeaturedWidget({ size }: { size: WidgetSize }) {
  const t = useT();
  const [kind, setKind] = useState<"modpack" | "mod">("modpack");
  const [hits, setHits] = useState<T.Hit[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setHits(null);
    api.search({ source: "modrinth", query: "", kind, sort: "follows", offset: 0, limit: 8 }).then((r) => setHits(r.hits)).catch(() => setError(true));
  }, [kind]);
  return (
    <W title={t("widget.featured")} icon={<Sparkles size={16} />}
      action={<div className="seg"><button className={kind === "modpack" ? "active" : ""} onClick={() => setKind("modpack")}>{t("discover.kind.modpack")}</button><button className={kind === "mod" ? "active" : ""} onClick={() => setKind("mod")}>{t("discover.kind.mod")}</button></div>}>
      {error ? <div className="muted small">{t("discover.error")}</div> : !hits ? <Skeleton h={120} /> : (
        <div className="grid" style={{ gridTemplateColumns: size === "xl" ? "repeat(4, 1fr)" : "repeat(2, 1fr)" }}>
          {hits.slice(0, size === "xl" ? 8 : 4).map((h) => (
            <div key={h.id} className="list-row clickable" onClick={() => go({ name: "project", source: h.source, id: h.id })}>
              <div className="thumb">{h.iconUrl ? <img src={h.iconUrl} alt="" /> : <PackageOpen size={18} />}</div>
              <div className="grow"><div className="ellipsis" style={{ fontWeight: 600 }}>{h.title}</div><div className="tiny faint">{compactNumber(h.downloads)} {t("discover.downloads")}</div></div>
            </div>
          ))}
        </div>
      )}
    </W>
  );
}

function RecentContentWidget() {
  const t = useT();
  const instances = useApp((s) => s.instances);
  const [items, setItems] = useState<(T.ContentEntry & { instance: string })[] | null>(null);
  useEffect(() => {
    const recent = [...instances].sort((a, b) => (b.lastPlayed ?? b.createdAt) - (a.lastPlayed ?? a.createdAt)).slice(0, 5);
    Promise.all(recent.flatMap((i) => ["mod", "resourcepack", "shader"].map((k) => api.contentList(i.id, k).then((l) => l.map((e) => ({ ...e, instance: i.name }))).catch(() => []))))
      .then((lists) => setItems(lists.flat().filter((e) => e.link).sort((a, b) => (b.link?.installedAt ?? 0) - (a.link?.installedAt ?? 0)).slice(0, 6)));
  }, [instances]);
  return (
    <W title={t("widget.recentContent")} icon={<Library size={16} />}>
      {!items ? <Skeleton h={100} /> : items.length === 0 ? <div className="muted small">{t("home.noRecentContent")}</div> : (
        <div className="list">
          {items.map((e) => (
            <div key={e.instance + e.relPath} className="list-row">
              <div className="thumb">{e.link?.iconUrl ? <img src={e.link.iconUrl} alt="" /> : <PackageOpen size={16} />}</div>
              <div className="grow"><div className="ellipsis" style={{ fontWeight: 600 }}>{e.title}</div><div className="tiny faint">{e.instance} · {relativeTime(e.link?.installedAt)}</div></div>
            </div>
          ))}
        </div>
      )}
    </W>
  );
}

function DownloadsWidget() {
  const t = useT();
  const jobs = Object.values(useApp((s) => s.jobs)).sort((a, b) => b.startedAt - a.startedAt).slice(0, 4);
  return (
    <W title={t("widget.downloads")} icon={<Download size={16} />} action={<Button size="sm" variant="ghost" onClick={() => go({ name: "downloads" })}>{t("common.viewAll")}</Button>}>
      {jobs.length === 0 ? <div className="muted small">{t("downloads.empty")}</div> : jobs.map((j) => (
        <div key={j.id} className="col" style={{ gap: 4 }}>
          <div className="row small"><span className="ellipsis grow">{j.title}</span><Badge tone={j.state === "failed" ? "danger" : j.state === "completed" ? "success" : "primary"}>{t(`downloads.state.${j.state}`)}</Badge></div>
          {j.state === "running" && <Progress value={j.bytesDone / Math.max(1, j.bytesTotal)} />}
        </div>
      ))}
    </W>
  );
}

function JavaWidget() {
  const t = useT();
  const [list, setList] = useState<T.JavaInstall[] | null>(null);
  useEffect(() => { void api.javaDetect().then(setList).catch(() => setList([])); }, []);
  return (
    <W title={t("widget.java")} icon={<Coffee size={16} />} action={<Button size="sm" variant="ghost" onClick={() => go({ name: "java" })}>{t("common.manage")}</Button>}>
      {!list ? <Skeleton h={40} /> : list.length === 0 ? <div className="small muted">{t("java.noneFound")}</div> : (
        <div className="row wrap">{Array.from(new Set(list.map((j) => j.major))).map((m) => <Badge key={m} tone="primary">Java {m}</Badge>)}</div>
      )}
      <div className="tiny faint">{t("home.javaAuto")}</div>
    </W>
  );
}

function LauncherWidget() {
  const t = useT();
  const info = useApp((s) => s.info);
  const update = useApp((s) => s.launcherUpdate);
  return (
    <W title={t("widget.launcher")} icon={<Rocket size={16} />} action={<Button size="sm" variant="ghost" onClick={() => go({ name: "settings", section: "about" })}>{t("common.details")}</Button>}>
      <div className="stat"><span className="value">v{info?.version}</span><span className="label">{t("home.installedVersion")}</span></div>
      {update?.newer ? <div className="col" style={{ gap: 8 }}><Badge tone="success">{t("about.available", { version: update.latest ?? "" })}</Badge><UpdateAction compact /></div>
        : <div className="tiny faint">{update?.latest ? t("about.currentLatest", { version: update.latest }) : t("about.neverChecked")}</div>}
    </W>
  );
}

function AccountWidget() {
  const t = useT();
  const account = activeAccount(useApp((s) => s.accounts));
  return (
    <W title={t("widget.account")} icon={<UserCircle size={16} />}>
      {account ? (
        <div className="row">
          <img className="thumb" src={accountAvatar(account, "avatar", 64)} alt="" referrerPolicy="no-referrer" />
          <div className="grow"><div style={{ fontWeight: 600 }}>{account.name}</div><div style={{ marginTop: 2 }}><AccountBadge account={account} /></div></div>
        </div>
      ) : <Button size="sm" variant="primary" onClick={() => useApp.getState().set({ loginOpen: true })}>{t("accounts.signIn")}</Button>}
    </W>
  );
}

function QuickSettingsWidget() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const save = useApp((s) => s.saveSettings);
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  if (!settings) return null;
  return (
    <W title={t("widget.quickSettings")} icon={<SlidersHorizontal size={16} />}>
      <div className="row between small"><span>{t("settings.showSnapshots")}</span><Toggle label={t("settings.showSnapshots")} checked={settings.showSnapshots} onChange={(v) => void save({ ...settings, showSnapshots: v })} /></div>
      <div className="row between small"><span>{t("settings.gamemode")}</span><Toggle label={t("settings.gamemode")} checked={settings.launchWithGamemode} onChange={(v) => void save({ ...settings, launchWithGamemode: v })} /></div>
      <div className="row between small"><span>{t("settings.reducedMotion")}</span><Toggle label={t("settings.reducedMotion")} checked={prefs.reducedMotion} onChange={(v) => setPrefs({ reducedMotion: v })} /></div>
      <div className="row between small"><span>{t("settings.animatedBackground")}</span><Toggle label={t("settings.animatedBackground")} checked={prefs.animatedBackground} onChange={(v) => setPrefs({ animatedBackground: v })} /></div>
    </W>
  );
}

function SystemWidget() {
  const t = useT();
  const [m, setM] = useState<T.Metrics | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () => api.systemMetrics().then((x) => alive && setM(x)).catch(() => undefined);
    void tick();
    const iv = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  return (
    <W title={t("widget.system")} icon={<Cpu size={16} />} action={<Button size="sm" variant="ghost" onClick={() => go({ name: "performance" })}>{t("common.details")}</Button>}>
      {!m ? <Skeleton h={50} /> : (
        <>
          <div className="meter"><div className="row between small"><span>CPU</span><span>{m.cpuPercent.toFixed(0)}%</span></div><Progress value={m.cpuPercent / 100} /></div>
          <div className="meter"><div className="row between small"><span>RAM</span><span>{bytes(m.usedMemoryMb * 1048576)} / {bytes(m.totalMemoryMb * 1048576)}</span></div><Progress value={m.usedMemoryMb / m.totalMemoryMb} /></div>
          {m.gpuBusyPercent !== null && <div className="meter"><div className="row between small"><span>GPU</span><span>{m.gpuBusyPercent}%</span></div><Progress value={m.gpuBusyPercent / 100} /></div>}
        </>
      )}
    </W>
  );
}

function ServersWidget() {
  const t = useT();
  const [servers, setServers] = useState<T.Server[] | null>(null);
  useEffect(() => { void api.servers().then((s) => setServers(s.filter((x) => x.favorite).slice(0, 5))).catch(() => setServers([])); }, []);
  return (
    <W title={t("widget.servers")} icon={<Server size={16} />} action={<Button size="sm" variant="ghost" onClick={() => go({ name: "servers" })}>{t("common.viewAll")}</Button>}>
      {!servers ? <Skeleton h={60} /> : servers.length === 0 ? <div className="small muted">{t("servers.noFavorites")}</div> : servers.map((s) => (
        <div key={s.id} className="row small">
          <span className="dot" style={{ background: s.lastStatus?.online ? "var(--success)" : "var(--text-faint)" }} />
          <span className="grow ellipsis">{s.name}</span>
          <span className="faint">{s.lastStatus?.online ? `${s.lastStatus.playersOnline ?? "?"}/${s.lastStatus.playersMax ?? "?"}` : "—"}</span>
        </div>
      ))}
    </W>
  );
}

function CrashesWidget() {
  const t = useT();
  const [list, setList] = useState<T.CrashSummary[] | null>(null);
  const instances = useApp((s) => s.instances);
  useEffect(() => { void api.crashes().then((c) => setList(c.slice(0, 4))).catch(() => setList([])); }, []);
  return (
    <W title={t("widget.crashes")} icon={<Stethoscope size={16} />}>
      {!list ? <Skeleton h={60} /> : list.length === 0 ? <div className="small muted">{t("diagnostics.noCrashes")}</div> : list.map((c) => (
        <div key={c.id} className="list-row clickable" onClick={() => go({ name: "diagnostics", crash: c.id })}>
          <div className="grow"><div className="small ellipsis" style={{ fontWeight: 600 }}>{c.summary}</div><div className="tiny faint">{instances.find((i) => i.id === c.instanceId)?.name ?? c.instanceId} · {relativeTime(c.createdAt)}</div></div>
          <ExternalLink size={14} />
        </div>
      ))}
    </W>
  );
}

function ExtWidget({ extId, widgetId }: { extId: string; widgetId: string }) {
  const t = useT();
  const ext = useApp((s) => s.extensions.find((e) => e.manifest.id === extId && e.enabled));
  const w = ext?.manifest.widgets.find((x) => x.id === widgetId);
  if (!ext || !w) return <W title={t("widget.extension")} icon={<Puzzle size={16} />}><span className="small muted">{t("extensions.widgetUnavailable")}</span></W>;
  return (
    <W title={w.title} icon={<Puzzle size={16} />}>
      <ExtensionFrame ext={ext} entry={w.entry} height={w.height ?? 180} />
    </W>
  );
}
