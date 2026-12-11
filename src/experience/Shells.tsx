import { useEffect, useRef, useState, type ReactNode } from "react";
import { Grid3x3, ChevronDown, Cpu, MemoryStick, Download, Gamepad2, Eye, Check, X } from "lucide-react";
import { useApp } from "../store/app";
import { useNav, type Route } from "../store/nav";
import type { NavItem } from "../store/prefs";
import { useT } from "../i18n";
import { api } from "../lib/ipc";
import type { Metrics } from "../lib/types";
import { routeAvailable } from "../lib/edition";
import { NAV_META, Sidebar, TitleBar, routeMatches } from "../components/Shell";
import { Button } from "../components/ui";
import { applyExperience, previewExperience, useExperience } from "./experiences";

/** Pages shown in the navigation, in the user's order, without hidden or unavailable ones. */
function useNavItems(): NavItem[] {
  const prefs = useApp((s) => s.prefs);
  return prefs.navOrder.filter((n) => !prefs.navHidden.includes(n) && routeAvailable(n));
}

/**
 * The application frame for the active experience. Every shell hosts the same pages; what
 * changes is where navigation lives, how status is shown and how the page is framed.
 */
export function ExperienceShell({ children }: { children: ReactNode }) {
  const exp = useExperience();
  const prefs = useApp((s) => s.prefs);
  useEffect(() => {
    document.documentElement.dataset.experience = exp.id;
  }, [exp.id]);
  const main = <main className="main" id="main">{children}</main>;
  let frame: ReactNode;
  switch (exp.shell) {
    case "rail":
      frame = (
        <div className="app shell-rail">
          <TitleBar />
          <div className="app-body"><RailNav />{main}</div>
          <StatusStrip />
        </div>
      );
      break;
    case "top":
      frame = (
        <div className="app shell-top">
          <TitleBar nav={<TopNav />} />
          <div className="app-body">{main}</div>
        </div>
      );
      break;
    case "hotbar":
      frame = (
        <div className="app shell-hotbar">
          <TitleBar />
          <div className="app-body">{main}</div>
          <Hotbar />
        </div>
      );
      break;
    case "compact":
      frame = (
        <div className="app shell-compact">
          <TitleBar />
          <div className="app-body"><CompactNav />{main}</div>
        </div>
      );
      break;
    default:
      frame = (
        <div className="app">
          <TitleBar />
          <div className={`app-body ${prefs.sidebarPosition === "right" ? "sidebar-right" : ""}`}><Sidebar />{main}</div>
        </div>
      );
  }
  return <>{frame}<PreviewBanner /></>;
}

function PreviewBanner() {
  const t = useT();
  const preview = useApp((s) => s.previewExperience);
  if (!preview) return null;
  return (
    <div className="xp-preview-banner" role="status">
      <Eye size={16} />
      <span>{t("xp.previewing", { name: t(`xp.${preview}.name`) })}</span>
      <Button size="sm" variant="primary" icon={<Check size={14} />} onClick={() => applyExperience(preview)}>{t("xp.apply")}</Button>
      <Button size="sm" variant="ghost" icon={<X size={14} />} onClick={() => previewExperience(null)}>{t("common.cancel")}</Button>
    </div>
  );
}

function NavIcon({ item, size = 18 }: { item: NavItem; size?: number }) {
  const Icon = NAV_META[item].icon;
  return <Icon size={size} />;
}

// ------------------------------------------------------------------ Command: icon rail + status strip

