import { describe, expect, it } from "vitest";
import { EXPERIENCES, EXPERIENCE_IDS, isExperienceId } from "./experiences";
import { COLLECTIONS } from "./Collections";
import { BUILTIN_THEMES } from "../theme/builtins";
import { parseTheme } from "../theme/schema";
import { sanitizePrefs } from "../store/prefs";

describe("theme experiences", () => {
  it("gives every experience other than Studio its own signature theme and library presenter", () => {
    for (const id of EXPERIENCE_IDS) {
      const exp = EXPERIENCES[id];
      if (id === "studio") { expect(exp.theme).toBeNull(); continue; }
      const theme = BUILTIN_THEMES.find((t) => t.id === exp.theme);
      expect(theme, `${id} theme`).toBeDefined();
      expect(theme?.experience).toBe(id);
      expect(COLLECTIONS[id], `${id} collection`).toBeTypeOf("function");
    }
  });

  it("uses a different shell for each non-sidebar experience", () => {
    const shells = EXPERIENCE_IDS.map((id) => EXPERIENCES[id].shell).filter((s) => s !== "sidebar");
    expect(new Set(shells).size).toBe(shells.length);
  });

  it("validates the experience of imported themes and saved preferences", () => {
    const base = structuredClone(BUILTIN_THEMES[0]);
    expect(parseTheme({ ...base, experience: "voxel" }).ok).toBe(true);
    expect(parseTheme({ ...base, experience: "<script>" }).ok).toBe(false);
    expect(sanitizePrefs({ experience: "atelier" }).experience).toBe("atelier");
    expect(sanitizePrefs({ experience: "nope" }).experience).toBe("studio");
    expect(isExperienceId("command")).toBe(true);
    expect(isExperienceId("x")).toBe(false);
  });
});
