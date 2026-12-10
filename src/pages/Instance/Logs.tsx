import { useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Copy, Download, ArrowDownToLine, FileText, Trash2, Stethoscope } from "lucide-react";
import { useApp } from "../../store/app";
import { go } from "../../store/nav";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, FileEntry } from "../../lib/types";
import { writeText } from "../../lib/clipboard";
import { Button, IconButton, SearchInput, Segmented, Empty, Badge } from "../../components/ui";

export function levelOf(line: string): "error" | "warn" | "debug" | "info" {
  if (/\/(ERROR|FATAL)\]|\[(ERROR|FATAL)\]|Exception|^\s+at |Caused by:/.test(line)) return "error";
  if (/\/WARN\]|\[WARN\]|WARNING/.test(line)) return "warn";
  if (/\/(DEBUG|TRACE)\]/.test(line)) return "debug";
  return "info";
}

export function LogViewer({ lines, height = "calc(100vh - 380px)", follow = true }: { lines: string[]; height?: string; follow?: boolean }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [level, setLevel] = useState<"all" | "warn" | "error">("all");
  const [autoscroll, setAutoscroll] = useState(follow);
  const parent = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const ql = q.toLowerCase();
    return lines.filter((l) => {
      const lv = levelOf(l);
      if (level === "error" && lv !== "error") return false;
      if (level === "warn" && lv !== "error" && lv !== "warn") return false;
      return !ql || l.toLowerCase().includes(ql);
    });
  }, [lines, q, level]);
  const v = useVirtualizer({ count: filtered.length, getScrollElement: () => parent.current, estimateSize: () => 19, overscan: 30 });
  useEffect(() => {
    if (autoscroll && filtered.length) v.scrollToIndex(filtered.length - 1, { align: "end" });
  }, [filtered.length, autoscroll, v]);
  const highlight = (l: string) => {
    if (!q) return l;
    const i = l.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return l;
    return <>{l.slice(0, i)}<mark>{l.slice(i, i + q.length)}</mark>{l.slice(i + q.length)}</>;
  };
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row wrap">
        <SearchInput value={q} onChange={setQ} placeholder={t("logs.search")} />
        <Segmented label={t("logs.level")} value={level} onChange={setLevel} options={[{ id: "all", label: t("logs.all") }, { id: "warn", label: t("logs.warnings") }, { id: "error", label: t("logs.errors") }]} />
        <Badge>{t("logs.lines", { count: filtered.length })}</Badge>
        <IconButton label={t("logs.follow")} icon={<ArrowDownToLine size={16} />} variant={autoscroll ? "primary" : "ghost"} onClick={() => setAutoscroll(!autoscroll)} />
        <IconButton label={t("common.copy")} icon={<Copy size={16} />} onClick={() => void writeText(filtered.join("\n"))} />
        <IconButton label={t("logs.export")} icon={<Download size={16} />} onClick={async () => {
          const dest = await save({ defaultPath: "minecraft.log", filters: [{ name: "Log", extensions: ["log", "txt"] }] });
          if (dest) await api.writeTextExport(dest, lines.join("\n"));
        }} />
      </div>
      <div className="log-view" ref={parent} style={{ height }} onWheel={() => autoscroll && setAutoscroll(false)}>
        <div style={{ height: v.getTotalSize(), position: "relative" }}>
          {v.getVirtualItems().map((row) => {
            const l = filtered[row.index];
            return <div key={row.index} className={`log-line ${levelOf(l)}`} style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${row.start}px)` }}>{highlight(l)}</div>;
          })}
        </div>
      </div>
    </div>
  );
}

export default function Logs({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const live = useApp((s) => s.logs[inst.id]);
  const running = useApp((s) => !!s.running[inst.id]);
  const [source, setSource] = useState<"session" | "file">("session");
  const [initial, setInitial] = useState<string[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [file, setFile] = useState<string>("");
  const [fileLines, setFileLines] = useState<string[]>([]);
  useEffect(() => { if (!live) void api.gameLogs(inst.id).then(setInitial); }, [inst.id, live]);
  useEffect(() => {
    if (source !== "file") return;
    Promise.all([api.filesList(inst.id, "logs").catch(() => []), api.filesList(inst.id, "crash-reports").catch(() => [])]).then(([a, b]) => {
      const all = [...a, ...b].filter((f) => !f.isDir && /\.(log|txt)$/.test(f.name)).sort((x, y) => y.modified - x.modified);
      setFiles(all);
      if (!file && all[0]) setFile(all[0].rel);
    });
  }, [source, inst.id, file]);
  useEffect(() => {
    if (source === "file" && file) api.fileRead(inst.id, file).then((s) => setFileLines(s.split(/\r?\n/))).catch((e) => toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }));
  }, [source, file, inst.id, toast, t]);
  const lines = live ?? initial;
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row">
        <Segmented label={t("logs.source")} value={source} onChange={setSource} options={[{ id: "session", label: running ? t("logs.live") : t("logs.lastSession") }, { id: "file", label: t("logs.files") }]} />
        {source === "file" && (
          <select className="select" style={{ width: 320 }} value={file} onChange={(e) => setFile(e.target.value)} aria-label={t("logs.files")}>
            {files.map((f) => <option key={f.rel} value={f.rel}>{f.rel}</option>)}
          </select>
        )}
        <span className="grow" />
        {source === "session" && live && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => useApp.setState({ logs: { ...useApp.getState().logs, [inst.id]: [] } })}>{t("common.clear")}</Button>}
        <Button size="sm" icon={<Stethoscope size={14} />} onClick={() => go({ name: "diagnostics", instance: inst.id })}>{t("nav.diagnostics")}</Button>
      </div>
      {source === "session" && lines.length === 0 ? (
        <Empty icon={<FileText size={26} />} title={t("logs.empty")} body={t("logs.emptyBody")} />
      ) : (
        <LogViewer lines={source === "session" ? lines : fileLines} follow={source === "session"} />
      )}
    </div>
  );
}
