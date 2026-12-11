import { convertFileSrc } from "@tauri-apps/api/core";
import { fontStacks, type Theme } from "./schema";

const shadows = {
  none: "none",
  soft: "0 1px 2px rgba(0,0,0,0.06), 0 4px 14px rgba(0,0,0,0.08)",
  medium: "0 1px 2px rgba(0,0,0,0.25), 0 8px 28px rgba(0,0,0,0.28)",
  strong: "0 2px 0 rgba(0,0,0,0.6), 0 12px 40px rgba(0,0,0,0.5)",
};

const densityScale = { compact: 0.82, comfortable: 1, spacious: 1.18 };

/** Mix a color with transparency for glass surfaces (only for hex colors; others pass through). */
function withAlpha(c: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) return c;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha.toFixed(3)})`;
}

export interface ApplyOptions {
  reducedMotion?: boolean;
  densityOverride?: "compact" | "comfortable" | "spacious" | null;
  /** Vesper Lite: opaque surfaces and no backdrop blur, the costliest effects on weak GPUs. */
  lite?: boolean;
}

export function applyTheme(theme: Theme, opts: ApplyOptions = {}, root: HTMLElement = document.documentElement) {
  const t = theme.tokens;
  const set = (k: string, v: string) => root.style.setProperty(k, v);
  const opaque = opts.lite ? 1 : 1 - t.transparency;
  set("--bg", t.bg);
  set("--bg-elevated", t.bgElevated);
  set("--surface", withAlpha(t.surface, opaque));
  set("--surface-solid", t.surface);
  set("--surface-hover", t.surfaceHover);
  set("--border", t.border);
  set("--text", t.text);
  set("--text-muted", t.textMuted);
  set("--text-faint", t.textFaint);
  set("--primary", t.primary);
  set("--primary-text", t.primaryText);
  set("--secondary", t.secondary);
  set("--accent", t.accent);
  set("--success", t.success);
  set("--warning", t.warning);
  set("--danger", t.danger);
  set("--sidebar-bg", withAlpha(t.sidebarBg, Math.min(1, opaque + 0.15)));
  set("--sidebar-text", t.sidebarText);
  set("--titlebar-bg", withAlpha(t.titlebarBg, Math.min(1, opaque + 0.15)));
  set("--card-bg", withAlpha(t.cardBg, opaque));
  set("--input-bg", t.inputBg);
  set("--play-from", t.playFrom);
  set("--play-to", t.playTo);
  set("--shadow", shadows[t.shadow]);
  set("--radius", `${t.radius}px`);
  set("--radius-sm", `${Math.max(0, Math.round(t.radius * 0.6))}px`);
  set("--radius-btn", `${t.buttonRadius}px`);
  set("--font", fontStacks[t.fontFamily]);
  set("--font-size", `${t.fontSize}px`);
  const density = opts.densityOverride ?? t.density;
  set("--space", `${densityScale[density] * 8}px`);
  const speed = opts.reducedMotion ? 0 : t.animationSpeed;
  set("--speed", String(speed));
  set("--dur-fast", `${Math.round(120 * speed)}ms`);
  set("--dur", `${Math.round(200 * speed)}ms`);
  set("--dur-slow", `${Math.round(360 * speed)}ms`);
  set("--blur", `${opts.lite ? 0 : t.blur}px`);
  set("--icon-stroke", t.iconStyle === "bold" ? "2.25" : "1.75");
  set("--bg-gradient", t.gradient.enabled ? `linear-gradient(${t.gradient.angle}deg, ${t.gradient.from}, ${t.gradient.to})` : "none");
  root.dataset.mode = theme.mode;
  root.dataset.reducedMotion = speed === 0 ? "true" : "false";
  root.dataset.edition = opts.lite ? "lite" : "full";
  // Blurring what is behind an opaque surface changes nothing on screen but costs a lot,
  // especially over animated backgrounds, so glass is only on when surfaces let light through.
  root.dataset.glass = !opts.lite && t.transparency > 0 && t.blur > 0 ? "true" : "false";
  root.style.colorScheme = theme.mode;
}

export function backgroundUrl(theme: Theme): string | null {
  const b = theme.background;
  if ((b.type === "image" || b.type === "video") && b.value) return convertFileSrc(b.value);
  return null;
}
