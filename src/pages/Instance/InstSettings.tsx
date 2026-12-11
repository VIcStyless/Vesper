import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Save, Coffee, Cpu, Monitor, Archive, Tag, Boxes, Plus, Trash2, ImagePlus } from "lucide-react";
import { useApp } from "../../store/app";
import { go } from "../../store/nav";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, JavaInstall, Loader, PerfProfile } from "../../lib/types";
import { Button, Card, Field, Toggle, SettingRow, Callout, IconButton } from "../../components/ui";
import { LoaderPicker, useVersions } from "../../components/Dialogs";
import { INSTANCE_ICONS, InstanceIcon } from "../../components/InstanceIcon";
import { LITE } from "../../lib/edition";

export default function InstSettings({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings);
  const [d, setD] = useState<Instance>(inst);
  const [java, setJava] = useState<JavaInstall[]>([]);
  const [profiles, setProfiles] = useState<PerfProfile[]>([]);
  const [required, setRequired] = useState<number | null>(null);
  const [totalMem, setTotalMem] = useState(16384);
  const [saving, setSaving] = useState(false);
  const [envKey, setEnvKey] = useState("");
  const [envVal, setEnvVal] = useState("");
  // version switching
  const { versions } = useVersions(settings?.showSnapshots ?? false, settings?.showHistorical ?? false);
  const [mc, setMc] = useState(inst.minecraft);
  const [loader, setLoader] = useState<Loader>(inst.loader);
  const [lv, setLv] = useState<string | null>(inst.loaderVersion);
  useEffect(() => { setD(inst); }, [inst]);
  useEffect(() => {
    void api.javaDetect().then(setJava);
    void api.perfProfiles().then(setProfiles);
    void api.systemInfo().then((s) => setTotalMem(s.totalMemoryMb));
    void api.javaRequirement(inst.minecraft).then(([m]) => setRequired(m)).catch(() => undefined);
  }, [inst.minecraft]);
  const dirty = JSON.stringify(d) !== JSON.stringify(inst);
  const saveAll = async () => {
    setSaving(true);
    try { await api.saveInstance(d); await useApp.getState().refreshInstances(); toast({ level: "success", title: t("common.saved") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
    setSaving(false);
  };
  const mem = d.java.maxMemoryMb ?? settings?.defaultMemoryMb ?? 4096;
  const selectedJava = java.find((j) => j.path === d.java.path);
  const javaWarn = selectedJava && required && (selectedJava.major < required || (required <= 8 && selectedJava.major > 8));
  return (
    <div className="col" style={{ gap: 16, paddingBottom: 60 }}>
      <div className="row" style={{ position: "sticky", top: -24, zIndex: 3, background: "var(--bg)", padding: "8px 0" }}>
        <span className="grow muted small">{dirty ? t("instSettings.unsaved") : t("instSettings.allSaved")}</span>
        <Button disabled={!dirty} onClick={() => setD(inst)}>{t("common.reset")}</Button>
        <Button variant="primary" icon={<Save size={15} />} disabled={!dirty} loading={saving} onClick={saveAll}>{t("common.save")}</Button>
      </div>

      <Card>
        <div className="card-title"><Tag size={17} /><h3>{t("instSettings.general")}</h3></div>
        <div className="grid cols-2">
          <Field label={t("create.name")}><input className="input" value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <Field label={t("create.group")}><input className="input" value={d.group} onChange={(e) => setD({ ...d, group: e.target.value })} /></Field>
          <Field label={t("instSettings.tags")} hint={t("instSettings.tagsHint")}><input className="input" value={d.tags.join(", ")} onChange={(e) => setD({ ...d, tags: e.target.value.split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean) })} /></Field>
          <Field label={t("create.icon")}>
            <div className="row wrap" style={{ gap: 4 }}>
              {!INSTANCE_ICONS[d.icon] && <span className="chip active" style={{ padding: 3 }}><InstanceIcon icon={d.icon} id={inst.id} size="sm" /></span>}
              {Object.keys(INSTANCE_ICONS).map((k) => <button key={k} aria-label={k} className={`chip ${d.icon === k ? "active" : ""}`} style={{ padding: 3 }} onClick={() => setD({ ...d, icon: k })}><InstanceIcon icon={k} size="sm" /></button>)}
              <Button size="sm" variant="ghost" icon={<ImagePlus size={14} />} onClick={async () => {
                const f = await openDialog({ filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
                if (typeof f !== "string") return;
                try { const updated = await api.instanceSetIconImage(inst.id, f); await useApp.getState().refreshInstances(); setD({ ...d, icon: updated.icon }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
              }}>{t("instSettings.customIcon")}</Button>
            </div>
          </Field>
        </div>
        <Field label={t("instance.notes")}><textarea className="input" value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
        <SettingRow title={t("library.archive")} desc={t("instSettings.archiveDesc")}><Toggle label={t("library.archive")} checked={d.archived} onChange={(v) => setD({ ...d, archived: v })} /></SettingRow>
      </Card>

      <Card>
        <div className="card-title"><Boxes size={17} /><h3>{t("instSettings.version")}</h3></div>
        <Callout tone="warning">{t("instSettings.versionWarning")}</Callout>
        <div className="grid cols-2" style={{ marginTop: 12 }}>
          <Field label={t("create.version")}>
            <select className="select" value={mc} onChange={(e) => setMc(e.target.value)}>{versions.some((v) => v.id === mc) ? null : <option value={mc}>{mc}</option>}{versions.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}</select>
          </Field>
        </div>
        <LoaderPicker mc={mc} loader={loader} setLoader={setLoader} version={lv} setVersion={setLv} />
        <div className="row" style={{ marginTop: 10 }}>
          <Button disabled={mc === inst.minecraft && loader === inst.loader && lv === inst.loaderVersion} onClick={async () => {
            try { await api.switchVersion(inst.id, mc, loader, lv); await useApp.getState().refreshInstances(); toast({ level: "success", title: t("instSettings.versionSwitched") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
          }}>{t("instSettings.applyVersion")}</Button>
        </div>
      </Card>

      <Card>
        <div className="card-title"><Coffee size={17} /><h3>{t("instSettings.java")}</h3><Button size="sm" variant="ghost" onClick={() => go({ name: "java" })}>{t("common.manage")}</Button></div>
        {required && <div className="small muted" style={{ marginBottom: 10 }}>{t("instSettings.javaRequired", { major: required })}</div>}
        <Field label={t("instSettings.javaRuntime")}>
          <div className="row">
            <select className="select" value={d.java.path ?? ""} onChange={(e) => setD({ ...d, java: { ...d.java, path: e.target.value || null } })}>
              <option value="">{t("instance.javaAuto")}</option>
              {java.map((j) => <option key={j.path} value={j.path}>Java {j.major} · {j.version} · {j.vendor || j.source}{j.managed ? ` (${t("java.managed")})` : ""}</option>)}
              {d.java.path && !java.some((j) => j.path === d.java.path) && <option value={d.java.path}>{d.java.path}</option>}
            </select>
            <Button onClick={async () => { const p = await openDialog({ multiple: false }); if (typeof p === "string") setD({ ...d, java: { ...d.java, path: p } }); }}>{t("common.browse")}</Button>
          </div>
        </Field>
        {javaWarn && <Callout tone="warning">{t("instSettings.javaMismatch", { have: selectedJava?.major ?? 0, need: required ?? 0 })}</Callout>}
        <div className="col" style={{ marginTop: 14 }}>
          <div className="row between"><span className="field-label">{t("instSettings.memory")}</span><strong>{mem} MB</strong></div>
          <input type="range" min={512} max={Math.max(2048, Math.floor(totalMem * 0.85 / 256) * 256)} step={256} value={mem} aria-label={t("instSettings.memory")} onChange={(e) => setD({ ...d, java: { ...d.java, maxMemoryMb: Number(e.target.value) } })} />
          <div className="row between tiny faint"><span>512 MB</span><span>{t("instSettings.systemMemory", { mb: totalMem })}</span></div>
          {mem > totalMem * 0.75 && <Callout tone="warning">{t("instSettings.memoryHigh")}</Callout>}
          <label className="row small" style={{ cursor: "pointer" }}><input type="checkbox" checked={d.java.maxMemoryMb === null} onChange={(e) => setD({ ...d, java: { ...d.java, maxMemoryMb: e.target.checked ? null : mem } })} />{t("instSettings.useDefaultMemory", { mb: settings?.defaultMemoryMb ?? 4096 })}</label>
        </div>
        <div className="grid cols-2" style={{ marginTop: 14 }}>
          <Field label={t("instSettings.jvmArgs")} hint={t("instSettings.jvmArgsHint")}><textarea className="input mono" value={d.java.jvmArgs} onChange={(e) => setD({ ...d, java: { ...d.java, jvmArgs: e.target.value } })} /></Field>
          <Field label={t("instSettings.gameArgs")}><textarea className="input mono" value={d.java.gameArgs} onChange={(e) => setD({ ...d, java: { ...d.java, gameArgs: e.target.value } })} /></Field>
          <Field label={t("instSettings.wrapper")} hint={t("instSettings.wrapperHint")}><input className="input mono" value={d.java.wrapper} placeholder="gamemoderun / mangohud / prime-run" onChange={(e) => setD({ ...d, java: { ...d.java, wrapper: e.target.value } })} /></Field>
          <div className="col">
            <span className="field-label">{t("instSettings.env")}</span>
            {Object.entries(d.java.env).map(([k, v]) => (
              <div key={k} className="row small mono"><span className="grow ellipsis">{k}={v}</span><IconButton size="sm" label={t("common.remove")} icon={<Trash2 size={13} />} onClick={() => { const env = { ...d.java.env }; delete env[k]; setD({ ...d, java: { ...d.java, env } }); }} /></div>
            ))}
            <div className="row"><input className="input mono" placeholder="NAME" value={envKey} onChange={(e) => setEnvKey(e.target.value)} /><input className="input mono" placeholder="value" value={envVal} onChange={(e) => setEnvVal(e.target.value)} />
              <IconButton label={t("common.add")} icon={<Plus size={15} />} disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envKey)} onClick={() => { setD({ ...d, java: { ...d.java, env: { ...d.java.env, [envKey]: envVal } } }); setEnvKey(""); setEnvVal(""); }} /></div>
          </div>
        </div>
      </Card>

      <Card>
        <div className="card-title"><Cpu size={17} /><h3>{t("instSettings.performance")}</h3>{!LITE && <Button size="sm" variant="ghost" onClick={() => go({ name: "performance", instance: inst.id })}>{t("instSettings.assistant")}</Button>}</div>
        <div className="grid auto-sm">
          <button className={`card pad hover ${d.performanceProfile === null ? "" : ""}`} style={{ textAlign: "left", outline: d.performanceProfile === null ? "2px solid var(--primary)" : undefined }} onClick={() => setD({ ...d, performanceProfile: null })}>
            <strong>{t("instSettings.noProfile")}</strong><div className="small muted">{t("instSettings.noProfileDesc")}</div>
          </button>
          {profiles.map((p) => (
            <button key={p.id} className="card pad hover" style={{ textAlign: "left", outline: d.performanceProfile === p.id ? "2px solid var(--primary)" : undefined }} onClick={() => setD({ ...d, performanceProfile: p.id, java: { ...d.java, maxMemoryMb: Math.min(p.memoryMb, Math.floor(totalMem * 0.7 / 256) * 256) } })}>
              <strong>{t(`perf.profile.${p.id}`)}</strong><div className="small muted">{t(`perf.profile.${p.id}.desc`)}</div><div className="tiny faint">{p.memoryMb} MB</div>
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <div className="card-title"><Monitor size={17} /><h3>{t("instSettings.window")}</h3></div>
        <SettingRow title={t("instSettings.fullscreen")}><Toggle label={t("instSettings.fullscreen")} checked={d.window.fullscreen} onChange={(v) => setD({ ...d, window: { ...d.window, fullscreen: v } })} /></SettingRow>
        {!d.window.fullscreen && (
          <div className="grid cols-2">
            <Field label={t("instSettings.width")}><input className="input" type="number" min={320} max={7680} value={d.window.width ?? ""} placeholder={String(settings?.defaultWidth ?? 1280)} onChange={(e) => setD({ ...d, window: { ...d.window, width: e.target.value ? Number(e.target.value) : null } })} /></Field>
            <Field label={t("instSettings.height")}><input className="input" type="number" min={240} max={4320} value={d.window.height ?? ""} placeholder={String(settings?.defaultHeight ?? 720)} onChange={(e) => setD({ ...d, window: { ...d.window, height: e.target.value ? Number(e.target.value) : null } })} /></Field>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-title"><Archive size={17} /><h3>{t("instSettings.backups")}</h3></div>
        <SettingRow title={t("instSettings.backupBeforeLaunch")} desc={t("instSettings.backupBeforeLaunchDesc")}><Toggle label={t("instSettings.backupBeforeLaunch")} checked={d.backups.beforeLaunch} onChange={(v) => setD({ ...d, backups: { ...d.backups, beforeLaunch: v } })} /></SettingRow>
        <SettingRow title={t("instSettings.backupBeforeUpdates")}><Toggle label={t("instSettings.backupBeforeUpdates")} checked={d.backups.beforeUpdates} onChange={(v) => setD({ ...d, backups: { ...d.backups, beforeUpdates: v } })} /></SettingRow>
        <SettingRow title={t("instSettings.includeWorlds")}><Toggle label={t("instSettings.includeWorlds")} checked={d.backups.includeWorlds} onChange={(v) => setD({ ...d, backups: { ...d.backups, includeWorlds: v } })} /></SettingRow>
        <SettingRow title={t("instSettings.scheduled")} desc={t("instSettings.scheduledDesc")}>
          <select className="select" style={{ width: 170 }} value={d.backups.intervalHours} onChange={(e) => setD({ ...d, backups: { ...d.backups, intervalHours: Number(e.target.value) } })}>
            {[0, 6, 12, 24, 72, 168].map((h) => <option key={h} value={h}>{h === 0 ? t("instSettings.never") : t("instSettings.everyHours", { count: h })}</option>)}
          </select>
        </SettingRow>
        <SettingRow title={t("instSettings.retention")} desc={t("instSettings.retentionDesc")}>
          <input className="input" type="number" min={1} max={100} style={{ width: 90 }} value={d.backups.retention} onChange={(e) => setD({ ...d, backups: { ...d.backups, retention: Math.max(1, Number(e.target.value)) } })} />
        </SettingRow>
      </Card>
    </div>
  );
}
