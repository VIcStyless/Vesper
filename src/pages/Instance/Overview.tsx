import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Wrench, Copy, PackageOpen, Trash2, ShieldCheck, Clock, HardDrive, Boxes, Gamepad2, RefreshCcw, FileArchive, MonitorUp } from "lucide-react";
import { useApp } from "../../store/app";
import { go } from "../../store/nav";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, ContentVersion, SizeReport } from "../../lib/types";
import { bytes, duration, relativeTime, dateTime } from "../../lib/format";
import { Button, Card, Confirm, Modal, Field, Callout, Badge } from "../../components/ui";
import { LITE } from "../../lib/edition";

export default function Overview({ inst, onTab }: { inst: Instance; onTab: (t: string) => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [size, setSize] = useState<SizeReport | null>(null);
  const [mods, setMods] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dup, setDup] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [packVersions, setPackVersions] = useState<ContentVersion[] | null>(null);
  useEffect(() => {
    void api.sizeReport(inst.id).then(setSize).catch(() => undefined);
    void api.contentList(inst.id, "mod").then((l) => setMods(l.length)).catch(() => setMods(0));
  }, [inst.id]);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast({ level: "success", title: ok });
    } catch (e) {
      toast({ level: "error", title: t("common.failed"), body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        <Card><div className="stat"><span className="value">{duration(inst.playtimeSecs)}</span><span className="label row"><Gamepad2 size={13} /> {t("instance.playtime")}</span></div></Card>
        <Card><div className="stat"><span className="value">{inst.lastPlayed ? relativeTime(inst.lastPlayed) : "—"}</span><span className="label row"><Clock size={13} /> {t("instance.lastPlayed")}</span></div></Card>
        <Card><div className="stat"><span className="value">{mods ?? "…"}</span><span className="label row"><Boxes size={13} /> {t("instance.mods")}</span></div></Card>
        <Card><div className="stat"><span className="value">{size ? bytes(size.total) : "…"}</span><span className="label row"><HardDrive size={13} /> {t("instance.diskUsage")}</span></div></Card>
      </div>
      <div className="grid cols-2">
        <Card>
          <div className="card-title"><h3>{t("instance.actions")}</h3></div>
          <div className="row wrap">
            <Button icon={<FolderOpen size={15} />} onClick={() => void api.openFolder("instance", inst.id)}>{t("instance.openFolder")}</Button>
            <Button icon={<ShieldCheck size={15} />} loading={busy === "verify"} onClick={() => run("verify", () => api.installInstance(inst.id, true), t("instance.verified"))}>{t("instance.verify")}</Button>
            <Button icon={<Wrench size={15} />} loading={busy === "install"} onClick={() => run("install", () => api.installInstance(inst.id, false), t("instance.installed"))}>{t("instance.install")}</Button>
            <Button icon={<Copy size={15} />} onClick={() => setDup(true)}>{t("instance.duplicate")}</Button>
            <Button icon={<FileArchive size={15} />} onClick={() => setExporting(true)}>{t("instance.export")}</Button>
            {!LITE && <Button icon={<PackageOpen size={15} />} onClick={() => go({ name: "studio", instance: inst.id })}>{t("instance.openStudio")}</Button>}
            <Button icon={<MonitorUp size={15} />} loading={busy === "shortcut"} onClick={() => run("shortcut", () => api.shortcutCreate(inst.id), t("instance.shortcutCreated"))}>{t("instance.shortcut")}</Button>
            <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => setConfirmDelete(true)}>{t("common.delete")}</Button>
          </div>
        </Card>
        <Card>
          <div className="card-title"><h3>{t("instance.details")}</h3></div>
          <div className="kv small">
            <span>{t("instance.created")}</span><span>{dateTime(inst.createdAt)}</span>
            <span>{t("instance.versionId")}</span><span className="mono">{inst.versionId ?? t("instance.notInstalled")}</span>
            <span>{t("instance.memory")}</span><span>{inst.java.maxMemoryMb ? `${inst.java.maxMemoryMb} MB` : t("instance.defaultMemory")}</span>
            <span>{t("instance.java")}</span><span className="ellipsis">{inst.java.path ?? t("instance.javaAuto")}</span>
            <span>{t("instance.profile")}</span><span>{inst.performanceProfile ?? "—"}</span>
          </div>
        </Card>
      </div>
      {inst.modpack && (
        <Card>
          <div className="card-title"><h3>{t("instance.modpack")}</h3><Badge tone="primary">{inst.modpack.source}</Badge></div>
          <div className="row">
            <div className="grow"><strong>{inst.modpack.name}</strong> <span className="muted">{inst.modpack.versionName}</span></div>
            {inst.modpack.source === "modrinth" && inst.modpack.projectId && (
              <Button icon={<RefreshCcw size={15} />} loading={busy === "pack"} onClick={async () => {
                setBusy("pack");
                try { setPackVersions(await api.projectVersions("modrinth", inst.modpack!.projectId)); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
                setBusy(null);
              }}>{t("instance.checkPackUpdates")}</Button>
            )}
          </div>
        </Card>
      )}
      {inst.notes && <Card><div className="card-title"><h3>{t("instance.notes")}</h3></div><div className="small muted selectable" style={{ whiteSpace: "pre-wrap" }}>{inst.notes}</div></Card>}
      {size && (
        <Card>
          <div className="card-title"><h3>{t("tools.size.title")}</h3><Button size="sm" variant="ghost" onClick={() => onTab("content")}>{t("instance.tab.content")}</Button></div>
          {size.folders.slice(0, 6).map(([name, b]) => (
            <div key={name} className="row small" style={{ marginBottom: 6 }}>
              <span style={{ width: 140 }} className="ellipsis">{name}</span>
              <div className="progress grow"><div style={{ width: `${(b / Math.max(1, size.total)) * 100}%` }} /></div>
              <span style={{ width: 80, textAlign: "right" }} className="faint">{bytes(b)}</span>
            </div>
          ))}
        </Card>
      )}
      {confirmDelete && (
        <Confirm danger title={t("instance.deleteTitle", { name: inst.name })} body={t("instance.deleteBody")} confirmLabel={t("common.delete")} onClose={() => setConfirmDelete(false)}
          onConfirm={async () => { await api.deleteInstance(inst.id); await useApp.getState().refreshInstances(); go({ name: "library" }); }} />
      )}
      {dup && (
        <DuplicateDialog inst={inst} onClose={() => setDup(false)} />
      )}
      {exporting && <ExportDialog inst={inst} onClose={() => setExporting(false)} />}
      {packVersions && <PackUpdateDialog inst={inst} versions={packVersions} onClose={() => setPackVersions(null)} />}
    </div>
  );
}

function DuplicateDialog({ inst, onClose }: { inst: Instance; onClose: () => void }) {
  const t = useT();
  const [name, setName] = useState(`${inst.name} (2)`);
  const [worlds, setWorlds] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const n = await api.duplicateInstance(inst.id, name.trim(), worlds);
      await useApp.getState().refreshInstances();
      onClose();
      go({ name: "instance", id: n.id });
    } catch (e) {
      useApp.getState().toast({ level: "error", title: t("common.failed"), body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t("instance.duplicate")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={submit}>{t("instance.duplicate")}</Button></>}>
      <Field label={t("create.name")}><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <label className="row" style={{ cursor: "pointer" }}><input type="checkbox" checked={worlds} onChange={(e) => setWorlds(e.target.checked)} />{t("instance.includeWorlds")}</label>
    </Modal>
  );
}

function ExportDialog({ inst, onClose }: { inst: Instance; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [format, setFormat] = useState<"vesper" | "mrpack">("vesper");
  const [opts, setOpts] = useState({ includeWorlds: false, includeScreenshots: false, includeLogs: false });
  const [version, setVersion] = useState("1.0.0");
  const [busy, setBusy] = useState(false);
  const doExport = async () => {
    const dest = await save({ defaultPath: `${inst.name}.${format === "mrpack" ? "mrpack" : "zip"}`, filters: [{ name: format === "mrpack" ? "Modrinth pack" : "Vesper instance", extensions: [format === "mrpack" ? "mrpack" : "zip"] }] });
    if (!dest) return;
    setBusy(true);
    try {
      if (format === "vesper") {
        const n = await api.exportInstance(inst.id, dest, opts);
        toast({ level: "success", title: t("instance.exported", { count: n }) });
      } else {
        const [r, o] = await api.modpackExport(inst.id, dest, { name: inst.name, version, include: ["mods", "config", "resourcepacks", "shaderpacks", "options.txt"] });
        toast({ level: "success", title: t("instance.exportedPack", { referenced: r, embedded: o }) });
      }
      onClose();
    } catch (e) {
      toast({ level: "error", title: t("common.failed"), body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t("instance.export")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} onClick={doExport}>{t("instance.exportChoose")}</Button></>}>
      <div className="seg"><button className={format === "vesper" ? "active" : ""} onClick={() => setFormat("vesper")}>{t("instance.formatVesper")}</button><button className={format === "mrpack" ? "active" : ""} onClick={() => setFormat("mrpack")}>{t("instance.formatMrpack")}</button></div>
      {format === "vesper" ? (
        <div className="col">
          {(["includeWorlds", "includeScreenshots", "includeLogs"] as const).map((k) => (
            <label key={k} className="row" style={{ cursor: "pointer" }}><input type="checkbox" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />{t(`instance.${k}`)}</label>
          ))}
        </div>
      ) : (
        <>
          <Callout tone="info">{t("instance.mrpackHint")}</Callout>
          <Field label={t("studio.version")}><input className="input" value={version} onChange={(e) => setVersion(e.target.value)} /></Field>
        </>
      )}
    </Modal>
  );
}

function PackUpdateDialog({ inst, versions, onClose }: { inst: Instance; versions: ContentVersion[]; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [sel, setSel] = useState(versions[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const current = inst.modpack?.versionId;
  return (
    <Modal title={t("instance.updatePack")} onClose={onClose} size="wide"
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!sel || sel === current} onClick={async () => {
        setBusy(true);
        try {
          const r = await api.modpackUpdate(inst.id, sel);
          toast({ level: "success", title: t("instance.packUpdated", { version: r.versionName }), body: t("instance.packUpdatedBody", { added: r.added, removed: r.removed, kept: r.keptUserFiles }) });
          await useApp.getState().refreshInstances();
          onClose();
        } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
        setBusy(false);
      }}>{t("instance.updateTo")}</Button></>}>
      <Callout tone="info">{t("instance.packUpdateSafe")}</Callout>
      <div className="list" style={{ maxHeight: 380, overflow: "auto" }}>
        {versions.map((v) => (
          <label key={v.id} className="list-row clickable">
            <input type="radio" name="pv" checked={sel === v.id} onChange={() => setSel(v.id)} />
            <div className="grow"><strong>{v.versionNumber}</strong> <span className="faint small">{v.gameVersions.join(", ")}</span></div>
            {v.id === current && <Badge tone="success">{t("instance.current")}</Badge>}
            <Badge>{v.channel}</Badge>
          </label>
        ))}
      </div>
    </Modal>
  );
}
