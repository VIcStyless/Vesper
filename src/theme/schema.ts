import { z } from "zod";

// Only plain color literals are accepted: no url(), var(), expressions or anything executable.
const colorRe = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)|hsla?\(\s*\d{1,3}(deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
export const color = z.string().max(64).regex(colorRe, "invalid color");

export const FONT_FAMILIES = ["system", "inter", "roboto", "noto", "ubuntu", "fira", "jetbrains", "serif", "rounded"] as const;
export const fontStacks: Record<(typeof FONT_FAMILIES)[number], string> = {
  system: `-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "Inter", "Cantarell", "Noto Sans", Ubuntu, Roboto, sans-serif`,
  inter: `"Inter", "Inter Variable", -apple-system, "Segoe UI", sans-serif`,
  roboto: `Roboto, "Noto Sans", "Segoe UI", sans-serif`,
  noto: `"Noto Sans", "Segoe UI", sans-serif`,
  ubuntu: `Ubuntu, "Noto Sans", sans-serif`,
  fira: `"Fira Sans", "Noto Sans", sans-serif`,
  jetbrains: `"JetBrains Mono", "Fira Code", "Cascadia Code", ui-monospace, monospace`,
  serif: `"Iowan Old Style", "Georgia", "Noto Serif", serif`,
  rounded: `"SF Pro Rounded", "Nunito", "Varela Round", "Quicksand", -apple-system, sans-serif`,
};

export const tokensSchema = z.object({
  bg: color,
  bgElevated: color,
  surface: color,
  surfaceHover: color,
  border: color,
  text: color,
  textMuted: color,
  textFaint: color,
  primary: color,
  primaryText: color,
  secondary: color,
  accent: color,
  success: color,
  warning: color,
  danger: color,
  sidebarBg: color,
  sidebarText: color,
  titlebarBg: color,
  cardBg: color,
  inputBg: color,
  playFrom: color,
  playTo: color,
  shadow: z.enum(["none", "soft", "medium", "strong"]),
  radius: z.number().min(0).max(28),
  buttonRadius: z.number().min(0).max(28),
  fontFamily: z.enum(FONT_FAMILIES),
  fontSize: z.number().min(12).max(18),
  density: z.enum(["compact", "comfortable", "spacious"]),
  animationSpeed: z.number().min(0).max(2),
  transparency: z.number().min(0).max(0.9),
  blur: z.number().min(0).max(40),
  gradient: z.object({ enabled: z.boolean(), from: color, to: color, angle: z.number().min(0).max(360) }),
  iconStyle: z.enum(["outline", "bold"]),
});

export const backgroundSchema = z.object({
  type: z.enum(["none", "gradient", "image", "video", "aurora"]),
  // A local file imported into the launcher's theme folder (never a remote URL).
  value: z.string().max(1024).default(""),
  dim: z.number().min(0).max(1).default(0.5),
  blur: z.number().min(0).max(40).default(0),
});

export const themeSchema = z.object({
  schema: z.literal("vesper-theme/1"),
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/),
  name: z.string().min(1).max(48),
  author: z.string().max(64).default(""),
  version: z.string().max(16).default("1.0.0"),
  description: z.string().max(280).default(""),
  mode: z.enum(["dark", "light"]),
  tokens: tokensSchema,
  background: backgroundSchema.default({ type: "none", value: "", dim: 0.5, blur: 0 }),
  /** Optional: the experience (shell, navigation, page layouts) this theme was designed for. */
  experience: z.enum(["studio", "nexus", "command", "atelier", "voxel", "classic"]).optional(),
});

export type Theme = z.infer<typeof themeSchema>;
export type ThemeTokens = z.infer<typeof tokensSchema>;

export function parseTheme(input: unknown): { ok: true; theme: Theme } | { ok: false; error: string } {
  const r = themeSchema.safeParse(input);
  if (r.success) return { ok: true, theme: r.data };
  const first = r.error.issues[0];
  return { ok: false, error: `${first.path.join(".") || "theme"}: ${first.message}` };
}
