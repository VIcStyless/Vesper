/**
 * Ambient background particles drawn on one 2D canvas.
 *
 * Built to stay cheap: the particle count scales with the window area and is capped, the device
 * pixel ratio is capped, frames are limited to ~45 fps, and the loop stops completely whenever
 * there is nothing to draw (no ambient style and no live bursts) or the window is hidden.
 */

export const PARTICLE_STYLES = ["stars", "fireflies", "snow", "embers", "petals", "bubbles", "pixels"] as const;
export type ParticleStyle = (typeof PARTICLE_STYLES)[number];
export type ParticleChoice = ParticleStyle | "auto" | "none";
export type ParticleDensity = "low" | "medium" | "high";

/** The style "auto" picks for each built-in theme; custom themes get stars. */
const THEME_STYLES: Record<string, ParticleStyle> = {
  midnight: "stars", obsidian: "stars", aurora: "stars", cyberpunk: "pixels", ocean: "bubbles", sakura: "petals",
  forest: "fireflies", arctic: "snow", sunset: "fireflies", classic: "pixels", redstone: "pixels", nether: "embers",
};

export function resolveStyle(choice: ParticleChoice, themeId: string): ParticleStyle | null {
  if (choice === "none") return null;
  if (choice === "auto") return THEME_STYLES[themeId] ?? "stars";
  return choice;
}

const DENSITY = { low: 0.45, medium: 1, high: 1.8 };
const MAX_PARTICLES = 220;

/** How many ambient particles to draw for a window of this size. */
export function particleCount(width: number, height: number, density: ParticleDensity): number {
  const base = (width * height) / 16000;
  return Math.max(0, Math.min(MAX_PARTICLES, Math.round(base * DENSITY[density])));
}

export interface Palette { primary: string; secondary: string; accent: string; text: string; light: boolean }

interface P {
  x: number; y: number; vx: number; vy: number; r: number; a: number; phase: number; spin: number; angle: number;
  color: string; life: number; maxLife: number; burst: boolean;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export class ParticleField {
  private ctx: CanvasRenderingContext2D;
  private ps: P[] = [];
  private bursts: P[] = [];
  private style: ParticleStyle | null = null;
  private density: ParticleDensity = "medium";
  private palette: Palette = { primary: "#7c5cff", secondary: "#3d8bff", accent: "#ffd27a", text: "#ffffff", light: false };
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private paused = false;
  private pointer: { x: number; y: number } | null = null;
  interactive = true;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas is not available");
    this.ctx = ctx;
  }

  configure(style: ParticleStyle | null, density: ParticleDensity, palette: Palette) {
    const reseed = style !== this.style || density !== this.density;
    this.style = style;
    this.density = density;
    this.palette = palette;
    if (reseed) this.seed();
    else for (const p of this.ps) p.color = this.colorFor();
    this.kick();
  }

