import { useEffect, useState } from "react";
import { PackagePlus, Save, Rocket, GitCompare, UploadCloud, FileArchive, FolderOpen } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { StudioProject, ReleaseDiff } from "../lib/types";
import { dateTime } from "../lib/format";
import { Button, Card, Empty, Field, Modal, PageHeader, Spinner, Badge, Callout } from "../components/ui";

const INCLUDABLE = ["mods", "config", "resourcepacks", "shaderpacks", "datapacks", "kubejs", "defaultconfigs", "scripts", "options.txt", "servers.dat"];

export default function Studio({ instance }: { instance?: string }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const info = useApp((s) => s.info);
  const [id, setId] = useState(instance ?? instances[0]?.id ?? "");
  const [p, setP] = useState<StudioProject | null>(null);
  const [saving, setSaving] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [diff, setDiff] = useState<{ title: string; d: ReleaseDiff } | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  useEffect(() => { setP(null); if (id) api.studioGet(id).then(setP).catch(() => setP(null)); }, [id]);
  if (instances.length === 0) return <div className="page"><PageHeader title={t("nav.studio")} /><Empty icon={<PackagePlus size={26} />} title={t("studio.noInstances")} body={t("studio.noInstancesBody")} /></div>;
  const inst = instances.find((i) => i.id === id);
  return (
    <div className="page">
      <PageHeader title={t("nav.studio")} subtitle={t("studio.subtitle")} actions={
        <select className="select" style={{ width: 280 }} value={id} onChange={(e) => setId(e.target.value)} aria-label={t("studio.instance")}>
          {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>} />
      {!p || !inst ? <Spinner /> : (
        <div className="grid cols-2" style={{ alignItems: "start" }}>
          <Card>
            <div className="card-title"><PackagePlus size={17} /><h3>{t("studio.metadata")}</h3>
              <Button size="sm" variant="primary" icon={<Save size={14} />} loading={saving} onClick={async () => {
                setSaving(true);
                try { setP(await api.studioSave(id, p)); toast({ level: "success", title: t("common.saved") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
                setSaving(false);
              }}>{t("common.save")}</Button></div>
            <div className="col">
              <Field label={t("studio.name")}><input className="input" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
              <Field label={t("studio.summary")}><input className="input" value={p.summary} maxLength={256} onChange={(e) => setP({ ...p, summary: e.target.value })} /></Field>
              <Field label={t("studio.description")} hint={t("studio.markdown")}><textarea className="input" rows={6} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field>
              <div className="grid cols-2">
                <Field label={t("studio.author")}><input className="input" value={p.author} onChange={(e) => setP({ ...p, author: e.target.value })} /></Field>
                <Field label={t("studio.modrinthProject")} hint={t("studio.modrinthProjectHint")}><input className="input mono" value={p.modrinthProjectId} onChange={(e) => setP({ ...p, modrinthProjectId: e.target.value })} /></Field>
              </div>
              <Field label={t("studio.include")} hint={t("studio.includeHint")}>
                <div className="row wrap" style={{ gap: 6 }}>
                  {INCLUDABLE.map((x) => <button key={x} className={`chip ${p.include.includes(x) ? "active" : ""}`} onClick={() => setP({ ...p, include: p.include.includes(x) ? p.include.filter((y) => y !== x) : [...p.include, x] })}>{x}</button>)}
                </div>
              </Field>
              <div className="row small muted"><Badge>{inst.minecraft}</Badge><Badge>{inst.loader} {inst.loaderVersion}</Badge><Button size="sm" variant="ghost" onClick={() => go({ name: "instance", id, tab: "content" })}>{t("studio.editContent")}</Button></div>
            </div>
          </Card>
          <div className="col">
            <Card>
              <div className="card-title"><Rocket size={17} /><h3>{t("studio.releases")}</h3><Button size="sm" variant="primary" onClick={() => setReleasing(true)}>{t("studio.newRelease")}</Button></div>
              {p.releases.length === 0 ? <div className="small muted">{t("studio.noReleases")}</div> : [...p.releases].reverse().map((r, i, arr) => (
                <div key={r.version} className="list-row">
                  <div className="grow">
                    <div className="row"><strong>{r.version}</strong>{r.publishedVersionId && <Badge tone="success">{t("studio.published")}</Badge>}</div>
                    <div className="tiny faint">{dateTime(r.createdAt)} · {t("snapshots.files", { count: Object.keys(r.manifest).length })}</div>
                    {r.changelog && <div className="small muted clamp-2">{r.changelog}</div>}
                  </div>
                  <Button size="sm" variant="ghost" icon={<GitCompare size={13} />} onClick={async () => setDiff({ title: t("studio.vsWorking", { version: r.version }), d: await api.studioCompare(id, r.version, null) })}>{t("studio.vsNow")}</Button>
                  {arr[i + 1] && <Button size="sm" variant="ghost" onClick={async () => setDiff({ title: `${arr[i + 1].version} → ${r.version}`, d: await api.studioCompare(id, arr[i + 1].version, r.version) })}>{t("studio.vsPrevious")}</Button>}
                  {!r.publishedVersionId && <Button size="sm" icon={<UploadCloud size={13} />} loading={publishing === r.version} onClick={async () => {
                    setPublishing(r.version);
                    try { const vid = await api.studioPublish(id, r.version); toast({ level: "success", title: t("studio.publishedOk", { id: vid }) }); setP(await api.studioGet(id)); } catch (e) { toast({ level: "error", title: t("studio.publishFailed"), body: errorMessage(e) }); }
                    setPublishing(null);
                  }}>{t("studio.publish")}</Button>}
                </div>
              ))}
              <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => void api.openFolder("backups", undefined, `${id}/releases`)}>{t("studio.openReleases")}</Button>
            </Card>
            {!info?.modrinthTokenSet && <Callout tone="info" title={t("studio.publishSetup")}>{t("studio.publishSetupBody")}</Callout>}
          </div>
        </div>
      )}
      {releasing && <ReleaseDialog id={id} current={p?.version ?? "1.0.0"} onClose={() => setReleasing(false)} onDone={async () => setP(await api.studioGet(id))} />}
      {diff && (
        <Modal title={diff.title} onClose={() => setDiff(null)} size="wide" icon={<GitCompare size={20} />}>
          {[["added", "var(--success)"], ["removed", "var(--danger)"], ["changed", "var(--warning)"]].map(([k, c]) => {
            const list = diff.d[k as keyof ReleaseDiff];
            return list.length > 0 && <div key={k}><h3 style={{ color: c }}>{t(`studio.diff.${k}`)} ({list.length})</h3><div className="small mono" style={{ maxHeight: 180, overflow: "auto" }}>{list.map((f) => <div key={f}>{f}</div>)}</div></div>;
          })}
          {diff.d.added.length + diff.d.removed.length + diff.d.changed.length === 0 && <div className="muted">{t("snapshots.noChanges")}</div>}
        </Modal>
      )}
    </div>
  );
}

function ReleaseDialog({ id, current, onClose, onDone }: { id: string; current: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const bump = current.replace(/(\d+)(?!.*\d)/, (m) => String(Number(m) + 1));
  const [version, setVersion] = useState(bump);
  const [changelog, setChangelog] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t("studio.newRelease")} onClose={onClose} icon={<FileArchive size={20} />} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} onClick={async () => {
      setBusy(true);
      try { const r = await api.studioRelease(id, version, changelog); toast({ level: "success", title: t("studio.released", { version: r.version }) }); onDone(); onClose(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
      setBusy(false);
    }}>{t("studio.build")}</Button></>}>
      <Field label={t("studio.version")}><input className="input" autoFocus value={version} onChange={(e) => setVersion(e.target.value)} /></Field>
      <Field label={t("studio.changelog")}><textarea className="input" rows={6} value={changelog} onChange={(e) => setChangelog(e.target.value)} /></Field>
      <div className="small muted">{t("studio.releaseHint")}</div>
    </Modal>
  );
}
