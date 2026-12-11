import { PARTICLE_STYLES, type ParticleChoice, type ParticleDensity } from "../fx/particles";

export interface FxPrefs { spotlight: boolean; ripple: boolean; glow: boolean; bursts: boolean; pauseInGame: boolean }

export type WidgetType =
  | "hero" | "recent" | "favorites" | "playtime" | "news" | "featured" | "recentContent" | "downloads"
  | "java" | "launcher" | "account" | "quickSettings" | "system" | "servers" | "crashes" | `ext:${string}`;
export type WidgetSize = "s" | "m" | "l" | "xl";
export interface Widget { id: string; type: WidgetType; size: WidgetSize }
export interface Dashboard { id: string; name: string; widgets: Widget[] }

export const NAV_ITEMS = [
  "home", "library", "discover", "servers", "downloads", "diagnostics", "performance", "java",
  "automation", "studio", "tools", "community", "themes", "extensions", "accounts", "settings",
] as const;
export type NavItem = (typeof NAV_ITEMS)[number];

export const DEFAULT_SHORTCUTS: Record<string, string> = {
  palette: "Mod+K",
  home: "Mod+1",
  library: "Mod+2",
  discover: "Mod+3",
  servers: "Mod+4",
  downloads: "Mod+J",
  settings: "Mod+,",
  playLast: "Mod+Enter",
  newInstance: "Mod+N",
  notifications: "Mod+Shift+N",
  toggleSidebar: "Mod+B",
  back: "Alt+ArrowLeft",
};

export interface UiPrefs {
  themeId: string;
  sidebarPosition: "left" | "right";
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  navOrder: NavItem[];
  navHidden: NavItem[];
  density: "compact" | "comfortable" | "spacious" | null;
  reducedMotion: boolean;
  dashboards: Dashboard[];
  activeDashboard: string;
  shortcuts: Record<string, string>;
  welcome: { enabled: boolean; title: string; subtitle: string };
  libraryView: "grid" | "list";
  libraryGroupBy: "none" | "group" | "loader" | "version";
  animatedBackground: boolean;
  particles: ParticleChoice;
  particleDensity: ParticleDensity;
  particlesInteractive: boolean;
  fx: FxPrefs;
  /** Theme experience: application shell, navigation and page layouts (see src/experience). */
  experience: "studio" | "nexus" | "command" | "atelier" | "voxel" | "classic";
  onboarded: boolean;
}

/** Machines with 4 cores or fewer start with particles off; anyone can turn them on in Settings. */
const lowEnd = typeof navigator !== "undefined" && (navigator.hardwareConcurrency ?? 8) <= 4;

export const DEFAULT_DASHBOARD: Dashboard = {
  id: "default",
  name: "Default",
  widgets: [
    // Rows add up to the 12-column grid: xl | l+l | l+s+s | l+s+s | s+s+s+s
    { id: "w-hero", type: "hero", size: "xl" },
    { id: "w-recent", type: "recent", size: "l" },
    { id: "w-playtime", type: "playtime", size: "l" },
    { id: "w-news", type: "news", size: "l" },
    { id: "w-account", type: "account", size: "s" },
    { id: "w-system", type: "system", size: "s" },
    { id: "w-featured", type: "featured", size: "l" },
    { id: "w-downloads", type: "downloads", size: "s" },
    { id: "w-java", type: "java", size: "s" },
    { id: "w-launcher", type: "launcher", size: "s" },
    { id: "w-quick", type: "quickSettings", size: "s" },
    { id: "w-crashes", type: "crashes", size: "s" },
    { id: "w-servers", type: "servers", size: "s" },
  ],
};

export const MINIMAL_DASHBOARD: Dashboard = {
  id: "minimal",
  name: "Minimal",
  widgets: [
    { id: "m-hero", type: "hero", size: "xl" },
    { id: "m-favorites", type: "favorites", size: "l" },
    { id: "m-quick", type: "quickSettings", size: "m" },
  ],
};

