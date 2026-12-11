import { create } from "zustand";
import { routeAvailable } from "../lib/edition";

export type Route =
  | { name: "home" } | { name: "library" } | { name: "instance"; id: string; tab?: string }
  | { name: "discover"; kind?: string; query?: string; loader?: string; instance?: string; source?: string }
  | { name: "project"; source: string; id: string; instance?: string }
  | { name: "servers" } | { name: "downloads"; filter?: string } | { name: "diagnostics"; crash?: string; instance?: string }
  | { name: "performance"; instance?: string } | { name: "java" } | { name: "automation" } | { name: "studio"; instance?: string }
  | { name: "tools"; tool?: string } | { name: "community" } | { name: "themes"; edit?: string } | { name: "extensions"; page?: string }
  | { name: "accounts" } | { name: "settings"; section?: string };

interface NavState {
  route: Route;
  history: Route[];
  go: (r: Route) => void;
  back: () => void;
}

export const useNav = create<NavState>((set, get) => ({
  route: { name: "home" },
  history: [],
  go: (r) => {
    if (!routeAvailable(r.name)) return;
    const cur = get().route;
    if (JSON.stringify(cur) === JSON.stringify(r)) return;
    set({ route: r, history: [...get().history.slice(-40), cur] });
  },
  back: () => {
    const h = get().history;
    if (h.length === 0) return;
    set({ route: h[h.length - 1], history: h.slice(0, -1) });
  },
}));

export const go = (r: Route) => useNav.getState().go(r);

/** Resolve an in-app link from notifications ("instance:<id>", "crash:<id>", "tool:cleanup"). */
export function followLink(link: string | null) {
  if (!link) return;
  const [kind, rest] = link.split(/:(.*)/s);
  switch (kind) {
    case "instance": return go({ name: "instance", id: rest });
    case "crash": return go({ name: "diagnostics", crash: rest });
    case "tool": return go({ name: "tools", tool: rest });
    case "downloads": return go({ name: "downloads" });
    case "about": return go({ name: "settings", section: "about" });
  }
}
