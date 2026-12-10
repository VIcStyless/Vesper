import { Box, Gem, Swords, Pickaxe, TreePine, Flame, Rocket, Castle, Sparkles, Mountain, Wand2, Package, Crown, Ghost, Snowflake, Heart } from "lucide-react";
import type { ComponentType } from "react";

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

export function InstanceIcon({ icon, size = "md" }: { icon: string; size?: "sm" | "md" | "lg" }) {
  const def = INSTANCE_ICONS[icon] ?? INSTANCE_ICONS.grass;
  const Icon = def.icon;
  const px = size === "sm" ? 18 : size === "lg" ? 42 : 24;
  return (
    <div className={`inst-icon ${size === "md" ? "" : size}`} style={{ color: def.color }} aria-hidden>
      <Icon size={px} />
    </div>
  );
}
