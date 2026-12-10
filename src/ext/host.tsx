import { useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { useApp } from "../store/app";
import { api } from "../lib/ipc";
import type { ExtInstalled } from "../lib/types";
import { t } from "../i18n";

/**
 * Extension bridge (API v1). Extensions run in an iframe with `sandbox="allow-scripts"` only:
 * opaque origin, no access to the launcher DOM, IPC or storage, and the protocol handler adds a CSP
 * with `connect-src 'none'`. They talk to the host with postMessage:
 *   → { vesper: 1, id, method, params }    ← { vesper: 1, id, result } | { vesper: 1, id, error }
 */
type Handler = (ext: ExtInstalled, params: Record<string, unknown>) => Promise<unknown>;

const METHODS: Record<string, { permission: string | null; run: Handler }> = {
  "host.info": { permission: null, run: async () => ({ apiVersion: 1, language: useApp.getState().settings?.language ?? "en" }) },
  "theme.get": {
    permission: null,
    run: async () => {
      const style = getComputedStyle(document.documentElement);
      const vars = ["--bg", "--surface-solid", "--text", "--text-muted", "--primary", "--secondary", "--accent", "--border", "--radius", "--font"];
      return Object.fromEntries(vars.map((v) => [v.slice(2), style.getPropertyValue(v).trim()]));
    },
  },
  "instances.list": {
    permission: "instances:read",
    run: async () =>
      useApp.getState().instances.map((i) => ({ id: i.id, name: i.name, minecraft: i.minecraft, loader: i.loader, playtimeSecs: i.playtimeSecs, lastPlayed: i.lastPlayed, favorite: i.favorite })),
  },
  "instances.launch": {
    permission: "instances:launch",
    run: async (ext, p) => {
      const id = String(p.id ?? "");
      const inst = useApp.getState().instances.find((i) => i.id === id);
      if (!inst) throw new Error("unknown instance");
      const ok = await ask(t("extensions.launchConfirm", { ext: ext.manifest.name, name: inst.name }), { title: ext.manifest.name, kind: "info" });
      if (!ok) throw new Error("denied by user");
      await useApp.getState().launch(id);
      return true;
    },
  },
  notify: {
    permission: "notifications",
    run: async (ext, p) => {
      useApp.getState().toast({ level: "info", title: `${ext.manifest.name}: ${String(p.title ?? "").slice(0, 80)}`, body: String(p.body ?? "").slice(0, 240) });
      return true;
    },
  },
  "system.metrics": {
    permission: "system:read",
    run: async () => {
      const m = await api.systemMetrics();
      return { cpuPercent: m.cpuPercent, usedMemoryMb: m.usedMemoryMb, totalMemoryMb: m.totalMemoryMb, gpuBusyPercent: m.gpuBusyPercent };
    },
  },
  "content.search": {
    permission: "content:search",
    run: async (_e, p) => {
      const r = await api.search({ source: "modrinth", query: String(p.query ?? "").slice(0, 100), kind: String(p.kind ?? "mod"), sort: "relevance", offset: 0, limit: Math.min(20, Number(p.limit ?? 10)) });
      return r.hits.map((h) => ({ id: h.id, title: h.title, description: h.description, downloads: h.downloads, iconUrl: h.iconUrl }));
    },
  },
  "storage.get": { permission: "storage", run: async (ext, p) => api.extensionStorageGet(ext.manifest.id, String(p.key ?? "")) },
  "storage.set": { permission: "storage", run: async (ext, p) => api.extensionStorageSet(ext.manifest.id, String(p.key ?? ""), String(p.value ?? "")) },
};

export function extensionUrl(ext: ExtInstalled, entry: string): string {
  // Keep real path separators so relative imports inside the extension resolve correctly.
  const base = convertFileSrc(ext.manifest.id, "vesperext");
  return `${base}/${entry.split("/").map(encodeURIComponent).join("/")}`;
}

export function ExtensionFrame({ ext, entry, height }: { ext: ExtInstalled; entry: string; height: number | string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let calls = 0;
    const window0 = Date.now();
    const onMessage = async (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return;
      const msg = e.data as { vesper?: number; id?: unknown; method?: unknown; params?: unknown };
      if (!msg || msg.vesper !== 1 || typeof msg.method !== "string") return;
      const reply = (body: Record<string, unknown>) => ref.current?.contentWindow?.postMessage({ vesper: 1, id: msg.id, ...body }, "*");
      // Basic rate limit: 120 calls per minute per frame.
      calls++;
      if (calls > 120 && Date.now() - window0 < 60_000) return reply({ error: "rate limited" });
      const m = METHODS[msg.method];
      if (!m) return reply({ error: `unknown method ${msg.method}` });
      if (m.permission && !ext.manifest.permissions.includes(m.permission)) return reply({ error: `permission ${m.permission} not granted` });
      try {
        const params = msg.params && typeof msg.params === "object" ? (msg.params as Record<string, unknown>) : {};
        reply({ result: await m.run(ext, params) });
      } catch (err) {
        reply({ error: err instanceof Error ? err.message : String(err) });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [ext]);
  return (
    <iframe
      ref={ref}
      title={ext.manifest.name}
      src={extensionUrl(ext, entry)}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      style={{ width: "100%", height, border: 0, borderRadius: "var(--radius-sm)", background: "transparent", colorScheme: "normal" }}
    />
  );
}
