import { useEffect, useState } from "react";
import { Stethoscope, RefreshCcw, AlertOctagon, AlertTriangle, Info, CheckCircle2 } from "lucide-react";
import { useApp } from "../../store/app";
import { go } from "../../store/nav";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, AnalyzerReport, Fix } from "../../lib/types";
import { relativeTime } from "../../lib/format";
import { Button, Card, Empty, Spinner, Confirm, Badge } from "../../components/ui";

export default function Analyzer({ inst, onTab }: { inst: Instance; onTab: (t: string) => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [report, setReport] = useState<AnalyzerReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Fix | null>(null);
  const run = async () => {
    setBusy(true);
    try { setReport(await api.analyze(inst.id)); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
    setBusy(false);
  };
  useEffect(() => { void run(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inst.id]);
  const applyFix = async (f: Fix) => {
    switch (f.action) {
      case "disable": return setConfirm(f);
      case "install": return go({ name: "discover", kind: "mod", query: f.target, instance: inst.id, loader: inst.loader });
      case "open": return void api.openFolder("instance", inst.id, f.target);
      case "settings":
        if (f.target.startsWith("memory:")) {
          const mb = Number(f.target.slice(7));
          return setConfirm({ ...f, label: t("analyzer.setMemory", { mb }) });
        }
        return onTab("settings");
      default: return undefined;
    }
  };
  const Icon = { error: AlertOctagon, warning: AlertTriangle, info: Info };
  const color = { error: "var(--danger)", warning: "var(--warning)", info: "var(--secondary)" };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <Button icon={<RefreshCcw size={15} />} loading={busy} onClick={run}>{t("analyzer.run")}</Button>
        {report && <span className="small faint">{t("analyzer.summary", { mods: report.modCount, enabled: report.enabledCount })} · {relativeTime(report.generatedAt)}</span>}
      </div>
      {!report ? <Spinner /> : report.issues.length === 0 ? (
        <Empty icon={<CheckCircle2 size={26} />} title={t("analyzer.clean")} body={t("analyzer.cleanBody")} />
      ) : report.issues.map((issue, i) => {
        const I = Icon[issue.severity];
        return (
          <Card key={i}>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <I size={20} color={color[issue.severity]} />
              <div className="grow col" style={{ gap: 6 }}>
                <div className="row"><strong>{issue.title}</strong><Badge tone={issue.severity === "error" ? "danger" : issue.severity === "warning" ? "warning" : undefined}>{t(`analyzer.category.${issue.category}`)}</Badge></div>
                <div className="small muted">{issue.explanation}</div>
                {issue.files.length > 0 && <div className="tiny faint mono">{issue.files.slice(0, 8).join(", ")}{issue.files.length > 8 ? ` +${issue.files.length - 8}` : ""}</div>}
                {issue.fixes.length > 0 && <div className="row wrap">{issue.fixes.map((f, j) => <Button key={j} size="sm" onClick={() => applyFix(f)}>{f.label}</Button>)}</div>}
              </div>
            </div>
          </Card>
        );
      })}
      {confirm && (
        <Confirm title={t("analyzer.confirmTitle")} body={confirm.action === "disable" ? t("analyzer.confirmDisable", { file: confirm.target }) : confirm.label} confirmLabel={t("common.apply")} onClose={() => setConfirm(null)}
          onConfirm={async () => {
            if (confirm.action === "disable") await api.contentSetEnabled(inst.id, confirm.target, false);
            else if (confirm.target.startsWith("memory:")) await api.saveInstance({ ...inst, java: { ...inst.java, maxMemoryMb: Number(confirm.target.slice(7)) } });
            await useApp.getState().refreshInstances();
            await run();
          }} />
      )}
      <Card><div className="row small muted"><Stethoscope size={16} />{t("analyzer.disclaimer")}</div></Card>
    </div>
  );
}
