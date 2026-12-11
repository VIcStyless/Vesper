import type { Theme, ThemeTokens } from "./schema";

const darkBase: ThemeTokens = {
  bg: "#0d0e14", bgElevated: "#12131b", surface: "#171925", surfaceHover: "#1e2130", border: "rgba(255,255,255,0.08)",
  text: "#eceef7", textMuted: "#a3a8bf", textFaint: "#6b7089",
  primary: "#7c5cff", primaryText: "#ffffff", secondary: "#3d8bff", accent: "#ffd27a",
  success: "#3ecf8e", warning: "#f5b54a", danger: "#ff5d6c",
  sidebarBg: "#0f1018", sidebarText: "#c9cce0", titlebarBg: "#0d0e14", cardBg: "#151722", inputBg: "#10111a",
  playFrom: "#7c5cff", playTo: "#3d8bff",
  shadow: "medium", radius: 14, buttonRadius: 10, fontFamily: "system", fontSize: 14, density: "comfortable",
  animationSpeed: 1, transparency: 0, blur: 18,
  gradient: { enabled: true, from: "rgba(124,92,255,0.16)", to: "rgba(61,139,255,0)", angle: 160 }, iconStyle: "outline",
};

function theme(id: string, name: string, description: string, mode: "dark" | "light", tokens: Partial<ThemeTokens>, background: Theme["background"] = { type: "none", value: "", dim: 0.5, blur: 0 }, experience?: Theme["experience"]): Theme {
  return { schema: "vesper-theme/1", id, name, author: "Vesper", version: "1.0.0", description, mode, tokens: { ...darkBase, ...tokens }, background, ...(experience ? { experience } : {}) };
}

const none: Theme["background"] = { type: "none", value: "", dim: 0.5, blur: 0 };

/** Signature themes of the experiences (src/experience): each carries its own layout. */
export const EXPERIENCE_THEMES: Theme[] = [
  theme("nexus", "Nexus", "A gaming library: big artwork, shelves of instances and an immersive hero.", "dark", {
    bg: "#07080d", bgElevated: "#0d0f17", surface: "#121522", surfaceHover: "#1a1e30", cardBg: "#10131f", sidebarBg: "#090a11", titlebarBg: "#07080d",
    inputBg: "#0b0d16", primary: "#6d7dff", secondary: "#38bdf8", accent: "#fbbf24", playFrom: "#5b6cff", playTo: "#22d3ee",
    radius: 18, buttonRadius: 12, fontFamily: "inter", shadow: "strong",
    gradient: { enabled: true, from: "rgba(91,108,255,0.18)", to: "rgba(7,8,13,0)", angle: 180 },
  }, none, "nexus"),
  theme("command", "Command", "A control center: dense panels, live system data and an icon rail.", "dark", {
    bg: "#0a0d10", bgElevated: "#0e1216", surface: "#11161b", surfaceHover: "#18202a", border: "rgba(120,200,255,0.12)", cardBg: "#0f1419", sidebarBg: "#080b0e",
    titlebarBg: "#080b0e", inputBg: "#0b1014", text: "#d7e6f0", textMuted: "#8ea4b4", textFaint: "#5a6f7e",
    primary: "#2dd4bf", primaryText: "#04110f", secondary: "#38bdf8", accent: "#f59e0b", playFrom: "#14b8a6", playTo: "#0ea5e9",
    radius: 6, buttonRadius: 4, fontFamily: "jetbrains", fontSize: 13, density: "compact", shadow: "none", animationSpeed: 0.6,
    gradient: { enabled: false, from: "#000000", to: "#000000", angle: 180 },
  }, none, "command"),
  theme("atelier", "Atelier", "Editorial and calm: serif type, generous space, almost no chrome.", "light", {
    bg: "#f6f3ee", bgElevated: "#fbf9f5", surface: "#ffffff", surfaceHover: "#f0ebe3", border: "rgba(40,30,20,0.09)", text: "#1f1b16",
    textMuted: "#6b6258", textFaint: "#a1978b", primary: "#1f1b16", primaryText: "#f6f3ee", secondary: "#8a5a2b", accent: "#b4532a",
    success: "#2f7d55", warning: "#b7791f", danger: "#b4342a", sidebarBg: "#f6f3ee", sidebarText: "#3c342b", titlebarBg: "#f6f3ee",
    cardBg: "#fffdf9", inputBg: "#ffffff", playFrom: "#1f1b16", playTo: "#3c342b", radius: 4, buttonRadius: 28, fontFamily: "serif",
    fontSize: 15, density: "spacious", shadow: "none", blur: 0, gradient: { enabled: false, from: "#000000", to: "#000000", angle: 180 },
  }, none, "atelier"),
  theme("voxel", "Voxel", "Block by block: square surfaces, inventory slots and a hotbar to get around.", "dark", {
    bg: "#1b1a17", bgElevated: "#24221e", surface: "#2c2a25", surfaceHover: "#38352f", border: "#0e0d0b", text: "#f2efe6", textMuted: "#c2bcac",
    textFaint: "#8c8576", primary: "#5fa73a", primaryText: "#0d1a07", secondary: "#4aa3d8", accent: "#f2c94c", success: "#5fa73a", warning: "#e0a030",
    danger: "#d9483b", sidebarBg: "#24221e", sidebarText: "#e6e1d3", titlebarBg: "#171613", cardBg: "#2c2a25", inputBg: "#1f1d1a",
    playFrom: "#5fa73a", playTo: "#3f8a27", radius: 0, buttonRadius: 0, fontFamily: "jetbrains", shadow: "strong", blur: 0, animationSpeed: 0.5,
    gradient: { enabled: false, from: "#000000", to: "#000000", angle: 180 },
  }, none, "voxel"),
  theme("classic-launcher", "Classic", "Compact and fast: dense lists, small type and no animation.", "dark", {
    bg: "#1e1f22", bgElevated: "#232428", surface: "#2b2d31", surfaceHover: "#35373c", border: "rgba(255,255,255,0.07)", cardBg: "#2b2d31",
    sidebarBg: "#232428", titlebarBg: "#1e1f22", inputBg: "#1e1f22", primary: "#5b8def", secondary: "#5b8def", accent: "#e6b450",
    playFrom: "#3ba55d", playTo: "#2d8049", radius: 4, buttonRadius: 4, fontSize: 13, density: "compact", shadow: "none",
    animationSpeed: 0, blur: 0, gradient: { enabled: false, from: "#000000", to: "#000000", angle: 180 },
  }, none, "classic"),
];

