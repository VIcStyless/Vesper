import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Coffee, RefreshCcw, Download, Trash2, FolderOpen, CheckCircle2, XCircle, FileSearch } from "lucide-react";
import { useApp } from "../store/app";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { JavaInstall } from "../lib/types";
import { Button, Card, Empty, IconButton, PageHeader, Spinner, Badge, Callout, Field } from "../components/ui";

const RUNTIMES: { component: string; major: number; versions: string }[] = [
  { component: "jre-legacy", major: 8, versions: "≤ 1.16.5" },
  { component: "java-runtime-alpha", major: 16, versions: "1.17" },
  { component: "java-runtime-gamma", major: 17, versions: "1.18 – 1.20.4" },
  { component: "java-runtime-delta", major: 21, versions: "1.20.5 – 1.21.x" },
  { component: "java-runtime-epsilon", major: 25, versions: "26.x+" },
];

export default function JavaPage() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const [list, setList] = useState<JavaInstall[] | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [checkVersion, setCheckVersion] = useState("");
  const [check, setCheck] = useState<{ required: number; component: string; results: { j: JavaInstall; ok: boolean; msg: string }[] } | null>(null);
  const load = () => { setList(null); api.javaDetect().then(setList).catch(() => setList([])); };
  useEffect(load, []);
  const install = async (component: string, major: number) => {
    setInstalling(component);
    try { const j = await api.javaInstall(component, major); toast({ level: "success", title: t("java.installed", { version: j.version }) }); load(); } catch (e) { toast({ level: "error", title: t("java.installFailed"), body: errorMessage(e) }); }
    setInstalling(null);
  };
  const runCheck = async () => {
    try {
      const [required, component] = await api.javaRequirement(checkVersion.trim());
      const results = await Promise.all((list ?? []).map(async (j) => { const [ok, msg] = await api.javaCompat(required, j.major); return { j, ok, msg }; }));
      setCheck({ required, component, results });
    } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
  };
  return (
    <div className="page">
      <PageHeader title={t("nav.java")} subtitle={t("java.subtitle")} actions={<>
        <Button icon={<FileSearch size={15} />} onClick={async () => {
          const p = await openDialog({ multiple: false });
          if (typeof p !== "string") return;
          const j = await api.javaProbe(p);
          toast(j ? { level: "success", title: t("java.valid", { version: j.version, arch: j.arch }) } : { level: "error", title: t("java.invalid") });
        }}>{t("java.validate")}</Button>
        <Button icon={<RefreshCcw size={15} />} onClick={load}>{t("java.rescan")}</Button>
        <Button icon={<FolderOpen size={15} />} onClick={() => void api.openFolder("java")}>{t("java.openFolder")}</Button>
      </>} />
      {settings && (
        <Card style={{ marginBottom: 16 }}>
          <label className="row" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={settings.javaAutoDownload} onChange={(e) => void saveSettings({ ...settings, javaAutoDownload: e.target.checked })} />
            <div><strong>{t("java.auto")}</strong><div className="small muted">{t("java.autoDesc")}</div></div>
          </label>
        </Card>
      )}
      <h2 className="section-title">{t("java.installedTitle")}</h2>
      {list === null ? <Spinner /> : list.length === 0 ? <Empty icon={<Coffee size={26} />} title={t("java.noneFound")} body={t("java.noneFoundBody")} /> : (
        <Card pad={false}>
          {list.map((j) => (
            <div key={j.path} className="list-row">
              <Coffee size={20} color={j.managed ? "var(--primary)" : "var(--text-muted)"} />
              <div className="grow">
                <div className="row"><strong>Java {j.major}</strong><span className="small faint">{j.version}</span>{j.managed ? <Badge tone="primary">{t("java.managed")}</Badge> : <Badge>{t("java.system")}</Badge>}<Badge>{j.arch}</Badge></div>
                <div className="tiny faint mono ellipsis selectable">{j.path}</div>
                {j.vendor && <div className="tiny faint">{j.vendor}</div>}
              </div>
              {j.managed && <IconButton label={t("common.remove")} icon={<Trash2 size={15} />} onClick={async () => { try { await api.javaRemove(j.home); load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); } }} />}
            </div>
          ))}
        </Card>
      )}
      <div className="section">
        <h2 className="section-title">{t("java.downloadTitle")}</h2>
        <div className="small muted" style={{ marginBottom: 10 }}>{t("java.downloadHint")}</div>
        <div className="grid auto">
          {RUNTIMES.map((r) => {
            const have = list?.some((j) => j.major === r.major);
            return (
              <Card key={r.component}>
                <div className="row"><strong className="grow">Java {r.major}</strong>{have && <Badge tone="success">{t("java.available")}</Badge>}</div>
                <div className="small muted">{t("java.forVersions", { versions: r.versions })}</div>
                <div className="tiny faint mono">{r.component}</div>
                <Button size="sm" style={{ marginTop: 10 }} icon={<Download size={14} />} loading={installing === r.component} onClick={() => install(r.component, r.major)}>{t("java.download")}</Button>
              </Card>
            );
          })}
        </div>
      </div>
      <div className="section">
        <h2 className="section-title">{t("java.checker")}</h2>
        <Card>
          <div className="row"><Field label={t("java.checkVersion")}><input className="input" placeholder="1.20.1" value={checkVersion} onChange={(e) => setCheckVersion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && runCheck()} /></Field><Button style={{ alignSelf: "flex-end" }} onClick={runCheck} disabled={!checkVersion.trim()}>{t("java.check")}</Button></div>
          {check && (
            <div className="col" style={{ marginTop: 12 }}>
              <Callout tone="info">{t("java.requires", { version: checkVersion, major: check.required, component: check.component })}</Callout>
              {check.results.map(({ j, ok, msg }) => (
                <div key={j.path} className="row small">{ok ? <CheckCircle2 size={16} color="var(--success)" /> : <XCircle size={16} color="var(--danger)" />}<strong>Java {j.major}</strong><span className="muted grow">{msg}</span></div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