export const DEFAULT_PREFS: UiPrefs = {
  themeId: "midnight",
  sidebarPosition: "left",
  sidebarWidth: 236,
  sidebarCollapsed: false,
  navOrder: [...NAV_ITEMS],
  navHidden: [],
  density: null,
  reducedMotion: false,
  dashboards: [DEFAULT_DASHBOARD, MINIMAL_DASHBOARD],
  activeDashboard: "default",
  shortcuts: { ...DEFAULT_SHORTCUTS },
  welcome: { enabled: true, title: "", subtitle: "" },
  libraryView: "grid",
  libraryGroupBy: "none",
  animatedBackground: true,
  particles: lowEnd ? "none" : "auto",
  particleDensity: "medium",
  particlesInteractive: true,
  fx: { spotlight: true, ripple: true, glow: true, bursts: true, pauseInGame: true },
  experience: "studio",
  onboarded: false,
};

/** Merge stored prefs with defaults, dropping unknown/invalid values. */
export function sanitizePrefs(raw: unknown): UiPrefs {
  const p = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== "object") return p;
  const r = raw as Partial<UiPrefs>;
  if (typeof r.themeId === "string") p.themeId = r.themeId;
  if (r.sidebarPosition === "left" || r.sidebarPosition === "right") p.sidebarPosition = r.sidebarPosition;
  if (typeof r.sidebarWidth === "number") p.sidebarWidth = Math.min(340, Math.max(196, r.sidebarWidth));
  if (typeof r.sidebarCollapsed === "boolean") p.sidebarCollapsed = r.sidebarCollapsed;
  if (Array.isArray(r.navOrder)) {
    const valid = r.navOrder.filter((n): n is NavItem => (NAV_ITEMS as readonly string[]).includes(n));
    p.navOrder = [...valid, ...NAV_ITEMS.filter((n) => !valid.includes(n))];
  }
  if (Array.isArray(r.navHidden)) p.navHidden = r.navHidden.filter((n): n is NavItem => (NAV_ITEMS as readonly string[]).includes(n) && n !== "settings" && n !== "home");
  if (r.density === null || r.density === "compact" || r.density === "comfortable" || r.density === "spacious") p.density = r.density ?? null;
  if (typeof r.reducedMotion === "boolean") p.reducedMotion = r.reducedMotion;
  if (Array.isArray(r.dashboards) && r.dashboards.length > 0) {
    p.dashboards = r.dashboards
      .filter((d) => d && typeof d.id === "string" && typeof d.name === "string" && Array.isArray(d.widgets))
      .map((d) => ({ ...d, widgets: d.widgets.filter((w) => w && typeof w.id === "string" && typeof w.type === "string" && ["s", "m", "l", "xl"].includes(w.size)) }));
    if (p.dashboards.length === 0) p.dashboards = DEFAULT_PREFS.dashboards;
  }
  if (typeof r.activeDashboard === "string" && p.dashboards.some((d) => d.id === r.activeDashboard)) p.activeDashboard = r.activeDashboard;
  else p.activeDashboard = p.dashboards[0].id;
  if (r.shortcuts && typeof r.shortcuts === "object") p.shortcuts = { ...DEFAULT_SHORTCUTS, ...Object.fromEntries(Object.entries(r.shortcuts).filter(([k, v]) => k in DEFAULT_SHORTCUTS && typeof v === "string")) };
  if (r.welcome && typeof r.welcome === "object") p.welcome = { ...p.welcome, ...r.welcome };
  if (r.libraryView === "grid" || r.libraryView === "list") p.libraryView = r.libraryView;
  if (r.libraryGroupBy && ["none", "group", "loader", "version"].includes(r.libraryGroupBy)) p.libraryGroupBy = r.libraryGroupBy;
  if (typeof r.animatedBackground === "boolean") p.animatedBackground = r.animatedBackground;
  if (typeof r.particles === "string" && (r.particles === "auto" || r.particles === "none" || (PARTICLE_STYLES as readonly string[]).includes(r.particles))) p.particles = r.particles;
  if (r.particleDensity === "low" || r.particleDensity === "medium" || r.particleDensity === "high") p.particleDensity = r.particleDensity;
  if (typeof r.particlesInteractive === "boolean") p.particlesInteractive = r.particlesInteractive;
  p.fx = { ...DEFAULT_PREFS.fx };
  if (r.fx && typeof r.fx === "object") {
    for (const k of Object.keys(p.fx) as (keyof FxPrefs)[]) if (typeof r.fx[k] === "boolean") p.fx[k] = r.fx[k];
  }
  if (typeof r.experience === "string" && ["studio", "nexus", "command", "atelier", "voxel", "classic"].includes(r.experience)) p.experience = r.experience;
  if (typeof r.onboarded === "boolean") p.onboarded = r.onboarded;
  return p;
}
