import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { api, errorMessage } from "../lib/ipc";
import type * as T from "../lib/types";
import { BUILTIN_THEMES } from "../theme/builtins";
import { parseTheme, type Theme } from "../theme/schema";
import { DEFAULT_PREFS, sanitizePrefs, type UiPrefs } from "./prefs";
import { useLang, t } from "../i18n";
import { useNav, type Route } from "./nav";
import { listenForUpdateProgress } from "./update";

export interface Toast { id: number; level: "info" | "success" | "warning" | "error"; title: string; body?: string; action?: { label: string; run: () => void } }
export interface RunState { state: string; startedAt: number; pid: number | null; exitCode?: number | null; crashId?: string | null }

interface AppState {
  ready: boolean;
  info: T.AppInfo | null;
  settings: T.Settings | null;
  instances: T.Instance[];
  accounts: T.Account[];
  jobs: Record<string, T.Job>;
  running: Record<string, RunState>;
  logs: Record<string, string[]>;
  notifications: T.Notification[];
  toasts: Toast[];
  userThemes: Theme[];
  previewTheme: Theme | null;
  /** An experience being tried out from the Themes page (not saved). */
  previewExperience: import("../experience/experiences").ExperienceId | null;
  prefs: UiPrefs;
  extensions: T.ExtInstalled[];
  launcherUpdate: T.LauncherUpdate | null;
  paletteOpen: boolean;
  notificationsOpen: boolean;
  createOpen: boolean;
  loginOpen: boolean;

  init: () => Promise<void>;
  refreshInstances: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  refreshExtensions: () => Promise<void>;
  refreshThemes: () => Promise<void>;
  saveSettings: (s: T.Settings) => Promise<boolean>;
  setPrefs: (patch: Partial<UiPrefs>) => void;
  toast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
  launch: (id: string, opts?: { server?: string; world?: string }) => Promise<void>;
  set: (patch: Partial<AppState>) => void;
}

let toastSeq = 1;
let prefsTimer: ReturnType<typeof setTimeout> | undefined;
const LOG_CAP = 6000;

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  info: null,
  settings: null,
  instances: [],
  accounts: [],
  jobs: {},
  running: {},
  logs: {},
  notifications: [],
  toasts: [],
  userThemes: [],
  previewTheme: null,
  previewExperience: null,
  prefs: DEFAULT_PREFS,
  extensions: [],
  launcherUpdate: null,
  paletteOpen: false,
  notificationsOpen: false,
  createOpen: false,
  loginOpen: false,

  set: (patch) => set(patch),

  init: async () => {
    await listen<T.VesperEvent>("vesper://event", ({ payload }) => handleEvent(payload));
    const [info, settings, prefsRaw] = await Promise.all([api.appInfo(), api.getSettings(), api.uiGet("ui.prefs")]);
    let prefs = DEFAULT_PREFS;
    try {
      prefs = sanitizePrefs(prefsRaw ? JSON.parse(prefsRaw) : null);
    } catch {
      prefs = DEFAULT_PREFS;
    }
    useLang.getState().set(settings.language);
    set({ info, settings, prefs });
    await Promise.allSettled([
      get().refreshInstances(),
      get().refreshAccounts(),
      get().refreshNotifications(),
      get().refreshThemes(),
      get().refreshExtensions(),
      api.downloads().then((jobs) => set({ jobs: Object.fromEntries(jobs.map((j) => [j.id, j])) })),
      api.runningGames().then((r) => set({ running: Object.fromEntries(r.map((g) => [g.instanceId, { state: "running", startedAt: g.startedAt, pid: g.pid }])) })),
    ]);
    set({ ready: true });
    // Command-line navigation / quick-launch (desktop shortcuts); later launches arrive as deep links.
    handleArgs(await api.startupArgs().catch(() => null));
    await listen<StartArgs>("vesper://deeplink", ({ payload }) => handleArgs(payload));
    listenForUpdateProgress();
    void api.launcherUpdateCached().then((u) => set({ launcherUpdate: u })).catch(() => undefined);
  },

  refreshInstances: async () => set({ instances: await api.instances() }),
  refreshAccounts: async () => set({ accounts: await api.accounts() }),
  refreshNotifications: async () => set({ notifications: await api.notifications() }),
  refreshExtensions: async () => set({ extensions: await api.extensions() }),
  refreshThemes: async () => {
    const raw = await api.userThemes();
    const themes: Theme[] = [];
    for (const r of raw) {
      try {
        const p = parseTheme(JSON.parse(r));
        if (p.ok && !BUILTIN_THEMES.some((b) => b.id === p.theme.id)) themes.push(p.theme);
      } catch {
        /* ignore malformed files */
      }
    }
    set({ userThemes: themes });
  },

  saveSettings: async (s) => {
    try {
      const saved = await api.saveSettings(s);
      set({ settings: saved });
      useLang.getState().set(saved.language);
      return true;
    } catch (e) {
      get().toast({ level: "error", title: t("settings.saveFailed"), body: errorMessage(e) });
      return false;
    }
  },

  setPrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => void api.uiSet("ui.prefs", JSON.stringify(prefs)), 300);
  },

  toast: (toast) => {
    const id = toastSeq++;
    set({ toasts: [...get().toasts.slice(-4), { ...toast, id }] });
    setTimeout(() => get().dismissToast(id), toast.level === "error" ? 9000 : 5000);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),

  launch: async (id, opts) => {
    const accounts = get().accounts;
    if (!accounts.some((a) => a.active)) {
      set({ loginOpen: true });
      get().toast({ level: "info", title: t("launch.needAccount") });
      return;
    }
    set({ running: { ...get().running, [id]: { state: "preparing", startedAt: Date.now() / 1000, pid: null } }, logs: { ...get().logs, [id]: [] } });
    try {
      const r = await api.launch(id, opts);
      if (r.demo) get().toast({ level: "warning", title: t("launch.demo"), body: t("launch.demoBody") });
      const after = get().settings?.afterLaunch;
      if (after && after !== "keep") {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        if (after === "minimize") await getCurrentWindow().minimize();
        else await getCurrentWindow().hide();
      }
    } catch (e) {
      const running = { ...get().running };
      delete running[id];
      set({ running });
      get().toast({ level: "error", title: t("launch.failed"), body: errorMessage(e) });
    }
  },
}));