  resize(width: number, height: number) {
    // Soft background dots don't need HiDPI sharpness; 1x keeps the per-frame fill cost low.
    this.dpr = 1;
    this.w = width;
    this.h = height;
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.seed();
    this.kick();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.ctx.clearRect(0, 0, this.w, this.h);
    } else this.kick();
  }

  setPointer(x: number | null, y = 0) {
    this.pointer = x === null ? null : { x, y };
  }

  /** A short spray of sparks, e.g. from the Play button. */
  burst(x: number, y: number) {
    if (this.paused) return;
    const colors = [this.palette.primary, this.palette.secondary, this.palette.accent];
    for (let i = 0; i < 34; i++) {
      const ang = rand(0, Math.PI * 2);
      const sp = rand(1.5, 6);
      this.bursts.push({
        x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 2, r: rand(1.5, 3.6), a: 1, phase: 0, spin: rand(-0.3, 0.3),
        angle: rand(0, 6), color: pick(colors), life: 0, maxLife: rand(40, 70), burst: true,
      });
    }
    this.kick();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ps = [];
    this.bursts = [];
  }

  private colorFor(): string {
    const { primary, secondary, accent, text, light } = this.palette;
    switch (this.style) {
      case "snow": return light ? secondary : "#ffffff";
      case "stars": return pick([text, text, secondary, accent]);
      case "fireflies": return pick([accent, accent, primary]);
      case "embers": return pick([accent, primary, "#ff7a2f"]);
      case "petals": return pick([primary, primary, accent]);
      case "bubbles": return pick([secondary, text]);
      default: return pick([primary, secondary, accent]);
    }
  }

  private spawn(anywhere: boolean): P {
    const s = this.style;
    const p: P = {
      x: rand(0, this.w), y: rand(0, this.h), vx: 0, vy: 0, r: 1, a: 1, phase: rand(0, Math.PI * 2), spin: 0, angle: rand(0, 6),
      color: this.colorFor(), life: 0, maxLife: Infinity, burst: false,
    };
    switch (s) {
      case "stars": p.r = rand(0.5, 1.8); p.vx = rand(-0.03, 0.03); p.vy = rand(-0.02, 0.02); break;
      case "fireflies": p.r = rand(1, 2.4); p.vx = rand(-0.25, 0.25); p.vy = rand(-0.25, 0.25); break;
      case "snow": p.r = rand(0.8, 2.8); p.vy = rand(0.25, 0.9); p.vx = rand(-0.15, 0.15); if (!anywhere) p.y = -5; break;
      case "embers": p.r = rand(1.1, 2.8); p.vy = -rand(0.3, 1.1); p.vx = rand(-0.2, 0.2); if (!anywhere) p.y = this.h + 5; break;
      case "petals": p.r = rand(3, 6); p.vy = rand(0.3, 0.8); p.vx = rand(0.1, 0.5); p.spin = rand(-0.03, 0.03); if (!anywhere) { p.y = -8; p.x = rand(-this.w * 0.2, this.w); } break;
      case "bubbles": p.r = rand(2, 6); p.vy = -rand(0.2, 0.6); if (!anywhere) p.y = this.h + 8; break;
      case "pixels": p.r = rand(1.5, 3.5); p.vy = -rand(0.1, 0.45); p.vx = rand(-0.08, 0.08); if (!anywhere) p.y = this.h + 4; break;
    }
    return p;
  }

  private seed() {
    if (!this.style || this.w === 0) {
      this.ps = [];
      return;
    }
    const n = particleCount(this.w, this.h, this.density);
    this.ps = Array.from({ length: n }, () => this.spawn(true));
  }

  private kick() {
    if (this.raf || this.paused) return;
    if (this.ps.length === 0 && this.bursts.length === 0) {
      this.ctx.clearRect(0, 0, this.w, this.h);
      return;
    }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (this.paused) return;
    const elapsed = now - this.last;
    if (elapsed < 31) {
      // ~30 fps is plenty for slow ambient motion and a fraction of the cost on 90/144 Hz screens.
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    const dt = Math.min(3, elapsed / 16.67);
    this.last = now;
    this.step(dt, now);
    this.draw(now);
    if (this.ps.length || this.bursts.length) this.raf = requestAnimationFrame(this.frame);
    else this.ctx.clearRect(0, 0, this.w, this.h);
  };

  private step(dt: number, now: number) {
    const ptr = this.interactive ? this.pointer : null;
    for (let i = 0; i < this.ps.length; i++) {
      const p = this.ps[i];
      const t = now / 1000;
      if (this.style === "fireflies") {
        p.vx += Math.cos(t * 0.6 + p.phase) * 0.006 * dt;
        p.vy += Math.sin(t * 0.5 + p.phase * 1.3) * 0.006 * dt;
        p.vx *= 0.995; p.vy *= 0.995;
      } else if (this.style === "snow" || this.style === "petals") {
        p.x += Math.sin(t * 0.8 + p.phase) * 0.25 * dt;
      } else if (this.style === "bubbles") {
        p.x += Math.sin(t * 1.4 + p.phase) * 0.2 * dt;
      }
      if (ptr) {
        const dx = p.x - ptr.x, dy = p.y - ptr.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 110 * 110 && d2 > 1) {
          const f = (1 - Math.sqrt(d2) / 110) * 0.9 * dt;
          const d = Math.sqrt(d2);
          p.x += (dx / d) * f;
          p.y += (dy / d) * f;
        }
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
      const m = 12;
      const out = p.x < -m * 3 || p.x > this.w + m * 3 || p.y < -m * 3 || p.y > this.h + m * 3;
      if (out) {
        if (this.style === "stars" || this.style === "fireflies") {
          p.x = (p.x + this.w) % this.w;
          p.y = (p.y + this.h) % this.h;
        } else this.ps[i] = this.spawn(false);
      }
    }
    for (const b of this.bursts) {
      b.vy += 0.12 * dt;
      b.vx *= 0.98;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      b.life += dt;
      b.a = Math.max(0, 1 - b.life / b.maxLife);
    }
    this.bursts = this.bursts.filter((b) => b.life < b.maxLife);
  }

  private draw(now: number) {
    const c = this.ctx;
    const t = now / 1000;
    c.clearRect(0, 0, this.w, this.h);
    const glow = this.style === "fireflies" || this.style === "embers";
    for (const p of this.ps) {
      let alpha: number;
      switch (this.style) {
        case "stars": alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.6 + p.phase * 3)); break;
        case "fireflies": alpha = 0.15 + 0.75 * Math.max(0, Math.sin(t * 1.1 + p.phase)); break;
        case "embers": alpha = (0.35 + 0.65 * Math.max(0, Math.min(1, p.y / this.h))) * (0.7 + 0.3 * Math.sin(t * 8 + p.phase)); break;
        case "snow": alpha = this.palette.light ? 0.5 : 0.75; break;
        case "bubbles": alpha = 0.45; break;
        case "petals": alpha = 0.7; break;
        default: alpha = 0.55 + 0.25 * Math.sin(t * 2 + p.phase);
      }
      c.globalAlpha = alpha;
      c.fillStyle = p.color;
      c.strokeStyle = p.color;
      if (glow) {
        // A soft halo without shadowBlur (which is slow on software-rendered canvases).
        c.globalAlpha = alpha * 0.18;
        c.beginPath();
        c.arc(p.x, p.y, p.r * 4, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = alpha;
      }
      switch (this.style) {
        case "pixels":
          c.fillRect(Math.round(p.x), Math.round(p.y), Math.ceil(p.r), Math.ceil(p.r));
          break;
        case "bubbles":
          c.lineWidth = 1;
          c.beginPath();
          c.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          c.stroke();
          break;
        case "petals":
          c.save();
          c.translate(p.x, p.y);
          c.rotate(p.angle);
          c.beginPath();
          c.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
          break;
        default:
          c.beginPath();
          c.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          c.fill();
      }
    }
    for (const b of this.bursts) {
      c.globalAlpha = b.a;
      c.fillStyle = b.color;
      c.save();
      c.translate(b.x, b.y);
      c.rotate(b.angle);
      c.fillRect(-b.r, -b.r, b.r * 2, b.r * 2);
      c.restore();
    }
    c.globalAlpha = 1;
  }
}
