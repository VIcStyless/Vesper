import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { api, errorMessage } from "../lib/ipc";
import type * as T from "../lib/types";

interface UpdateStore {
  /** What the signed manifest offers this installation, for `forVersion`. */
  readiness: T.UpdateReadiness | null;
  forVersion: string | null;
  preparing: boolean;
  prepareError: string | null;
  /** Set while an update downloads and installs (and after a failure). */
  progress: T.UpdateProgress | null;
  prepare: (version: string, force?: boolean) => Promise<void>;
  install: () => Promise<void>;
}

export const useUpdate = create<UpdateStore>((set, get) => ({
  readiness: null,
  forVersion: null,
  preparing: false,
  prepareError: null,
  progress: null,

  prepare: async (version, force = false) => {
    const s = get();
    if (s.preparing || (!force && s.forVersion === version && (s.readiness || s.prepareError))) return;
    // A fresh check replaces the outcome of a failed attempt.
    set({ preparing: true, prepareError: null, forVersion: version, progress: s.progress?.phase === "failed" ? null : s.progress });
    try {
      set({ readiness: await api.appUpdatePrepare() });
    } catch (e) {
      set({ readiness: null, prepareError: errorMessage(e) });
    }
    set({ preparing: false });
  },

  install: async () => {
    const p = get().progress;
    if (p && p.phase !== "failed") return;
    set({ progress: { phase: "downloading", downloaded: 0, total: null } });
    try {
      await api.appUpdateInstall();
    } catch (e) {
      set({ progress: { phase: "failed", message: errorMessage(e) } });
    }
  },
}));

let listening = false;
/** Progress events from the backend while an update installs. */
export function listenForUpdateProgress() {
  if (listening) return;
  listening = true;
  void listen<T.UpdateProgress>("vesper://app-update", ({ payload }) => useUpdate.setState({ progress: payload }));
}

/** Why the update can't be installed right now, if something in the launcher is busy. */
export function busyReason(running: Record<string, unknown>, jobs: Record<string, { state: string }>): "closeGame" | "waitDownloads" | null {
  if (Object.keys(running).length > 0) return "closeGame";
  if (Object.values(jobs).some((j) => j.state === "queued" || j.state === "running")) return "waitDownloads";
  return null;
}
