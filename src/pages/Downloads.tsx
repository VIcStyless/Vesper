import { useMemo, useState } from "react";
import { Download, X, RotateCcw, Trash2, CheckCircle2, AlertCircle, Ban, Loader2, ChevronDown, ChevronRight } from "lucide-react";
import { useApp } from "../store/app";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Job } from "../lib/types";
import { bytes, speed, duration, relativeTime } from "../lib/format";
import { Button, Card, Empty, IconButton, PageHeader, Progress, Segmented, Badge } from "../components/ui";

export default function Downloads({ filter: initialFilter }: { filter?: string }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const jobsMap = useApp((s) => s.jobs);
  const [filter, setFilter] = useState<string>(initialFilter ?? "all");
  const jobs = useMemo(() => Object.values(jobsMap).sort((a, b) => b.startedAt - a.startedAt), [jobsMap]);
  const shown = jobs.filter((j) => filter === "all" || j.state === filter || (filter === "active" && (j.state === "running" || j.state === "queued")));
  const active = jobs.filter((j) => j.state === "running");
  const totalSpeed = active.reduce((a, j) => a + j.speedBps, 0);
  const counts = { active: active.length, completed: jobs.filter((j) => j.state === "completed").length, failed: jobs.filter((j) => j.state === "failed").length };
  return (
    <div className="page">
      <PageHeader title={t("nav.downloads")} subtitle={active.length ? t("downloads.activeSummary", { count: active.length, speed: speed(totalSpeed) }) : t("downloads.idle")}
        actions={<Button icon={<Trash2 size={15} />} onClick={async () => { await api.downloadsClear(); useApp.setState({ jobs: Object.fromEntries(Object.entries(useApp.getState().jobs).filter(([, j]) => j.state === "running")) }); }}>{t("downloads.clearFinished")}</Button>} />
      <div className="grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", marginBottom: 16 }}>
        <Card><div className="stat"><span className="value">{speed(totalSpeed)}</span><span className="label">{t("downloads.currentSpeed")}</span></div></Card>
        <Card><div className="stat"><span className="value">{counts.completed}</span><span className="label">{t("downloads.completedJobs")}</span></div></Card>
        <Card><div className="stat"><span className="value" style={{ color: counts.failed ? "var(--danger)" : undefined }}>{counts.failed}</span><span className="label">{t("downloads.failedJobs")}</span></div></Card>
      </div>
      <Segmented label={t("downloads.filter")} value={filter} onChange={setFilter} options={["all", "active", "completed", "failed", "cancelled"].map((f) => ({ id: f, label: t(`downloads.filter.${f}`) }))} />
      <div className="col" style={{ marginTop: 14 }}>
        {shown.length === 0 ? <Empty icon={<Download size={26} />} title={t("downloads.empty")} /> : shown.map((j) => <JobCard key={j.id} job={j} onError={(e) => toast({ level: "error", title: t("common.failed"), body: errorMessage(e) })} />)}
      </div>
    </div>
  );
}

function JobCard({ job: j, onError }: { job: Job; onError: (e: unknown) => void }) {
  const t = useT();
  const [open, setOpen] = useState(j.state === "failed");
  const Icon = { running: Loader2, queued: Loader2, completed: CheckCircle2, failed: AlertCircle, cancelled: Ban }[j.state];
  const color = { running: "var(--primary)", queued: "var(--text-muted)", completed: "var(--success)", failed: "var(--danger)", cancelled: "var(--text-faint)" }[j.state];
  const pct = j.bytesTotal ? j.bytesDone / j.bytesTotal : j.filesTotal ? j.filesDone / j.filesTotal : 0;
  return (
    <Card>
      <div className="row">
        <Icon size={20} color={color} className={j.state === "running" ? "spin" : undefined} style={j.state === "running" ? { animation: "spin 1s linear infinite" } : undefined} />
        <div className="grow">
          <div className="row"><strong className="ellipsis">{j.title}</strong><Badge>{j.source}</Badge><Badge tone={j.state === "failed" ? "danger" : j.state === "completed" ? "success" : "primary"}>{t(`downloads.state.${j.state}`)}</Badge></div>
          <div className="tiny faint">
            {t("downloads.files", { done: j.filesDone, total: j.filesTotal })}{j.filesSkipped ? ` (${t("downloads.cached", { count: j.filesSkipped })})` : ""} · {bytes(j.bytesDone)} / {bytes(j.bytesTotal)}
            {j.state === "running" && ` · ${speed(j.speedBps)}${j.etaSecs !== null ? ` · ${t("downloads.eta", { time: duration(j.etaSecs) })}` : ""}`}
            {j.finishedAt && ` · ${relativeTime(j.finishedAt)}`}
          </div>
        </div>
        {j.state === "running" && <IconButton label={t("common.cancel")} icon={<X size={16} />} onClick={() => void api.downloadCancel(j.id)} />}
        {j.retryable && <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => api.downloadRetry(j.id).catch(onError)}>{t("downloads.retry")}</Button>}
        {j.failures.length > 0 && <IconButton label={t("downloads.details")} icon={open ? <ChevronDown size={16} /> : <ChevronRight size={16} />} onClick={() => setOpen(!open)} />}
      </div>
      {j.state === "running" && <div style={{ marginTop: 10 }}><Progress value={pct} indeterminate={!j.bytesTotal && !j.filesTotal} />{j.current && <div className="tiny faint ellipsis" style={{ marginTop: 4 }}>{j.current}</div>}</div>}
      {j.error && <div className="small selectable" style={{ color: "var(--danger)", marginTop: 8 }}>{j.error}</div>}
      {open && j.failures.length > 0 && (
        <table className="table small" style={{ marginTop: 8 }}><thead><tr><th>{t("downloads.file")}</th><th>{t("downloads.error")}</th></tr></thead>
          <tbody>{j.failures.map((f, i) => <tr key={i}><td className="mono">{f.file}</td><td className="selectable">{f.error}</td></tr>)}</tbody></table>
      )}
    </Card>
  );
}
