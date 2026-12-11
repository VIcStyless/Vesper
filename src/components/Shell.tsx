import { useEffect, useMemo, useState } from "react";
import { UpdatePill } from "./AppUpdate";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Home, Library, Compass, Server, Download, Stethoscope, Gauge, Coffee, Workflow, PackagePlus, Wrench, Users, Palette, Puzzle,
  UserCircle, Settings as SettingsIcon, Search, Bell, Minus, Square, X, PanelLeftClose, PanelLeftOpen, Play, CheckCheck, Trash2,
} from "lucide-react";
import { useApp } from "../store/app";
import { useNav, followLink, type Route } from "../store/nav";
import type { NavItem } from "../store/prefs";
import { useT } from "../i18n";
import { BUILTIN_THEMES } from "../theme/builtins";
import { applyTheme, backgroundUrl } from "../theme/engine";
import { relativeTime } from "../lib/format";
import { api } from "../lib/ipc";
import { IconButton, Button, Empty } from "./ui";
import { LITE, APP_NAME, routeAvailable } from "../lib/edition";
import { InstanceIcon } from "./InstanceIcon";

export const NAV_META: Record<NavItem, { icon: typeof Home; group: "play" | "manage" | "personalize" | "system" }> = {
  home: { icon: Home, group: "play" },
  library: { icon: Library, group: "play" },
  discover: { icon: Compass, group: "play" },
  servers: { icon: Server, group: "play" },
  downloads: { icon: Download, group: "manage" },
  diagnostics: { icon: Stethoscope, group: "manage" },
  performance: { icon: Gauge, group: "manage" },
  java: { icon: Coffee, group: "manage" },
  automation: { icon: Workflow, group: "manage" },
  studio: { icon: PackagePlus, group: "manage" },
  tools: { icon: Wrench, group: "manage" },
  community: { icon: Users, group: "personalize" },
  themes: { icon: Palette, group: "personalize" },
  extensions: { icon: Puzzle, group: "personalize" },
  accounts: { icon: UserCircle, group: "system" },
  settings: { icon: SettingsIcon, group: "system" },
};

export function useActiveTheme() {
  const prefs = useApp((s) => s.prefs);
  const user = useApp((s) => s.userThemes);
  const preview = useApp((s) => s.previewTheme);
  return useMemo(() => preview ?? [...BUILTIN_THEMES, ...user].find((t) => t.id === prefs.themeId) ?? BUILTIN_THEMES[0], [preview, user, prefs.themeId]);
}

export function ThemeApplier() {
  const theme = useActiveTheme();
  const prefs = useApp((s) => s.prefs);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    applyTheme(theme, { reducedMotion: prefs.reducedMotion || mq.matches, densityOverride: prefs.density, lite: LITE });
  }, [theme, prefs.reducedMotion, prefs.density]);
  return null;
}

export function Background() {
  const theme = useActiveTheme();
  // Vesper Lite never animates the background: no aurora, no video wallpapers.
  const animated = useApp((s) => s.prefs.animatedBackground) && !LITE;
  const b = theme.background;
  const url = backgroundUrl(theme);
  return (
    <div className="bg-layer" aria-hidden>
      {b.type === "aurora" && animated && (
        <div className="aurora">
          <span />
          <span />
          <span />
        </div>
      )}
      {b.type === "image" && url && <img src={url} alt="" style={{ filter: b.blur ? `blur(${b.blur}px)` : undefined }} />}
      {b.type === "video" && url && animated && <video src={url} autoPlay loop muted playsInline style={{ filter: b.blur ? `blur(${b.blur}px)` : undefined }} />}
      {(b.type === "image" || b.type === "video") && url && <div className="bg-dim" style={{ opacity: b.dim }} />}
    </div>
  );
}

