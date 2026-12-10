import { useState, type ComponentType } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Box, Gem, Swords, Pickaxe, TreePine, Flame, Rocket, Castle, Sparkles, Mountain, Wand2, Package, Crown, Ghost, Snowflake, Heart } from "lucide-react";
import { useApp } from "../store/app";

export const INSTANCE_ICONS: Record<string, { icon: ComponentType<{ size?: number }>; color: string }> = {
  grass: { icon: Box, color: "#6ab04c" },
  diamond: { icon: Gem, color: "#4dd8e8" },
  sword: { icon: Swords, color: "#e0e0e0" },
  pickaxe: { icon: Pickaxe, color: "#c9a26b" },
  tree: { icon: TreePine, color: "#4caf6e" },
  fire: { icon: Flame, color: "#ff7a45" },
  rocket: { icon: Rocket, color: "#7c5cff" },
  castle: { icon: Castle, color: "#a3a8bf" },
  magic: { icon: Sparkles, color: "#ffd27a" },
  mountain: { icon: Mountain, color: "#8fb3d1" },
  wand: { icon: Wand2, color: "#c04bd6" },
  pack: { icon: Package, color: "#f5b54a" },
  crown: { icon: Crown, color: "#ffcf40" },
  ghost: { icon: Ghost, color: "#d0d4ff" },
  snow: { icon: Snowflake, color: "#a5f3fc" },
  heart: { icon: Heart, color: "#ff5d6c" },
};

/** Accent color for an instance (banner tint); images fall back to the theme's primary. */
export function iconColor(icon: string): string {
  return INSTANCE_ICONS[icon]?.color ?? "var(--primary)";
}

/** Resolve image icons: modpack logos (https) or a custom image stored in the instance folder. */
export function iconImageUrl(icon: string, id: string | undefined, dataDir: string | undefined): string | null {
  if (icon.startsWith("https://")) return icon;
  if (icon.startsWith("file:") && id && dataDir) return convertFileSrc(`${dataDir}/instances/${id}/${icon.slice(5)}`);
  return null;
}

export function InstanceIcon({ icon, id, size = "md" }: { icon: string; id?: string; size?: "sm" | "md" | "lg" }) {
  const dataDir = useApp((s) => s.info?.dataDir);
  const [broken, setBroken] = useState(false);
  const px = size === "sm" ? 18 : size === "lg" ? 42 : 24;
  const cls = `inst-icon ${size === "md" ? "" : size}`;
  const img = broken ? null : iconImageUrl(icon, id, dataDir);
  if (img) {
    return (
      <div className={`${cls} has-image`} aria-hidden>
        <img src={img} alt="" onError={() => setBroken(true)} referrerPolicy="no-referrer" />
      </div>
    );
  }
  const def = INSTANCE_ICONS[icon] ?? INSTANCE_ICONS.grass;
  const Icon = def.icon;
  return (
    <div className={cls} style={{ color: def.color }} aria-hidden>
      <Icon size={px} />
    </div>
  );
}
