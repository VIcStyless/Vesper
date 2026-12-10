import { useEffect } from "react";

export const isMac = () => navigator.platform.toLowerCase().includes("mac");

export function comboFromEvent(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const parts: string[] = [];
  if (isMac() ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (key === " ") key = "Space";
  parts.push(key);
  return parts.join("+");
}

export function displayCombo(combo: string): string {
  return combo.replace("Mod", isMac() ? "⌘" : "Ctrl").replace("ArrowLeft", "←").replace("ArrowRight", "→").split("+").join(" + ");
}

/** Global shortcut dispatcher; ignores keystrokes typed into fields unless they use a modifier. */
export function useShortcuts(map: Record<string, string>, handlers: Record<string, () => void>, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const combo = comboFromEvent(e);
      if (!combo) return;
      const target = e.target as HTMLElement;
      const typing = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
      if (typing && !combo.includes("Mod")) return;
      const action = Object.entries(map).find(([, c]) => c === combo)?.[0];
      if (action && handlers[action]) {
        e.preventDefault();
        handlers[action]();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [map, handlers, enabled]);
}