/** Window title bar. Experiences may put their navigation in the middle ([nav]). */
export function TitleBar({ nav }: { nav?: import("react").ReactNode } = {}) {
  const t = useT();
  const set = useApp((s) => s.set);
  const notifications = useApp((s) => s.notifications);
  const jobs = useApp((s) => s.jobs);
  const unread = notifications.filter((n) => !n.read).length;
  const active = Object.values(jobs).filter((j) => j.state === "running");
  const progress = active.length ? active.reduce((a, j) => a + j.bytesDone, 0) / Math.max(1, active.reduce((a, j) => a + j.bytesTotal, 0)) : 0;
  const win = getCurrentWindow();
  const mod = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <img src="/logo.svg" alt="" />
        {APP_NAME}
      </div>
      {nav ?? <div className="drag" data-tauri-drag-region />}
      <button className="palette-trigger" onClick={() => set({ paletteOpen: true })} aria-label={t("palette.open")}>
        <Search size={15} />
        <span>{t("palette.placeholder")}</span>
        <kbd>{mod} K</kbd>
      </button>
      <div className="drag" data-tauri-drag-region />
      <UpdatePill />
      {active.length > 0 && (
        <button className="btn ghost sm" onClick={() => useNav.getState().go({ name: "downloads" })} aria-label={t("nav.downloads")}>
          <Download size={15} />
          {Math.round(progress * 100)}%
        </button>
      )}
      <div className="icon-badge">
        <IconButton label={t("notifications.title")} icon={<Bell size={17} />} onClick={() => set({ notificationsOpen: !useApp.getState().notificationsOpen })} />
        {unread > 0 && <span className="n">{unread > 99 ? "99+" : unread}</span>}
      </div>
      <div className="win-controls">
        <button aria-label={t("window.minimize")} onClick={() => void win.minimize()}>
          <Minus size={15} />
        </button>
        <button aria-label={t("window.maximize")} onClick={() => void win.toggleMaximize()}>
          <Square size={13} />
        </button>
        <button className="close" aria-label={t("window.close")} onClick={() => void win.close()}>
          <X size={16} />
        </button>
      </div>
    </header>
  );
}

export function routeMatches(route: Route, item: NavItem): boolean {
  if (route.name === item) return true;
  if (item === "library" && route.name === "instance") return true;
  if (item === "discover" && route.name === "project") return true;
  return false;
}

export function Sidebar() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const running = useApp((s) => s.running);
  const instances = useApp((s) => s.instances);
  const jobs = useApp((s) => s.jobs);
  const route = useNav((s) => s.route);
  const go = useNav((s) => s.go);
  const activeJobs = Object.values(jobs).filter((j) => j.state === "running").length;
  const items = prefs.navOrder.filter((n) => !prefs.navHidden.includes(n) && routeAvailable(n));
  const groups: Record<string, NavItem[]> = { play: [], manage: [], personalize: [], system: [] };
  for (const i of items) groups[NAV_META[i].group].push(i);
  const runningIds = Object.keys(running);
  const collapsed = prefs.sidebarCollapsed;
  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`} style={{ width: collapsed ? 64 : prefs.sidebarWidth }} aria-label={t("nav.label")}>
      <nav>
        {(["play", "manage", "personalize", "system"] as const).map((g) =>
          groups[g].length === 0 ? null : (
            <div key={g}>
              <div className="nav-group-label">{t(`nav.group.${g}`)}</div>
              {groups[g].map((item) => {
                const Icon = NAV_META[item].icon;
                const isActive = routeMatches(route, item);
                return (
                  <button
                    key={item}
                    className={`nav-item ${isActive ? "active" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    title={collapsed ? t(`nav.${item}`) : undefined}
                    onClick={() => go({ name: item } as Route)}
                  >
                    <Icon size={18} />
                    <span>{t(`nav.${item}`)}</span>
                    {item === "downloads" && activeJobs > 0 && <span className="count">{activeJobs}</span>}
                  </button>
                );
              })}
            </div>
          ),
        )}
      </nav>
      <div className="sidebar-footer">
        {runningIds.map((id) => {
          const inst = instances.find((i) => i.id === id);
          return (
            <div key={id} className="now-playing" role="button" tabIndex={0} onClick={() => go({ name: "instance", id, tab: "logs" })} title={t("nav.nowPlaying")}>
              <span className="pulse" />
              {!collapsed && (
                <div className="grow">
                  <div className="small ellipsis" style={{ fontWeight: 600 }}>{inst?.name ?? id}</div>
                  <div className="tiny faint">{running[id].state === "preparing" ? t("launch.preparing") : t("launch.running")}</div>
                </div>
              )}
            </div>
          );
        })}
        <button className="nav-item" onClick={() => setPrefs({ sidebarCollapsed: !collapsed })} aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}>
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          <span>{collapsed ? t("nav.expand") : t("nav.collapse")}</span>
        </button>
      </div>
    </aside>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  const t = useT();
  const color = { info: "var(--secondary)", success: "var(--success)", warning: "var(--warning)", error: "var(--danger)" };
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className="toast" role={x.level === "error" ? "alert" : "status"}>
          <div className="bar" style={{ background: color[x.level] }} />
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{x.title}</div>
            {x.body && <div className="small muted clamp-2 selectable" style={{ marginTop: 2 }}>{x.body}</div>}
            {x.action && (
              <Button size="sm" style={{ marginTop: 8 }} onClick={() => { x.action?.run(); dismiss(x.id); }}>
                {x.action.label}
              </Button>
            )}
          </div>
          <IconButton size="sm" label={t("common.close")} icon={<X size={14} />} onClick={() => dismiss(x.id)} />
        </div>
      ))}
    </div>
  );
}

