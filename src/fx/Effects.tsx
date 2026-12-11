import { useEffect, useRef } from "react";
import { useApp } from "../store/app";
import { useActiveTheme } from "../components/Shell";
import { ParticleField, resolveStyle } from "./particles";

function reducedMotion(pref: boolean) {
  return pref || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Background particle canvas. Stops drawing while the window is hidden or (optionally) a game runs. */
export function Particles() {
  const ref = useRef<HTMLCanvasElement>(null);
  const field = useRef<ParticleField | null>(null);
  const theme = useActiveTheme();
  const prefs = useApp((s) => s.prefs);
  const gameRunning = useApp((s) => Object.keys(s.running).length > 0);
  const still = reducedMotion(prefs.reducedMotion);
  const style = still ? null : resolveStyle(prefs.particles, theme.id);
  const bursts = !still && prefs.fx.bursts;
  const mounted = style !== null || bursts;
  const pausedRef = useRef(false);
  const burstsRef = useRef(bursts);
  burstsRef.current = bursts;
  pausedRef.current = gameRunning && prefs.fx.pauseInGame;

  useEffect(() => {
    if (!mounted || !ref.current) return;
    let f: ParticleField;
    try {
      f = new ParticleField(ref.current);
    } catch {
      return; // No 2D canvas (very old or locked-down GPU stack): simply no particles.
    }
    field.current = f;
    const resize = () => f.resize(window.innerWidth, window.innerHeight);
    resize();
    // Draw only while someone can be looking: visible, focused, and no game running.
    const onVis = () => f.setPaused(document.hidden || !document.hasFocus() || pausedRef.current);
    const onMove = (e: PointerEvent) => f.setPointer(e.clientX, e.clientY);
    const onLeave = () => f.setPointer(null);
    const onBurst = (e: Event) => {
      const d = (e as CustomEvent<{ x: number; y: number }>).detail;
      if (burstsRef.current) f.burst(d.x, d.y);
    };
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    window.addEventListener("blur", onVis);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    window.addEventListener("vesper:burst", onBurst);
    return () => {
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      window.removeEventListener("blur", onVis);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("vesper:burst", onBurst);
      f.destroy();
      field.current = null;
    };
  }, [mounted]);

  const t = theme.tokens;
  useEffect(() => {
    const f = field.current;
    if (!f) return;
    f.interactive = prefs.particlesInteractive;
    f.configure(style, prefs.particleDensity, { primary: t.primary, secondary: t.secondary, accent: t.accent, text: t.text, light: theme.mode === "light" });
    f.setPaused(document.hidden || !document.hasFocus() || pausedRef.current);
  }, [mounted, style, prefs.particleDensity, prefs.particlesInteractive, t.primary, t.secondary, t.accent, t.text, theme.mode, gameRunning, prefs.fx.pauseInGame]);

  if (!mounted) return null;
  return <canvas ref={ref} className="fx-particles" aria-hidden />;
}

/**
 * Pointer effects done with one delegated listener each: a spotlight that follows the cursor
 * across cards, a ripple on button presses, and a spark burst from Play buttons.
 */
export function EffectsApplier() {
  const prefs = useApp((s) => s.prefs);
  const still = reducedMotion(prefs.reducedMotion);
  const { spotlight, ripple, glow, bursts } = prefs.fx;

  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle("fx-spotlight", spotlight);
    root.toggle("fx-ripple", ripple && !still);
    root.toggle("fx-glow", glow && !still);
    return () => { root.remove("fx-spotlight", "fx-ripple", "fx-glow"); };
  }, [spotlight, ripple, glow, still]);

  useEffect(() => {
    if (!spotlight) return;
    let frame = 0;
    let pending: { el: HTMLElement; x: number; y: number } | null = null;
    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(".card");
      if (!el) return;
      const r = el.getBoundingClientRect();
      pending = { el, x: e.clientX - r.left, y: e.clientY - r.top };
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pending) return;
        pending.el.style.setProperty("--mx", `${pending.x}px`);
        pending.el.style.setProperty("--my", `${pending.y}px`);
      });
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => { document.removeEventListener("pointermove", onMove); cancelAnimationFrame(frame); };
  }, [spotlight]);

  useEffect(() => {
    if (still || (!ripple && !bursts)) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const btn = (e.target as Element | null)?.closest?.<HTMLElement>(".btn");
      if (!btn || btn.matches(":disabled")) return;
      const r = btn.getBoundingClientRect();
      if (ripple) {
        const s = document.createElement("span");
        const size = Math.max(r.width, r.height) * 2;
        s.className = "fx-ripple-dot";
        s.style.width = s.style.height = `${size}px`;
        s.style.left = `${e.clientX - r.left - size / 2}px`;
        s.style.top = `${e.clientY - r.top - size / 2}px`;
        s.addEventListener("animationend", () => s.remove(), { once: true });
        btn.appendChild(s);
        setTimeout(() => s.remove(), 900);
      }
      if (bursts && btn.classList.contains("play") && !btn.classList.contains("running")) {
        window.dispatchEvent(new CustomEvent("vesper:burst", { detail: { x: r.left + r.width / 2, y: r.top + r.height / 2 } }));
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [ripple, bursts, still]);

  return null;
}
