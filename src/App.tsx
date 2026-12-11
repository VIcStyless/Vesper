import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useApp } from "./store/app";
import { useNav, type Route } from "./store/nav";
import { useT } from "./i18n";
import { Background, NotificationsDrawer, ThemeApplier, Toasts } from "./components/Shell";
import { ExperienceShell } from "./experience/Shells";
import { useExperience, type ExperienceId } from "./experience/experiences";
import { routeAvailable } from "./lib/edition";
import { CommandPalette } from "./components/CommandPalette";
import { CreateInstanceDialog, LoginDialog } from "./components/Dialogs";
import { Spinner, Callout } from "./components/ui";
import { useShortcuts } from "./lib/shortcuts";
import { errorMessage } from "./lib/ipc";
import { Onboarding } from "./pages/Onboarding";

/** Pages left out of Vesper Lite; never rendered because navigation refuses their routes. */
const Unavailable = (_: Record<string, unknown>) => null;
// Particles and pointer effects load separately, and not at all in Vesper Lite.
const Effects = __LITE__ ? null : lazy(() => import("./fx/Effects").then((m) => ({ default: () => <><m.Particles /><m.EffectsApplier /></> })));
const Home = lazy(() => import("./pages/Home"));
const LibraryPage = lazy(() => import("./pages/Library"));
const InstancePage = lazy(() => import("./pages/Instance"));
const Discover = lazy(() => import("./pages/Discover"));
const Project = lazy(() => import("./pages/Project"));
const Servers = __LITE__ ? Unavailable : lazy(() => import("./pages/Servers"));
const Downloads = lazy(() => import("./pages/Downloads"));
const Diagnostics = lazy(() => import("./pages/Diagnostics"));
const Performance = __LITE__ ? Unavailable : lazy(() => import("./pages/Performance"));
const JavaPage = lazy(() => import("./pages/Java"));
const Automation = __LITE__ ? Unavailable : lazy(() => import("./pages/Automation"));
const Studio = __LITE__ ? Unavailable : lazy(() => import("./pages/Studio"));
const Tools = __LITE__ ? Unavailable : lazy(() => import("./pages/Tools"));
const Community = __LITE__ ? Unavailable : lazy(() => import("./pages/Community"));
const Themes = __LITE__ ? Unavailable : lazy(() => import("./pages/Themes"));
const Extensions = __LITE__ ? Unavailable : lazy(() => import("./pages/Extensions"));
const Accounts = lazy(() => import("./pages/Accounts"));
const SettingsPage = lazy(() => import("./pages/Settings"));

// Each experience has its own home; the other pages are shared and styled by the experience.
const XP_HOMES: Partial<Record<ExperienceId, ReturnType<typeof lazy>>> = __LITE__ ? {} : {
  nexus: lazy(() => import("./experience/Homes").then((m) => ({ default: m.NexusHome }))),
  command: lazy(() => import("./experience/Homes").then((m) => ({ default: m.CommandHome }))),
  atelier: lazy(() => import("./experience/Homes").then((m) => ({ default: m.AtelierHome }))),
  voxel: lazy(() => import("./experience/Homes").then((m) => ({ default: m.VoxelHome }))),
  classic: lazy(() => import("./experience/Homes").then((m) => ({ default: m.ClassicHome }))),
};

function RoutedPage({ route }: { route: Route }) {
  const experience = useExperience();
  const XpHome = XP_HOMES[experience.id];
  if (route.name === "home" && XpHome) return <XpHome key={experience.id} />;
  return renderRoute(route);
}

function renderRoute(r: Route) {
  if (!routeAvailable(r.name)) return <Home />;
  switch (r.name) {
    case "home": return <Home />;
    case "library": return <LibraryPage />;
    case "instance": return <InstancePage id={r.id} tab={r.tab} key={r.id} />;
    case "discover": return <Discover initial={r} key={JSON.stringify(r)} />;
    case "project": return <Project source={r.source} id={r.id} instance={r.instance} key={r.source + r.id} />;
    case "servers": return <Servers />;
    case "downloads": return <Downloads filter={r.filter} />;
    case "diagnostics": return <Diagnostics crash={r.crash} instance={r.instance} />;
    case "performance": return <Performance instance={r.instance} />;
    case "java": return <JavaPage />;
    case "automation": return <Automation />;
    case "studio": return <Studio instance={r.instance} />;
    case "tools": return <Tools tool={r.tool} />;
    case "community": return <Community />;
    case "themes": return <Themes edit={r.edit} />;
    case "extensions": return <Extensions page={r.page} />;
    case "accounts": return <Accounts />;
    case "settings": return <SettingsPage section={r.section} />;
  }
}

export function App() {
  const t = useT();
  const ready = useApp((s) => s.ready);
  const init = useApp((s) => s.init);
  const prefs = useApp((s) => s.prefs);
  const route = useNav((s) => s.route);
  const [fatal, setFatal] = useState<string | null>(null);

  useEffect(() => {
    init().catch((e) => setFatal(errorMessage(e)));
  }, [init]);

  const handlers = useMemo(
    () => ({
      palette: () => useApp.getState().set({ paletteOpen: !useApp.getState().paletteOpen }),
      home: () => useNav.getState().go({ name: "home" }),
      library: () => useNav.getState().go({ name: "library" }),
      discover: () => useNav.getState().go({ name: "discover" }),
      servers: () => useNav.getState().go({ name: "servers" }),
      downloads: () => useNav.getState().go({ name: "downloads" }),
      settings: () => useNav.getState().go({ name: "settings" }),
      newInstance: () => useApp.getState().set({ createOpen: true }),
      notifications: () => useApp.getState().set({ notificationsOpen: !useApp.getState().notificationsOpen }),
      toggleSidebar: () => useApp.getState().setPrefs({ sidebarCollapsed: !useApp.getState().prefs.sidebarCollapsed }),
      back: () => useNav.getState().back(),
      playLast: () => {
        const last = useApp.getState().instances.filter((i) => i.lastPlayed).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0];
        if (last) void useApp.getState().launch(last.id);
      },
    }),
    [],
  );
  useShortcuts(prefs.shortcuts, handlers, ready);

  if (fatal) {
    return (
      <div style={{ padding: 40 }}>
        <ThemeApplier />
        <Callout tone="error" title={t("app.startFailed")}>{fatal}</Callout>
      </div>
    );
  }
  if (!ready) {
    return (
      <div style={{ height: "100%", display: "grid", placeItems: "center" }}>
        <ThemeApplier />
        <Spinner large />
      </div>
    );
  }
  return (
    <>
      <ThemeApplier />
      <Background />
      {Effects && <Suspense fallback={null}><Effects /></Suspense>}
      <ExperienceShell>
        <Suspense fallback={<div style={{ display: "grid", placeItems: "center", flex: 1 }}><Spinner large /></div>}>
          <RoutedPage route={route} />
        </Suspense>
      </ExperienceShell>
      <NotificationsDrawer />
      <CommandPalette />
      <CreateInstanceDialog />
      <LoginDialog />
      <Toasts />
      {!prefs.onboarded && <Onboarding />}
    </>
  );
}
