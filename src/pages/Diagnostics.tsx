import { useEffect, useState } from "react";
import { open as openDialog, save } from "@tauri-apps/plugin-dialog";
import { Stethoscope, Copy, FileArchive, Trash2, GitCompare, FileSearch, ShieldAlert, Lightbulb, Search, FolderOpen } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { CrashSummary, CrashReport, Finding, CrashComparison } from "../lib/types";
import { dateTime, relativeTime } from "../lib/format";
import { writeText } from "../lib/clipboard";
import { Button, Card, Empty, IconButton, PageHeader, Spinner, Badge, Modal, SearchInput, Callout } from "../components/ui";

export function ConfidenceBadge({ c }: { c: string }) {
  const t = useT();
  return <Badge tone={c === "high" ? "success" : c === "medium" ? "warning" : undefined}>{t(`diagnostics.confidence.${c}`)}</Badge>;
}

export function FindingCard({ f }: { f: Finding }) {
  const t = useT();
  return (
    <Card>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <ShieldAlert size={20} color="var(--warning)" />
        <div className="grow col" style={{ gap: 8 }}>
          <div className="row"><strong>{f.title}</strong><ConfidenceBadge c={f.confidence} /></div>
          <div className="kv small"><span>{t("diagnostics.whatHappened")}</span><span>{f.whatHappened}</span><span>{t("diagnostics.cause")}</span><span>{f.cause}</span>
            {f.suspects.length > 0 && <><span>{t("diagnostics.suspects")}</span><span className="row wrap" style={{ gap: 4 }}>{f.suspects.map((s) => <Badge key={s} tone="danger">{s}</Badge>)}</span></>}</div>
          {f.fixes.length > 0 && <div><div className="row small" style={{ fontWeight: 600 }}><Lightbulb size={14} /> {t("diagnostics.howToFix")}</div><ul className="small muted" style={{ margin: "4px 0 0", paddingLeft: 20 }}>{f.fixes.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {f.evidence.length > 0 && <pre className="log-view small" style={{ padding: 10, maxHeight: 160, margin: 0, whiteSpace: "pre-wrap" }}>{f.evidence.join("\n")}</pre>}
        </div>
      </div>
    </Card>
  );
}

export default function Diagnostics({ crash, instance }: { crash?: string; instance?: string }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const [filterInst, setFilterInst] = useState(instance ?? "");
  const [list, setList] = useState<CrashSummary[] | null>(null);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(crash ?? null);
  const [report, setReport] = useState<CrashReport | null>(null);
  const [compareSel, setCompareSel] = useState<string[]>([]);
  const [comparison, setComparison] = useState<CrashComparison | null>(null);
  const [manual, setManual] = useState<{ name: string; findings: Finding[] } | null>(null);
  const load = () => api.crashes(filterInst || undefined).then((l) => { setList(l); if (!selected && l[0]) setSelected(l[0].id); }).catch(() => setList([]));
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [filterInst]);
  useEffect(() => { setReport(null); if (selected) api.crash(selected).then(setReport).catch(() => setReport(null)); }, [selected]);
  const name = (id: string) => instances.find((i) => i.id === id)?.name ?? id;
  const shown = (list ?? []).filter((c) => !q || `${c.summary} ${name(c.instanceId)}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <PageHeader title={t("nav.diagnostics")} subtitle={t("diagnostics.subtitle")} actions={<>
        <Button icon={<FileSearch size={15} />} onClick={async () => {
          const f = await openDialog({ filters: [{ name: "Log", extensions: ["log", "txt"] }] });
          if (typeof f !== "string") return;
          try { const text = await api.readJsonFile(f); setManual({ name: f.split(/[\\/]/).pop() ?? f, findings: await api.crashAnalyzeText(text) }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
        }}>{t("diagnostics.analyzeFile")}</Button>
        <Button icon={<GitCompare size={15} />} disabled={compareSel.length !== 2} onClick={async () => setComparison(await api.crashCompare(compareSel[0], compareSel[1]))}>{t("diagnostics.compare")}</Button>
      </>} />
      <div className="split" style={{ gridTemplateColumns: "340px 1fr" }}>
        <div className="col">
          <div className="row"><SearchInput value={q} onChange={setQ} placeholder={t("diagnostics.search")} /></div>
          <select className="select" value={filterInst} onChange={(e) => setFilterInst(e.target.value)} aria-label={t("diagnostics.instance")}>
            <option value="">{t("diagnostics.allInstances")}</option>
            {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <Card pad={false} style={{ maxHeight: "calc(100vh - 290px)", overflow: "auto" }}>
            {list === null ? <div style={{ padding: 16 }}><Spinner /></div> : shown.length === 0 ? <Empty icon={<Stethoscope size={24} />} title={t("diagnostics.noCrashes")} body={t("diagnostics.noCrashesBody")} /> : shown.map((c) => (
              <div key={c.id} className="list-row clickable" style={{ background: selected === c.id ? "color-mix(in srgb, var(--primary) 12%, transparent)" : undefined }} onClick={() => setSelected(c.id)}>
                <input type="checkbox" aria-label={t("diagnostics.compare")} checked={compareSel.includes(c.id)} onClick={(e) => e.stopPropagation()} onChange={() => setCompareSel(compareSel.includes(c.id) ? compareSel.filter((x) => x !== c.id) : [...compareSel, c.id].slice(-2))} />
                <div className="grow">
                  <div className="small ellipsis" style={{ fontWeight: 600 }}>{c.summary}</div>
                  <div className="tiny faint">{name(c.instanceId)} · {relativeTime(c.createdAt)}</div>
                </div>
                <ConfidenceBadge c={c.confidence} />
              </div>
            ))}
          </Card>
        </div>
        <div className="col" style={{ gap: 12 }}>
          {!selected ? <Empty icon={<Stethoscope size={26} />} title={t("diagnostics.selectCrash")} /> : !report ? <Spinner /> : (
            <>
              <Card>
                <div className="row" style={{ alignItems: "flex-start" }}>
                  <div className="grow">
                    <div className="row"><h2>{report.summary}</h2><ConfidenceBadge c={report.confidence} /></div>
                    <div className="small faint">{name(report.instanceId)} · {dateTime(report.createdAt)}{report.exitCode !== null ? ` · ${t("diagnostics.exitCode", { code: report.exitCode })}` : ""}</div>
                    {report.description && <div className="small muted" style={{ marginTop: 4 }}>{t("diagnostics.gameDescription")}: {report.description}</div>}
                  </div>
                  <IconButton label={t("diagnostics.copyReport")} icon={<Copy size={16} />} onClick={async () => { await writeText(await api.crashMarkdown(report.id)); toast({ level: "success", title: t("diagnostics.copied") }); }} />
                  <IconButton label={t("diagnostics.export")} icon={<FileArchive size={16} />} onClick={async () => {
                    const dest = await save({ defaultPath: `crash-${report.id.slice(0, 8)}.zip`, filters: [{ name: "Zip", extensions: ["zip"] }] });
                    if (dest) await api.crashExport(report.id, dest).then(() => toast({ level: "success", title: t("diagnostics.exported") })).catch((e) => toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }));
                  }} />
                  <IconButton label={t("instance.openFolder")} icon={<FolderOpen size={16} />} onClick={() => void api.openFolder("instance", report.instanceId)} />
                  <IconButton label={t("common.delete")} icon={<Trash2 size={16} />} onClick={async () => { await api.crashDelete(report.id); setSelected(null); await load(); }} />
                </div>
                <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>{report.environment.map(([k, v]) => <Badge key={k}>{k}: {v}</Badge>)}</div>
                {report.confidence === "low" && <div style={{ marginTop: 10 }}><Callout tone="info">{t("diagnostics.lowConfidence")}</Callout></div>}
              </Card>
              {report.findings.length === 0 ? <Callout tone="info" title={t("diagnostics.noFindings")}>{t("diagnostics.noFindingsBody")}</Callout> : report.findings.map((f, i) => <FindingCard key={i} f={f} />)}
              {report.files.length > 0 && (
                <Card><div className="card-title"><h3>{t("diagnostics.relevantFiles")}</h3></div>
                  {report.files.map((f) => <div key={f.path} className="row small"><span className="mono grow">{f.path}</span><Badge>{f.kind}</Badge><Button size="sm" variant="ghost" onClick={() => go({ name: "instance", id: report.instanceId, tab: "logs" })}>{t("common.open")}</Button></div>)}
                </Card>
              )}
              {report.logExcerpt.length > 0 && (
                <Card><div className="card-title"><Search size={16} /><h3>{t("diagnostics.excerpt")}</h3></div>
                  <pre className="log-view" style={{ padding: 10, maxHeight: 300, margin: 0 }}>{report.logExcerpt.join("\n")}</pre>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
      {comparison && (
        <Modal title={t("diagnostics.comparison")} onClose={() => setComparison(null)} size="wide">
          <Callout tone={comparison.sameCause ? "warning" : "info"}>{comparison.sameCause ? t("diagnostics.sameCause") : t("diagnostics.differentCause")}</Callout>
          <div className="kv small">
            <span>{t("diagnostics.common")}</span><span>{comparison.commonFindings.join(", ") || "—"}</span>
            <span>{t("diagnostics.onlyFirst")}</span><span>{comparison.onlyA.join(", ") || "—"}</span>
            <span>{t("diagnostics.onlySecond")}</span><span>{comparison.onlyB.join(", ") || "—"}</span>
            <span>{t("diagnostics.commonSuspects")}</span><span>{comparison.commonSuspects.join(", ") || "—"}</span>
            <span>{t("diagnostics.sameException")}</span><span>{comparison.sameException ? t("common.yes") : t("common.no")}</span>
          </div>
        </Modal>
      )}
      {manual && (
        <Modal title={t("diagnostics.fileAnalysis", { name: manual.name })} onClose={() => setManual(null)} size="wide">
          {manual.findings.length === 0 ? <Callout tone="info">{t("diagnostics.noFindingsBody")}</Callout> : manual.findings.map((f, i) => <FindingCard key={i} f={f} />)}
        </Modal>
      )}
    </div>
  );
}
