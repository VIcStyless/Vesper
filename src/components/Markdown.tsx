import { marked } from "marked";
import DOMPurify from "dompurify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useMemo } from "react";

// Sanitized rendering of third-party descriptions (Modrinth markdown / CurseForge HTML / patch notes).
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    const href = node.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) node.removeAttribute("href");
    node.setAttribute("rel", "noopener noreferrer");
  }
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") ?? "";
    if (!/^https:\/\//i.test(src)) node.removeAttribute("src");
    node.setAttribute("loading", "lazy");
    node.setAttribute("referrerpolicy", "no-referrer");
  }
});

export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "iframe", "form", "input", "script", "object", "embed"], FORBID_ATTR: ["style", "onerror", "onload"] });
}

export function Markdown({ source, html }: { source?: string; html?: string }) {
  const out = useMemo(() => sanitize(html ?? (marked.parse(source ?? "", { async: false }) as string)), [source, html]);
  return (
    <div
      className="markdown"
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (a?.href) {
          e.preventDefault();
          void openUrl(a.href);
        }
      }}
      dangerouslySetInnerHTML={{ __html: out }}
    />
  );
}
