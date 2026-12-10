import { describe, expect, it } from "vitest";
import { parseTheme } from "./schema";
import { BUILTIN_THEMES } from "./builtins";
import { sanitizePrefs, DEFAULT_PREFS } from "../store/prefs";

describe("themes", () => {
  it("ships at least the twelve required built-in themes, all valid", () => {
    const ids = BUILTIN_THEMES.map((t) => t.id);
    for (const id of ["midnight", "obsidian", "aurora", "cyberpunk", "ocean", "sakura", "forest", "arctic", "sunset", "classic", "redstone", "nether"]) expect(ids).toContain(id);
    for (const t of BUILTIN_THEMES) expect(parseTheme(t).ok).toBe(true);
  });

  it("rejects CSS injection and code in color values", () => {
    const base = structuredClone(BUILTIN_THEMES[0]);
    for (const evil of ["red; background:url(https://x)", "url(javascript:alert(1))", "var(--x)", "expression(alert(1))", "#fff}body{display:none"]) {
      const t = { ...base, tokens: { ...base.tokens, primary: evil } };
      expect(parseTheme(t).ok).toBe(false);
    }
  });

  it("accepts rgba/hsl and rejects unknown fonts or out-of-range numbers", () => {
    const base = structuredClone(BUILTIN_THEMES[0]);
    expect(parseTheme({ ...base, tokens: { ...base.tokens, primary: "hsla(260, 80%, 60%, 0.5)" } }).ok).toBe(true);
    expect(parseTheme({ ...base, tokens: { ...base.tokens, fontFamily: "Comic Sans" } }).ok).toBe(false);
    expect(parseTheme({ ...base, tokens: { ...base.tokens, radius: 999 } }).ok).toBe(false);
    expect(parseTheme({ ...base, id: "../evil" }).ok).toBe(false);
  });

  it("sanitizes stored UI preferences", () => {
    const p = sanitizePrefs({ sidebarWidth: 9999, navOrder: ["library", "bogus"], navHidden: ["home", "java"], shortcuts: { palette: "Mod+P", evil: "x" } });
    expect(p.sidebarWidth).toBe(340);
    expect(p.navOrder[0]).toBe("library");
    expect(p.navOrder).not.toContain("bogus");
    expect(p.navHidden).toEqual(["java"]);
    expect(p.shortcuts.palette).toBe("Mod+P");
    expect("evil" in p.shortcuts).toBe(false);
    expect(sanitizePrefs("garbage")).toEqual(DEFAULT_PREFS);
  });
});