type StartArgs = { page: string | null; instance: string | null; launch: string | null };
function handleArgs(args: StartArgs | null) {
  if (!args) return;
  const s = useApp.getState();
  if (args.launch && s.instances.some((i) => i.id === args.launch) && !s.running[args.launch]) void s.launch(args.launch);
  if (args.instance) useNav.getState().go({ name: "instance", id: args.instance, tab: args.page ?? undefined });
  else if (args.launch) useNav.getState().go({ name: "instance", id: args.launch, tab: "logs" });
  else if (args.page === "about") useNav.getState().go({ name: "settings", section: "about" });
  else if (args.page) useNav.getState().go({ name: args.page } as Route);
}

function handleEvent(ev: T.VesperEvent) {
  const s = useApp.getState();
  switch (ev.type) {
    case "job": {
      const { type: _type, ...job } = ev;
      useApp.setState({ jobs: { ...s.jobs, [job.id]: job } });
      break;
    }
    case "gameLog": {
      const prev = s.logs[ev.instanceId] ?? [];
      const next = prev.length + ev.lines.length > LOG_CAP ? [...prev, ...ev.lines].slice(-LOG_CAP) : [...prev, ...ev.lines];
      useApp.setState({ logs: { ...s.logs, [ev.instanceId]: next } });
      break;
    }
    case "gameState": {
      const running = { ...s.running };
      if (ev.state === "running" || ev.state === "preparing") {
        running[ev.instanceId] = { ...(running[ev.instanceId] ?? { startedAt: Date.now() / 1000, pid: null }), state: ev.state };
      } else {
        delete running[ev.instanceId];
        if (ev.state === "exited" || ev.state === "crashed") {
          void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().show());
        }
      }
      useApp.setState({ running });
      if (ev.state === "running") void api.runningGames().then((r) => {
        const g = r.find((x) => x.instanceId === ev.instanceId);
        if (g) useApp.setState({ running: { ...useApp.getState().running, [g.instanceId]: { state: "running", startedAt: g.startedAt, pid: g.pid } } });
      });
      break;
    }
    case "notification": {
      const { type: _type, ...n } = ev;
      if (n.link === "about") void api.launcherUpdateCached().then((u) => useApp.setState({ launcherUpdate: u }));
      useApp.setState({ notifications: [n, ...s.notifications].slice(0, 200) });
      s.toast({ level: n.level, title: n.title, body: n.body });
      break;
    }
    case "instancesChanged":
      void s.refreshInstances();
      break;
    case "accountsChanged":
      void s.refreshAccounts();
      break;
    case "automationRan":
      break;
  }
}

export const activeAccount = (a: T.Account[]) => a.find((x) => x.active) ?? null;
