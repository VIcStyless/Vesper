import { useEffect, useMemo, useState, type ReactNode } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Plus, Compass, Server, Newspaper, ChevronRight, Clock, Star, Library as LibraryIcon, FolderOpen, ArrowRight } from "lucide-react";
import { useApp, activeAccount } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api } from "../lib/ipc";
import type { Instance, NewsItem } from "../lib/types";
import { duration, isoDate, relativeTime } from "../lib/format";
import { Badge, Button, Empty, LoaderBadge, Skeleton } from "../components/ui";
import { PlayButton } from "../components/Shell";
import { InstanceIcon, iconColor } from "../components/InstanceIcon";
import { WidgetBody } from "../pages/Home";

// ------------------------------------------------------------------ shared data

function useLibrary() {
  const instances = useApp((s) => s.instances);
  return useMemo(() => {
    const active = instances.filter((i) => !i.archived);
    const recent = [...active].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || b.createdAt - a.createdAt);
    return { active, recent, last: recent.find((i) => i.lastPlayed) ?? recent[0] ?? null, favorites: active.filter((i) => i.favorite) };
  }, [instances]);
}

function useNews() {
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { api.news().then(setNews).catch(() => setError(true)); }, []);
  return { news, error };
}

/** The newest screenshot of an instance, as an image URL (or null). */
function useCover(inst: Instance | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!inst) return;
    let alive = true;
    api.screenshots(inst.id).then((s) => {
      const newest = [...s].sort((a, b) => b.modified - a.modified)[0];
      if (alive && newest) setUrl(convertFileSrc(newest.path));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [inst?.id]);
  return url;
}

function greetingKey() {
  const h = new Date().getHours();
  return h < 12 ? "home.morning" : h < 19 ? "home.afternoon" : "home.evening";
}

const openNews = (item: NewsItem) => (item.link ? void openUrl(item.link) : go({ name: "tools", tool: `patch:${item.contentPath ?? ""}` }));
const create = () => useApp.getState().set({ createOpen: true });

function EmptyLibrary() {
  const t = useT();
  return <Empty icon={<LibraryIcon size={26} />} title={t("library.emptyTitle")} body={t("library.emptyBody")} action={<Button variant="primary" icon={<Plus size={16} />} onClick={create}>{t("library.new")}</Button>} />;
}

// ------------------------------------------------------------------ Nexus: gaming library

function CoverCard({ inst }: { inst: Instance }) {
  const t = useT();
  const running = useApp((s) => !!s.running[inst.id]);
  const color = iconColor(inst.icon);
  return (
    <div className="nx-cover" role="button" tabIndex={0} aria-label={inst.name} onClick={() => go({ name: "instance", id: inst.id })}
      onKeyDown={(e) => { if (e.key === "Enter") go({ name: "instance", id: inst.id }); }}
      style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${color} 55%, #000) 0%, color-mix(in srgb, var(--primary) 30%, #05060a) 70%)` }}>
      <div className="nx-cover-art"><InstanceIcon icon={inst.icon} id={inst.id} size="lg" /></div>
      {inst.favorite && <Star className="nx-fav" size={15} fill="var(--accent)" color="var(--accent)" />}
      {running && <span className="nx-live">{t("launch.running")}</span>}
      <div className="nx-cover-info">
        <div className="nx-cover-title">{inst.name}</div>
        <div className="nx-cover-meta">{inst.minecraft} · {t(`loader.${inst.loader}`)}</div>
      </div>
      <div className="nx-cover-play" onClick={(e) => e.stopPropagation()}><PlayButton id={inst.id} size="sm" /></div>
    </div>
  );
}

function Shelf({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="nx-shelf">
      <div className="nx-shelf-head"><h2>{title}</h2>{action}</div>
      <div className="nx-shelf-row">{children}</div>
    </section>
  );
}

