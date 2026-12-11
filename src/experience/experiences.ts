/**
 * Theme experiences: each one is a different application shell, navigation model, home and
 * library composition, with its own visual language. Palettes (theme tokens) color them; the
 * data and operations underneath (instances, launching, mods…) are the same for all of them.
 */
import { useApp } from "../store/app";
import { useActiveTheme } from "../components/Shell";
import { LITE } from "../lib/edition";
import { BUILTIN_THEMES } from "../theme/builtins";

export const EXPERIENCE_IDS = ["studio", "nexus", "command", "atelier", "voxel", "classic"] as const;
export type ExperienceId = (typeof EXPERIENCE_IDS)[number];

/** How navigation is arranged around the page. */
export type ShellKind = "sidebar" | "rail" | "top" | "hotbar" | "compact";

export interface Experience {
  id: ExperienceId;
  shell: ShellKind;
  /** Built-in theme that shows the experience at its best; picking the experience applies it. */
  theme: string | null;
}

export const EXPERIENCES: Record<ExperienceId, Experience> = {
  studio: { id: "studio", shell: "sidebar", theme: null },
  nexus: { id: "nexus", shell: "sidebar", theme: "nexus" },
  command: { id: "command", shell: "rail", theme: "command" },
  atelier: { id: "atelier", shell: "top", theme: "atelier" },
  voxel: { id: "voxel", shell: "hotbar", theme: "voxel" },
  classic: { id: "classic", shell: "compact", theme: "classic-launcher" },
};

export const isExperienceId = (v: unknown): v is ExperienceId => typeof v === "string" && (EXPERIENCE_IDS as readonly string[]).includes(v);

/**
 * The experience in use: a preview if one is running, else the theme's own experience (themes
 * made for an experience carry it), else the one the user picked. Vesper Lite always uses Studio.
 */
export function useExperience(): Experience {
  const theme = useActiveTheme();
  const picked = useApp((s) => s.prefs.experience);
  const preview = useApp((s) => s.previewExperience);
  if (LITE) return EXPERIENCES.studio;
  const id = preview ?? theme.experience ?? picked;
  return EXPERIENCES[isExperienceId(id) ? id : "studio"];
}

/** Switch experience: also applies its signature theme, so it looks the way it was designed. */
export function applyExperience(id: ExperienceId) {
  const exp = EXPERIENCES[id];
  const { prefs, setPrefs, userThemes } = useApp.getState();
  const patch: Partial<typeof prefs> = { experience: id };
  if (exp.theme) patch.themeId = exp.theme;
  else {
    // Studio has no signature theme: leave a palette that's tied to another experience.
    const current = userThemes.find((t) => t.id === prefs.themeId);
    if (!current && ["nexus", "command", "atelier", "voxel", "classic-launcher"].includes(prefs.themeId)) patch.themeId = "midnight";
  }
  setPrefs(patch);
  useApp.getState().set({ previewExperience: null, previewTheme: null });
}

/** Try an experience (with its signature theme) without saving anything. */
export function previewExperience(id: ExperienceId | null) {
  const { set } = useApp.getState();
  const themeId = id ? EXPERIENCES[id].theme : null;
  set({ previewExperience: id, previewTheme: themeId ? BUILTIN_THEMES.find((t) => t.id === themeId) ?? null : null });
}