export const BUILTIN_THEMES: Theme[] = [
  theme("midnight", "Midnight", "Premium dark with a violet glow.", "dark", {}),
  theme("obsidian", "Obsidian", "Almost pure black, high contrast, no distractions.", "dark", {
    bg: "#000000", bgElevated: "#07070a", surface: "#0c0c10", surfaceHover: "#15151b", border: "rgba(255,255,255,0.07)",
    sidebarBg: "#030304", titlebarBg: "#000000", cardBg: "#09090c", inputBg: "#050507", primary: "#e8e8f0", primaryText: "#000000",
    secondary: "#8a8aa0", playFrom: "#f1f1f6", playTo: "#b9b9c9", gradient: { enabled: false, from: "#000000", to: "#000000", angle: 180 }, shadow: "none",
  }),
  theme("aurora", "Aurora", "Purple and blue northern lights.", "dark", {
    bg: "#0b0b1d", bgElevated: "#11112a", surface: "#16163a", surfaceHover: "#1f1f4b", sidebarBg: "rgba(14,14,38,1)", cardBg: "#14143a", inputBg: "#0e0e28",
    primary: "#8b5cf6", secondary: "#22d3ee", accent: "#a5f3fc", playFrom: "#8b5cf6", playTo: "#22d3ee", transparency: 0.25,
    gradient: { enabled: true, from: "rgba(139,92,246,0.28)", to: "rgba(34,211,238,0.10)", angle: 135 },
  }, { type: "aurora", value: "", dim: 0.2, blur: 0 }),
  theme("cyberpunk", "Cyberpunk", "Neon magenta and electric yellow on deep night.", "dark", {
    bg: "#0a0612", bgElevated: "#120a20", surface: "#1a0f2e", surfaceHover: "#25143f", border: "rgba(255,0,170,0.22)",
    text: "#fbe9ff", textMuted: "#c79ad8", primary: "#ff2bd6", primaryText: "#0a0612", secondary: "#00f0ff", accent: "#fcee0a",
    sidebarBg: "#0d0717", cardBg: "#160c27", inputBg: "#0e0719", playFrom: "#ff2bd6", playTo: "#fcee0a", radius: 4, buttonRadius: 2,
    fontFamily: "jetbrains", gradient: { enabled: true, from: "rgba(255,43,214,0.18)", to: "rgba(0,240,255,0.06)", angle: 120 }, iconStyle: "bold",
  }),
  theme("ocean", "Ocean", "Deep blue calm.", "dark", {
    bg: "#06121f", bgElevated: "#0a1a2c", surface: "#0f2338", surfaceHover: "#153049", text: "#e3f1ff", textMuted: "#8fb3d1",
    primary: "#2f9bff", secondary: "#14c9b6", accent: "#7fe0ff", sidebarBg: "#071624", cardBg: "#0c1f33", inputBg: "#081726", playFrom: "#1e7bff", playTo: "#14c9b6",
    gradient: { enabled: true, from: "rgba(47,155,255,0.16)", to: "rgba(20,201,182,0.04)", angle: 180 },
  }),
  theme("sakura", "Sakura", "Soft pink and elegant.", "light", {
    bg: "#fff6f8", bgElevated: "#ffffff", surface: "#ffffff", surfaceHover: "#ffeef3", border: "rgba(160,60,100,0.14)",
    text: "#3a1e2b", textMuted: "#8a5a6e", textFaint: "#b98ea0", primary: "#e84f8a", primaryText: "#ffffff", secondary: "#b06ad8", accent: "#ffb3c8",
    sidebarBg: "#ffe9f0", sidebarText: "#5b2f43", titlebarBg: "#fff6f8", cardBg: "#ffffff", inputBg: "#fff9fb", playFrom: "#f06292", playTo: "#ba68c8",
    shadow: "soft", radius: 18, buttonRadius: 14, fontFamily: "rounded",
    gradient: { enabled: true, from: "rgba(232,79,138,0.10)", to: "rgba(176,106,216,0.02)", angle: 160 },
  }),
  theme("forest", "Forest", "Moss, pine and daylight through leaves.", "dark", {
    bg: "#0b130e", bgElevated: "#0f1a13", surface: "#14231a", surfaceHover: "#1a2e22", text: "#e6f2e8", textMuted: "#9cb8a3",
    primary: "#4caf6e", secondary: "#a3c95b", accent: "#e8d67a", sidebarBg: "#0c1610", cardBg: "#122017", inputBg: "#0d1711", playFrom: "#3e9e5e", playTo: "#a3c95b",
    gradient: { enabled: true, from: "rgba(76,175,110,0.14)", to: "rgba(0,0,0,0)", angle: 170 },
  }),
  theme("arctic", "Arctic", "Bright, clean and crisp.", "light", {
    bg: "#f4f7fb", bgElevated: "#ffffff", surface: "#ffffff", surfaceHover: "#eef3f9", border: "rgba(20,40,80,0.10)",
    text: "#14213a", textMuted: "#5a6a86", textFaint: "#93a0b8", primary: "#2563eb", primaryText: "#ffffff", secondary: "#0ea5e9", accent: "#38bdf8",
    sidebarBg: "#eaf0f8", sidebarText: "#22324f", titlebarBg: "#f4f7fb", cardBg: "#ffffff", inputBg: "#f8fafd", playFrom: "#2563eb", playTo: "#0ea5e9", shadow: "soft",
    gradient: { enabled: false, from: "#ffffff", to: "#ffffff", angle: 180 },
  }),
  theme("sunset", "Sunset", "Warm orange melting into purple.", "dark", {
    bg: "#140b12", bgElevated: "#1c0f18", surface: "#241420", surfaceHover: "#2f1a29", text: "#fdece4", textMuted: "#d2a99a",
    primary: "#ff7a45", secondary: "#c04bd6", accent: "#ffc16b", sidebarBg: "#170c15", cardBg: "#20121c", inputBg: "#180d16", playFrom: "#ff7a45", playTo: "#c04bd6",
    gradient: { enabled: true, from: "rgba(255,122,69,0.20)", to: "rgba(192,75,214,0.08)", angle: 145 },
  }),
  theme("classic", "Minecraft Classic", "Stone, dirt and grass — the authentic blocky look.", "dark", {
    bg: "#1d1d1d", bgElevated: "#262626", surface: "#313131", surfaceHover: "#3c3c3c", border: "rgba(0,0,0,0.55)",
    text: "#ffffff", textMuted: "#c6c6c6", textFaint: "#8b8b8b", primary: "#5b8c32", primaryText: "#ffffff", secondary: "#8b6b45", accent: "#ffff55",
    sidebarBg: "#2a2a2a", sidebarText: "#e0e0e0", titlebarBg: "#1d1d1d", cardBg: "#2b2b2b", inputBg: "#000000", playFrom: "#3c8527", playTo: "#5fa83a",
    radius: 2, buttonRadius: 2, shadow: "strong", iconStyle: "bold", gradient: { enabled: false, from: "#000000", to: "#000000", angle: 180 },
  }),
  theme("redstone", "Redstone", "Technical red circuitry.", "dark", {
    bg: "#100808", bgElevated: "#170b0b", surface: "#1f0f0f", surfaceHover: "#2b1414", border: "rgba(255,60,60,0.14)",
    text: "#f6e7e7", textMuted: "#c79a9a", primary: "#e5281e", secondary: "#ff7b54", accent: "#ff4d3d", sidebarBg: "#130909", cardBg: "#1b0d0d", inputBg: "#140a0a",
    playFrom: "#b3150e", playTo: "#ff4d3d", radius: 8, buttonRadius: 6, fontFamily: "jetbrains",
    gradient: { enabled: true, from: "rgba(229,40,30,0.14)", to: "rgba(0,0,0,0)", angle: 200 },
  }),
  theme("nether", "Nether", "Crimson forests and molten basalt.", "dark", {
    bg: "#14070a", bgElevated: "#1d0a0e", surface: "#270e14", surfaceHover: "#33131b", text: "#ffe9e4", textMuted: "#d6a39a",
    primary: "#c62f3a", secondary: "#ff8a1f", accent: "#4fd1c5", sidebarBg: "#18080c", cardBg: "#220c11", inputBg: "#19080c", playFrom: "#8e1f2c", playTo: "#ff8a1f",
    gradient: { enabled: true, from: "rgba(198,47,58,0.22)", to: "rgba(255,138,31,0.06)", angle: 160 },
  }),
  ...EXPERIENCE_THEMES,
];

export const DEFAULT_THEME_ID = "midnight";