export function NexusHome() {
  const t = useT();
  const { recent, last, favorites, active } = useLibrary();
  const cover = useCover(last);
  const { news } = useNews();
  return (
    <div className="page nx-home">
      {last ? (
        <section className="nx-hero" style={cover ? { backgroundImage: `linear-gradient(90deg, var(--bg) 8%, color-mix(in srgb, var(--bg) 55%, transparent) 55%, transparent), url("${cover}")` } : undefined}>
          {!cover && <div className="nx-hero-glow" style={{ background: `radial-gradient(60% 90% at 80% 30%, color-mix(in srgb, ${iconColor(last.icon)} 45%, transparent), transparent 70%)` }} />}
          <div className="nx-hero-body">
            <div className="nx-kicker">{last.lastPlayed ? t("xp.nexus.continue") : t("xp.nexus.ready")}</div>
            <h1>{last.name}</h1>
            <div className="row wrap" style={{ gap: 8 }}>
              <Badge>{last.minecraft}</Badge><LoaderBadge loader={last.loader} version={last.loaderVersion} />
              <span className="small muted"><Clock size={13} /> {duration(last.playtimeSecs)}</span>
              {last.lastPlayed && <span className="small muted">{t("library.playedAgo", { when: relativeTime(last.lastPlayed) })}</span>}
            </div>
            <div className="row" style={{ gap: 10, marginTop: 18 }}>
              <PlayButton id={last.id} hero />
              <Button size="lg" onClick={() => go({ name: "instance", id: last.id })}>{t("xp.details")}</Button>
            </div>
          </div>
          {!cover && <div className="nx-hero-art"><InstanceIcon icon={last.icon} id={last.id} size="lg" /></div>}
        </section>
      ) : <EmptyLibrary />}
      {recent.length > 0 && (
        <Shelf title={t("xp.nexus.recent")} action={<Button size="sm" variant="ghost" onClick={() => go({ name: "library" })}>{t("common.viewAll")} <ChevronRight size={14} /></Button>}>
          {recent.slice(0, 12).map((i) => <CoverCard key={i.id} inst={i} />)}
        </Shelf>
      )}
      {favorites.length > 0 && <Shelf title={t("xp.nexus.favorites")}>{favorites.map((i) => <CoverCard key={i.id} inst={i} />)}</Shelf>}
      {active.length > 0 && (
        <Shelf title={t("xp.nexus.add")}>
          <button className="nx-tile" onClick={create}><Plus size={26} /><span>{t("library.new")}</span></button>
          <button className="nx-tile" onClick={() => go({ name: "discover", kind: "modpack" })}><Compass size={26} /><span>{t("xp.nexus.modpacks")}</span></button>
          <button className="nx-tile" onClick={() => go({ name: "servers" })}><Server size={26} /><span>{t("nav.servers")}</span></button>
        </Shelf>
      )}
      {news && news.length > 0 && (
        <Shelf title={t("widget.news")}>
          {news.slice(0, 8).map((n) => (
            <button key={n.id} className="nx-news" onClick={() => openNews(n)}>
              {n.image ? <img src={n.image} alt="" /> : <div className="nx-news-ph"><Newspaper size={26} /></div>}
              <div className="nx-news-title">{n.title}</div>
              <div className="tiny faint">{isoDate(n.date)}</div>
            </button>
          ))}
        </Shelf>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Command: control center

function InstanceTable({ list }: { list: Instance[] }) {
  const t = useT();
  const running = useApp((s) => s.running);
  return (
    <table className="cmd-table">
      <thead><tr><th>{t("xp.col.name")}</th><th>{t("xp.col.version")}</th><th>{t("xp.col.loader")}</th><th className="num">{t("xp.col.playtime")}</th><th className="num">{t("xp.col.last")}</th><th /></tr></thead>
      <tbody>
        {list.map((i) => (
          <tr key={i.id} onClick={() => go({ name: "instance", id: i.id })} className={running[i.id] ? "live" : ""}>
            <td><span className="row" style={{ gap: 8 }}><InstanceIcon icon={i.icon} id={i.id} size="sm" /><span className="ellipsis">{i.name}</span>{i.favorite && <Star size={12} fill="var(--accent)" color="var(--accent)" />}</span></td>
            <td className="mono">{i.minecraft}</td>
            <td>{t(`loader.${i.loader}`)}{i.loaderVersion ? <span className="faint"> {i.loaderVersion}</span> : null}</td>
            <td className="num mono">{duration(i.playtimeSecs)}</td>
            <td className="num">{relativeTime(i.lastPlayed)}</td>
            <td className="num" onClick={(e) => e.stopPropagation()}><PlayButton id={i.id} size="sm" /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CommandHome() {
  const t = useT();
  const { recent } = useLibrary();
  return (
    <div className="page wide cmd-home">
      <div className="cmd-head">
        <h1>{t("xp.command.title")}</h1>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" icon={<Plus size={14} />} onClick={create}>{t("library.new")}</Button>
          <Button size="sm" icon={<Compass size={14} />} onClick={() => go({ name: "discover" })}>{t("nav.discover")}</Button>
        </div>
      </div>
      <div className="cmd-grid">
        <div className="cmd-panel span-4"><WidgetBody type="system" size="m" /></div>
        <div className="cmd-panel span-4"><WidgetBody type="downloads" size="m" /></div>
        <div className="cmd-panel span-4"><WidgetBody type="account" size="m" /></div>
        <div className="cmd-panel span-8">
          <div className="cmd-panel-title">{t("xp.command.instances")} <span className="faint">{recent.length}</span></div>
          {recent.length ? <InstanceTable list={recent.slice(0, 12)} /> : <EmptyLibrary />}
        </div>
        <div className="cmd-panel span-4"><WidgetBody type="crashes" size="m" /></div>
        <div className="cmd-panel span-4"><WidgetBody type="servers" size="m" /></div>
        <div className="cmd-panel span-4"><WidgetBody type="java" size="m" /></div>
        <div className="cmd-panel span-4"><WidgetBody type="playtime" size="m" /></div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Atelier: editorial

export function AtelierHome() {
  const t = useT();
  const { recent, last } = useLibrary();
  const { news, error } = useNews();
  const account = activeAccount(useApp((s) => s.accounts));
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return (
    <div className="page at-home">
      <header className="at-masthead">
        <div className="at-date">{today}</div>
        <h1>{t(greetingKey(), { name: account?.name ?? t("home.player") })}</h1>
      </header>
      {last ? (
        <section className="at-lede">
          <p>
            {last.lastPlayed
              ? t("xp.atelier.lastPlayed", { name: last.name, version: last.minecraft, loader: t(`loader.${last.loader}`), when: relativeTime(last.lastPlayed) })
              : t("xp.atelier.ready", { name: last.name, version: last.minecraft, loader: t(`loader.${last.loader}`) })}
          </p>
          <div className="row" style={{ gap: 12 }}>
            <PlayButton id={last.id} />
            <button className="at-link" onClick={() => go({ name: "instance", id: last.id })}>{t("xp.details")} <ArrowRight size={15} /></button>
          </div>
        </section>
      ) : <EmptyLibrary />}
      {recent.length > 1 && (
        <section className="at-section">
          <h2>{t("xp.atelier.library")}</h2>
          <ol className="at-list">
            {recent.slice(0, 7).map((i, n) => (
              <li key={i.id} onClick={() => go({ name: "instance", id: i.id })}>
                <span className="at-num">{String(n + 1).padStart(2, "0")}</span>
                <span className="at-title">{i.name}</span>
                <span className="at-meta">{i.minecraft} · {t(`loader.${i.loader}`)} · {i.lastPlayed ? relativeTime(i.lastPlayed) : t("library.neverPlayed")}</span>
              </li>
            ))}
          </ol>
          <button className="at-link" onClick={() => go({ name: "library" })}>{t("xp.atelier.all")} <ArrowRight size={15} /></button>
        </section>
      )}
      <section className="at-section">
        <h2>{t("xp.atelier.journal")}</h2>
        {error ? <p className="muted">{t("home.newsError")}</p> : !news ? <Skeleton h={120} /> : (
          <div className="at-articles">
            {news.slice(0, 6).map((n) => (
              <article key={n.id} onClick={() => openNews(n)}>
                <div className="at-kicker">{isoDate(n.date)}</div>
                <h3>{n.title}</h3>
                <p>{n.text}</p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Voxel: inventory

export function VoxelHome() {
  const t = useT();
  const { recent, last } = useLibrary();
  const slots = Math.max(27, Math.ceil(recent.length / 9) * 9);
  return (
    <div className="page vx-home">
      <section className="vx-title">
        <div className="vx-logo">VESPER</div>
        <div className="vx-splash">{t("xp.voxel.splash")}</div>
      </section>
      {last && (
        <section className="vx-panel vx-play">
          <InstanceIcon icon={last.icon} id={last.id} size="lg" />
          <div className="grow">
            <div className="vx-label">{t("xp.voxel.selected")}</div>
            <div className="vx-name">{last.name}</div>
            <div className="small muted">{last.minecraft} · {t(`loader.${last.loader}`)} · {duration(last.playtimeSecs)}</div>
          </div>
          <PlayButton id={last.id} hero />
        </section>
      )}
      <section className="vx-panel">
        <div className="vx-label">{t("xp.voxel.inventory")}</div>
        <div className="vx-slots">
          {Array.from({ length: slots }, (_, n) => {
            const inst = recent[n];
            return inst ? (
              <button key={inst.id} className="vx-slot filled" title={`${inst.name} — ${inst.minecraft}`} aria-label={inst.name} onClick={() => go({ name: "instance", id: inst.id })}>
                <InstanceIcon icon={inst.icon} id={inst.id} />
                {inst.favorite && <span className="vx-badge">★</span>}
              </button>
            ) : n === recent.length ? (
              <button key="new" className="vx-slot add" title={t("library.new")} aria-label={t("library.new")} onClick={create}><Plus size={20} /></button>
            ) : <div key={`e${n}`} className="vx-slot" aria-hidden />;
          })}
        </div>
      </section>
      <section className="vx-actions">
        <button className="vx-button" onClick={() => go({ name: "discover", kind: "mod" })}><Compass size={16} /> {t("xp.voxel.mods")}</button>
        <button className="vx-button" onClick={() => go({ name: "discover", kind: "modpack" })}><LibraryIcon size={16} /> {t("xp.nexus.modpacks")}</button>
        <button className="vx-button" onClick={() => go({ name: "servers" })}><Server size={16} /> {t("nav.servers")}</button>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Classic: compact launcher

export function ClassicHome() {
  const t = useT();
  const { recent, last } = useLibrary();
  const [selected, setSelected] = useState<string | null>(null);
  const current = recent.find((i) => i.id === selected) ?? last;
  const { news } = useNews();
  return (
    <div className="page wide cl-home">
      <div className="cl-toolbar">
        <select className="select" value={current?.id ?? ""} onChange={(e) => setSelected(e.target.value)} aria-label={t("xp.classic.instance")}>
          {recent.map((i) => <option key={i.id} value={i.id}>{i.name} — {i.minecraft} {t(`loader.${i.loader}`)}</option>)}
        </select>
        {current && <PlayButton id={current.id} size="sm" />}
        <Button size="sm" icon={<Plus size={14} />} onClick={create}>{t("library.new")}</Button>
        {current && <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => void api.openFolder("instance", current.id)}>{t("xp.classic.folder")}</Button>}
        <span className="grow" />
        <span className="small faint">{t("library.subtitle", { count: recent.length })}</span>
      </div>
      <div className="cl-split">
        <div className="cl-list">
          {recent.length === 0 ? <EmptyLibrary /> : recent.map((i) => (
            <div key={i.id} className={`cl-row ${current?.id === i.id ? "sel" : ""}`} onClick={() => setSelected(i.id)} onDoubleClick={() => go({ name: "instance", id: i.id })}>
              <InstanceIcon icon={i.icon} id={i.id} size="sm" />
              <span className="grow ellipsis">{i.name}</span>
              <span className="mono faint">{i.minecraft}</span>
              <span className="faint" style={{ width: 80 }}>{t(`loader.${i.loader}`)}</span>
              <span className="faint" style={{ width: 70, textAlign: "right" }}>{duration(i.playtimeSecs)}</span>
            </div>
          ))}
        </div>
        <aside className="cl-side">
          <div className="cl-box-title">{t("widget.news")}</div>
          {news?.slice(0, 8).map((n) => <div key={n.id} className="cl-news" onClick={() => openNews(n)}><span className="ellipsis">{n.title}</span><span className="faint tiny">{isoDate(n.date)}</span></div>)}
        </aside>
      </div>
    </div>
  );
}