export function NotificationsDrawer() {
  const t = useT();
  const open = useApp((s) => s.notificationsOpen);
  const list = useApp((s) => s.notifications);
  const set = useApp((s) => s.set);
  const refresh = useApp((s) => s.refreshNotifications);
  const [filter, setFilter] = useState("all");
  if (!open) return null;
  const color = { info: "var(--secondary)", success: "var(--success)", warning: "var(--warning)", error: "var(--danger)" };
  const shown = list.filter((n) => filter === "all" || (filter === "unread" ? !n.read : n.kind === filter));
  return (
    <aside className="drawer" aria-label={t("notifications.title")}>
      <div className="row" style={{ padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
        <h2 className="grow">{t("notifications.title")}</h2>
        <IconButton label={t("notifications.markAll")} icon={<CheckCheck size={17} />} onClick={async () => { await api.notificationsRead(); await refresh(); }} />
        <IconButton label={t("notifications.clear")} icon={<Trash2 size={17} />} onClick={async () => { await api.notificationsClear(); await refresh(); }} />
        <IconButton label={t("common.close")} icon={<X size={17} />} onClick={() => set({ notificationsOpen: false })} />
      </div>
      <div className="row wrap" style={{ padding: "10px 16px", gap: 6 }}>
        {["all", "unread", "download", "update", "backup", "crash", "automation"].map((f) => (
          <button key={f} className={`chip ${filter === f ? "active" : ""}`} onClick={() => setFilter(f)}>{t(`notifications.filter.${f}`)}</button>
        ))}
      </div>
      <div style={{ overflowY: "auto", flex: 1 }}>
        {shown.length === 0 ? (
          <Empty icon={<Bell size={26} />} title={t("notifications.empty")} />
        ) : (
          shown.map((n) => (
            <div
              key={n.id}
              className={`notif ${n.read ? "" : "unread"}`}
              role="button"
              tabIndex={0}
              onClick={async () => {
                await api.notificationsRead(n.id);
                await refresh();
                if (n.link) {
                  followLink(n.link);
                  set({ notificationsOpen: false });
                }
              }}
            >
              <span className="dot" style={{ background: color[n.level], marginTop: 6 }} />
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{n.title}</div>
                {n.body && <div className="small muted clamp-2">{n.body}</div>}
                <div className="tiny faint" style={{ marginTop: 4 }}>{relativeTime(n.createdAt)}</div>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}

/** Large Play/Stop button bound to an instance. */
export function PlayButton({ id, size, hero }: { id: string; size?: "sm" | "lg"; hero?: boolean }) {
  const t = useT();
  const running = useApp((s) => s.running[id]);
  const launch = useApp((s) => s.launch);
  if (running) {
    return (
      <Button variant="play" size={size} className={`running ${hero ? "hero" : ""}`} onClick={() => void api.stopGame(id)} aria-label={t("launch.stop")}>
        {running.state === "preparing" ? <span className="spinner" style={{ width: 16, height: 16, borderTopColor: "#fff" }} /> : <Square size={16} />}
        {running.state === "preparing" ? t("launch.preparing") : t("launch.stop")}
      </Button>
    );
  }
  return (
    <Button variant="play" size={size} className={hero ? "hero" : ""} onClick={() => void launch(id)} aria-label={t("launch.play")}>
      <Play size={hero ? 20 : 16} fill="currentColor" />
      {t("launch.play")}
    </Button>
  );
}

export function InstanceRowMini({ id, onClick }: { id: string; onClick?: () => void }) {
  const inst = useApp((s) => s.instances.find((i) => i.id === id));
  if (!inst) return null;
  return (
    <div className="list-row clickable" onClick={onClick}>
      <InstanceIcon icon={inst.icon} id={inst.id} size="sm" />
      <div className="grow">
        <div className="ellipsis" style={{ fontWeight: 600 }}>{inst.name}</div>
        <div className="tiny faint">{inst.minecraft} · {inst.loader}</div>
      </div>
    </div>
  );
}