function RailNav() {
  const t = useT();
  const items = useNavItems();
  const route = useNav((s) => s.route);
  const go = useNav((s) => s.go);
  const jobs = useApp((s) => s.jobs);
  const activeJobs = Object.values(jobs).filter((j) => j.state === "running").length;
  return (
    <nav className="xp-rail" aria-label={t("nav.label")}>
      {items.map((item) => {
        const active = routeMatches(route, item);
        return (
          <button key={item} className={`xp-rail-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} title={t(`nav.${item}`)} aria-label={t(`nav.${item}`)} onClick={() => go({ name: item } as Route)}>
            <NavIcon item={item} />
            {item === "downloads" && activeJobs > 0 && <span className="dot-count">{activeJobs}</span>}
          </button>
        );
      })}
    </nav>
  );
}

/** Live status along the bottom: system load, running games, downloads and the time. */
function StatusStrip() {
  const t = useT();
  const [m, setM] = useState<Metrics | null>(null);
  const [now, setNow] = useState(() => new Date());
  const running = useApp((s) => s.running);
  const instances = useApp((s) => s.instances);
  const jobs = useApp((s) => s.jobs);
  useEffect(() => {
    let alive = true;
    const tick = () => {
      setNow(new Date());
      if (!document.hidden) api.systemMetrics().then((x) => alive && setM(x)).catch(() => undefined);
    };
    tick();
    const iv = setInterval(tick, 4000);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  const active = Object.values(jobs).filter((j) => j.state === "running");
  const progress = active.length ? active.reduce((a, j) => a + j.bytesDone, 0) / Math.max(1, active.reduce((a, j) => a + j.bytesTotal, 0)) : null;
  const playing = Object.keys(running).map((id) => instances.find((i) => i.id === id)?.name ?? id);
  return (
    <footer className="xp-status" aria-label={t("xp.status")}>
      <span title="CPU"><Cpu size={13} /> {m ? `${m.cpuPercent.toFixed(0)}%` : "—"}</span>
      <span title="RAM"><MemoryStick size={13} /> {m ? `${(m.usedMemoryMb / 1024).toFixed(1)} / ${(m.totalMemoryMb / 1024).toFixed(1)} GB` : "—"}</span>
      {m?.gpuBusyPercent != null && <span title="GPU">GPU {m.gpuBusyPercent}%</span>}
      <span className={playing.length ? "on" : ""}><Gamepad2 size={13} /> {playing.length ? playing.join(", ") : t("xp.idle")}</span>
      <span className={progress !== null ? "on" : ""}><Download size={13} /> {progress !== null ? `${Math.round(progress * 100)}% · ${active.length}` : "0"}</span>
      <span className="grow" />
      <span>{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
    </footer>
  );
}

// ------------------------------------------------------------------ Atelier: navigation in the title bar

const TOP_PRIMARY: NavItem[] = ["home", "library", "discover", "servers", "downloads"];

function TopNav() {
  const t = useT();
  const items = useNavItems();
  const route = useNav((s) => s.route);
  const go = useNav((s) => s.go);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const primary = items.filter((i) => TOP_PRIMARY.includes(i));
  const more = items.filter((i) => !TOP_PRIMARY.includes(i));
  const moreActive = more.some((i) => routeMatches(route, i));
  return (
    <nav className="xp-topnav" aria-label={t("nav.label")} data-tauri-drag-region>
      {primary.map((item) => {
        const active = routeMatches(route, item);
        return <button key={item} className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={() => go({ name: item } as Route)}>{t(`nav.${item}`)}</button>;
      })}
      {more.length > 0 && (
        <div className="xp-more" ref={ref}>
          <button className={moreActive ? "active" : ""} aria-expanded={open} onClick={() => setOpen(!open)}>{t("xp.more")} <ChevronDown size={14} /></button>
          {open && (
            <div className="xp-menu" role="menu">
              {more.map((item) => (
                <button key={item} role="menuitem" className={routeMatches(route, item) ? "active" : ""} onClick={() => { go({ name: item } as Route); setOpen(false); }}>
                  <NavIcon item={item} size={16} /> {t(`nav.${item}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </nav>
  );
}

// ------------------------------------------------------------------ Voxel: hotbar + inventory

function Hotbar() {
  const t = useT();
  const items = useNavItems();
  const route = useNav((s) => s.route);
  const go = useNav((s) => s.go);
  const [inventory, setInventory] = useState(false);
  const slots = items.slice(0, 9);
  // Number keys 1–9 pick a slot, like in the game (ignored while typing or with modifiers).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (e.key === "e" || e.key === "E") { setInventory((v) => !v); return; }
      const n = Number(e.key);
      if (n >= 1 && n <= slots.length) go({ name: slots[n - 1] } as Route);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slots, go]);
  return (
    <>
      <nav className="xp-hotbar" aria-label={t("nav.label")}>
        {slots.map((item, i) => {
          const active = routeMatches(route, item);
          return (
            <button key={item} className={`slot ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} aria-label={t(`nav.${item}`)} onClick={() => go({ name: item } as Route)}>
              <NavIcon item={item} size={20} />
              <span className="key">{i + 1}</span>
              <span className="tip">{t(`nav.${item}`)}</span>
            </button>
          );
        })}
        {items.length > 9 && (
          <button className={`slot inv ${inventory ? "active" : ""}`} aria-label={t("xp.inventory")} onClick={() => setInventory(!inventory)}>
            <Grid3x3 size={20} /><span className="key">E</span><span className="tip">{t("xp.inventory")}</span>
          </button>
        )}
      </nav>
      {inventory && (
        <div className="xp-inventory-backdrop" onClick={() => setInventory(false)}>
          <div className="xp-inventory" role="dialog" aria-label={t("xp.inventory")} onClick={(e) => e.stopPropagation()}>
            <div className="xp-inventory-title">{t("xp.inventory")}</div>
            <div className="xp-inventory-grid">
              {items.map((item) => (
                <button key={item} className={`slot ${routeMatches(route, item) ? "active" : ""}`} onClick={() => { go({ name: item } as Route); setInventory(false); }}>
                  <NavIcon item={item} size={22} />
                  <span className="label">{t(`nav.${item}`)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ Classic: dense text navigation

function CompactNav() {
  const t = useT();
  const items = useNavItems();
  const route = useNav((s) => s.route);
  const go = useNav((s) => s.go);
  const running = useApp((s) => s.running);
  const groups: Record<string, NavItem[]> = { play: [], manage: [], personalize: [], system: [] };
  for (const i of items) groups[NAV_META[i].group].push(i);
  return (
    <nav className="xp-compact" aria-label={t("nav.label")}>
      {(["play", "manage", "personalize", "system"] as const).map((g) => groups[g].length === 0 ? null : (
        <div key={g}>
          <div className="xp-compact-group">{t(`nav.group.${g}`)}</div>
          {groups[g].map((item) => {
            const active = routeMatches(route, item);
            return (
              <button key={item} className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={() => go({ name: item } as Route)}>
                <NavIcon item={item} size={14} /> {t(`nav.${item}`)}
              </button>
            );
          })}
        </div>
      ))}
      {Object.keys(running).length > 0 && <div className="xp-compact-running">● {t("launch.running")} ({Object.keys(running).length})</div>}
    </nav>
  );
}
