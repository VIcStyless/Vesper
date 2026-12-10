import { useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "../lib/clipboard";
import { Copy, ExternalLink, FileUp, LogIn, PackageCheck, AlertTriangle, ShieldCheck, Plus, Search, FolderSearch, ArrowDownToLine } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Loader, LoaderVersion, ManifestVersion, Plan, DeviceCodeInfo, ExternalInstance } from "../lib/types";
import { Button, Modal, Field, Segmented, Callout, Spinner, Badge } from "./ui";
import { INSTANCE_ICONS, InstanceIcon } from "./InstanceIcon";
import { bytes } from "../lib/format";

const LOADERS: Loader[] = ["vanilla", "fabric", "quilt", "forge", "neoforge"];

export function useVersions(includeSnapshots: boolean, includeHistorical: boolean) {
  const [versions, setVersions] = useState<ManifestVersion[]>([]);
  const [latest, setLatest] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.mcVersions().then((m) => { setVersions(m.versions); setLatest(m.latest.release); }).catch((e) => setError(errorMessage(e)));
  }, []);
  const filtered = useMemo(
    () => versions.filter((v) => v.type === "release" || (includeSnapshots && v.type === "snapshot") || (includeHistorical && (v.type === "old_beta" || v.type === "old_alpha"))),
    [versions, includeSnapshots, includeHistorical],
  );
  return { versions: filtered, latest, error };
}

export function LoaderPicker({ mc, loader, setLoader, version, setVersion }: { mc: string; loader: Loader; setLoader: (l: Loader) => void; version: string | null; setVersion: (v: string | null) => void }) {
  const t = useT();
  const [list, setList] = useState<LoaderVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setList(null);
    setError(null);
    if (loader === "vanilla" || !mc) { setVersion(null); setList([]); return; }
    let cancelled = false;
    api.loaderVersions(loader, mc).then((l) => {
      if (cancelled) return;
      setList(l);
      const pick = l.find((x) => x.recommended) ?? l.find((x) => x.stable) ?? l[0];
      setVersion(pick?.version ?? null);
    }).catch((e) => !cancelled && setError(errorMessage(e)));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loader, mc]);
  return (
    <>
      <Field label={t("create.loader")}>
        <Segmented label={t("create.loader")} value={loader} onChange={setLoader} options={LOADERS.map((l) => ({ id: l, label: t(`loader.${l}`) }))} />
      </Field>
      {loader !== "vanilla" && (
        <Field label={t("create.loaderVersion")} error={error ?? (list && list.length === 0 ? t("create.noLoaderVersions", { loader: t(`loader.${loader}`), mc }) : null)}>
          {list === null && !error ? <Spinner /> : (
            <select className="select" value={version ?? ""} onChange={(e) => setVersion(e.target.value || null)} disabled={!list || list.length === 0}>
              {list?.map((v) => <option key={v.version} value={v.version}>{v.version}{v.recommended ? ` (${t("create.recommended")})` : !v.stable ? ` (${t("create.unstable")})` : ""}</option>)}
            </select>
          )}
        </Field>
      )}
    </>
  );
}

export function CreateInstanceDialog() {
  const t = useT();
  const open = useApp((s) => s.createOpen);
  const set = useApp((s) => s.set);
  const settings = useApp((s) => s.settings);
  const toast = useApp((s) => s.toast);
  const [mode, setMode] = useState<"new" | "import">("new");
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("grass");
  const [showSnapshots, setShowSnapshots] = useState(settings?.showSnapshots ?? false);
  const { versions, latest, error } = useVersions(showSnapshots, settings?.showHistorical ?? false);
  const [mc, setMc] = useState("");
  const [loader, setLoader] = useState<Loader>("vanilla");
  const [lv, setLv] = useState<string | null>(null);
  const [group, setGroup] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!mc && latest) setMc(latest); }, [latest, mc]);
  useEffect(() => { if (open) { setName(""); setBusy(false); setMode("new"); } }, [open]);
  if (!open) return null;
  const close = () => set({ createOpen: false });
  const create = async () => {
    setBusy(true);
    try {
      const inst = await api.createInstance({ name: name.trim() || `${t(`loader.${loader}`)} ${mc}`, minecraft: mc, loader, loaderVersion: lv, icon, group: group.trim() || undefined });
      await useApp.getState().refreshInstances();
      close();
      go({ name: "instance", id: inst.id });
      toast({ level: "success", title: t("create.created", { name: inst.name }), body: t("create.createdBody") });
      void api.installInstance(inst.id, false).catch((e) => toast({ level: "error", title: t("create.installFailed"), body: errorMessage(e) }));
    } catch (e) {
      toast({ level: "error", title: t("create.failed"), body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const importFile = async () => {
    const path = await openDialog({ multiple: false, filters: [{ name: t("create.importFilter"), extensions: ["mrpack", "zip"] }] });
    if (typeof path !== "string") return;
    setBusy(true);
    try {
      const inst = await api.importInstance(path);
      await useApp.getState().refreshInstances();
      close();
      go({ name: "instance", id: inst.id });
      toast({ level: "success", title: t("create.imported", { name: inst.name }) });
    } catch (e) {
      toast({ level: "error", title: t("create.importFailed"), body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const groups = Array.from(new Set(useApp.getState().instances.map((i) => i.group).filter(Boolean)));
  return (
    <Modal
      title={t("create.title")}
      onClose={close}
      size="wide"
      icon={<Plus size={20} />}
      footer={mode === "new" ? <><Button onClick={close}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!mc || (loader !== "vanilla" && !lv)} onClick={create}>{t("create.create")}</Button></> : undefined}
    >
      <Segmented label={t("create.mode")} value={mode} onChange={setMode} options={[{ id: "new", label: t("create.modeNew") }, { id: "import", label: t("create.modeImport") }]} />
      {mode === "new" ? (
        <>
          <div className="row" style={{ alignItems: "flex-start", gap: 16 }}>
            <InstanceIcon icon={icon} size="lg" />
            <div className="col grow">
              <Field label={t("create.name")}>
                <input className="input" autoFocus value={name} placeholder={`${t(`loader.${loader}`)} ${mc}`} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </Field>
              <div className="row wrap" style={{ gap: 6 }} role="radiogroup" aria-label={t("create.icon")}>
                {Object.keys(INSTANCE_ICONS).map((k) => (
                  <button key={k} role="radio" aria-checked={icon === k} aria-label={k} className={`chip ${icon === k ? "active" : ""}`} style={{ padding: 4 }} onClick={() => setIcon(k)}>
                    <InstanceIcon icon={k} size="sm" />
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="grid cols-2">
            <Field label={t("create.version")} error={error}>
              <select className="select" value={mc} onChange={(e) => setMc(e.target.value)}>
                {versions.map((v) => <option key={v.id} value={v.id}>{v.id}{v.type !== "release" ? ` (${t(`version.type.${v.type}`)})` : v.id === latest ? ` (${t("create.latest")})` : ""}</option>)}
              </select>
            </Field>
            <Field label={t("create.group")} hint={t("create.groupHint")}>
              <input className="input" list="instance-groups" value={group} onChange={(e) => setGroup(e.target.value)} />
              <datalist id="instance-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
            </Field>
          </div>
          <label className="row small muted" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={showSnapshots} onChange={(e) => setShowSnapshots(e.target.checked)} /> {t("create.showSnapshots")}
          </label>
          <LoaderPicker mc={mc} loader={loader} setLoader={setLoader} version={lv} setVersion={setLv} />
        </>
      ) : (
        <div className="col">
          <Callout tone="info" title={t("create.importTitle")}>{t("create.importBody")}</Callout>
          <Button variant="primary" icon={<FileUp size={16} />} loading={busy} onClick={importFile}>{t("create.chooseFile")}</Button>
          <Button variant="ghost" onClick={() => { close(); go({ name: "discover", kind: "modpack" }); }}>{t("create.browseModpacks")}</Button>
          <div className="divider" />
          <OtherLaunchers onImported={(id) => { close(); go({ name: "instance", id }); }} />
        </div>
      )}
    </Modal>
  );
}

export function LoginDialog() {
  const t = useT();
  const open = useApp((s) => s.loginOpen);
  const set = useApp((s) => s.set);
  const info = useApp((s) => s.info);
  const settings = useApp((s) => s.settings);
  const toast = useApp((s) => s.toast);
  const [code, setCode] = useState<DeviceCodeInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "waiting" | "done">("idle");
  useEffect(() => {
    if (!open) return;
    setCode(null);
    setError(null);
    setPhase("idle");
  }, [open]);
  if (!open) return null;
  const configured = !!settings?.msaClientId;
  const close = () => {
    if (code && phase === "waiting") void api.loginCancel(code.flowId);
    set({ loginOpen: false });
  };
  const start = async () => {
    setError(null);
    try {
      const c = await api.loginBegin();
      setCode(c);
      setPhase("waiting");
      await writeText(c.userCode).catch(() => undefined);
      await openUrl(c.verificationUri);
      const acc = await api.loginComplete(c.flowId);
      setPhase("done");
      await useApp.getState().refreshAccounts();
      toast({ level: "success", title: t("accounts.signedIn", { name: acc.name }), body: acc.ownsGame ? undefined : t("accounts.noLicense") });
      set({ loginOpen: false });
    } catch (e) {
      const err = e as { kind?: string };
      if (err?.kind !== "cancelled") setError(errorMessage(e));
      setPhase("idle");
    }
  };
  return (
    <Modal title={t("accounts.signIn")} onClose={close} icon={<LogIn size={20} />}>
      {!configured ? (
        <>
          <Callout tone="warning" title={t("accounts.notConfiguredTitle")}>{t("accounts.notConfiguredBody")}</Callout>
          <Button variant="primary" onClick={() => { set({ loginOpen: false }); go({ name: "settings", section: "accounts" }); }}>{t("accounts.openSettings")}</Button>
        </>
      ) : phase === "waiting" && code ? (
        <div className="col" style={{ alignItems: "center", textAlign: "center", gap: 14 }}>
          <p className="muted">{t("accounts.enterCode")}</p>
          <div className="mono selectable" style={{ fontSize: 34, letterSpacing: "0.2em", fontWeight: 700 }}>{code.userCode}</div>
          <div className="row">
            <Button icon={<Copy size={15} />} onClick={() => void writeText(code.userCode)}>{t("common.copy")}</Button>
            <Button icon={<ExternalLink size={15} />} onClick={() => void openUrl(code.verificationUri)}>{code.verificationUri.replace("https://", "")}</Button>
          </div>
          <div className="row muted small"><Spinner /> {t("accounts.waiting")}</div>
        </div>
      ) : (
        <>
          <p className="muted">{t("accounts.signInBody")}</p>
          <div className="row small faint"><ShieldCheck size={16} /> {t("accounts.secureStorage", { backend: info?.secretBackend === "keychain" ? t("accounts.keychain") : t("accounts.fileStorage") })}</div>
          {error && <Callout tone="error" title={t("accounts.signInFailed")}>{error}</Callout>}
          <Button variant="primary" size="lg" icon={<LogIn size={18} />} onClick={start}>{t("accounts.signInMicrosoft")}</Button>
        </>
      )}
    </Modal>
  );
}

export function PlanDialog({ plan, onClose, onDone }: { plan: Plan; onClose: () => void; onDone?: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const total = plan.items.reduce((a, i) => a + i.size, 0);
  const apply = async () => {
    setBusy(true);
    try {
      const n = await api.contentApply(plan);
      toast({ level: "success", title: t("plan.installed", { count: n }) });
      onDone?.();
      onClose();
    } catch (e) {
      toast({ level: "error", title: t("plan.failed"), body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t("plan.title")}
      onClose={onClose}
      size="wide"
      icon={<PackageCheck size={20} />}
      footer={<><span className="muted small grow">{t("plan.summary", { count: plan.items.length, size: bytes(total) })}</span><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={plan.items.length === 0} onClick={apply}>{t("plan.confirm")}</Button></>}
    >
      {plan.warnings.map((w, i) => <Callout key={i} tone="warning">{w}</Callout>)}
      <div className="list">
        {plan.items.map((i) => (
          <div className="list-row" key={i.projectId + i.versionId}>
            <div className="thumb">{i.iconUrl ? <img src={i.iconUrl} alt="" /> : <PackageCheck size={18} />}</div>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{i.title} <span className="faint small">{i.versionNumber}</span></div>
              <div className="tiny faint ellipsis">{i.fileName} · {bytes(i.size)} · {i.folder}</div>
            </div>
            {i.replaces ? <Badge tone="warning">{t("plan.replaces")}</Badge> : i.reason === "requested" ? <Badge tone="primary">{t("plan.requested")}</Badge> : <Badge>{t("plan.dependency")}</Badge>}
          </div>
        ))}
      </div>
      {plan.skipped.length > 0 && (
        <div className="small muted"><AlertTriangle size={14} /> {t("plan.skipped")}: {plan.skipped.join(", ")}</div>
      )}
    </Modal>
  );
}

const LAUNCHER_NAMES: Record<string, string> = { prism: "Prism Launcher", multimc: "MultiMC", official: "Minecraft Launcher", curseforge: "CurseForge" };

function OtherLaunchers({ onImported }: { onImported: (id: string) => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [found, setFound] = useState<ExternalInstance[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [worlds, setWorlds] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const scan = async (folder?: string) => {
    setScanning(true);
    try { setFound(folder ? await api.importersDetectFolder(folder) : await api.importersDetect()); } catch (e) { toast({ level: "error", title: t("import.scanFailed"), body: errorMessage(e) }); }
    setScanning(false);
  };
  const key = (e: ExternalInstance) => `${e.launcher}:${e.gameDir}:${e.profile ?? ""}`;
  return (
    <div className="col">
      <div className="row"><strong className="grow">{t("import.title")}</strong>
        <Button size="sm" icon={<Search size={14} />} loading={scanning} onClick={() => scan()}>{t("import.scan")}</Button>
        <Button size="sm" variant="ghost" icon={<FolderSearch size={14} />} onClick={async () => { const d = await openDialog({ directory: true }); if (typeof d === "string") void scan(d); }}>{t("import.chooseFolder")}</Button>
      </div>
      <div className="small muted">{t("import.hint")}</div>
      {found && (found.length === 0 ? <div className="small faint">{t("import.none")}</div> : (
        <>
          <label className="row small" style={{ cursor: "pointer" }}><input type="checkbox" checked={worlds} onChange={(e) => setWorlds(e.target.checked)} />{t("import.includeWorlds")}</label>
          <div className="list" style={{ maxHeight: 260, overflow: "auto" }}>
            {found.map((e) => (
              <div key={key(e)} className="list-row">
                <div className="grow">
                  <div className="row"><strong className="ellipsis">{e.name}</strong><Badge>{LAUNCHER_NAMES[e.launcher] ?? e.launcher}</Badge></div>
                  <div className="tiny faint ellipsis">{e.minecraft} · {t(`loader.${e.loader}`)}{e.loaderVersion ? ` ${e.loaderVersion}` : ""} · {t("import.counts", { mods: e.mods, worlds: e.worlds })}</div>
                  {e.notes.map((n) => <div key={n} className="tiny" style={{ color: "var(--warning)" }}>{n}</div>)}
                </div>
                <Button size="sm" icon={<ArrowDownToLine size={14} />} loading={busy === key(e)} onClick={async () => {
                  setBusy(key(e));
                  try {
                    const inst = await api.importersImport(e, worlds);
                    await useApp.getState().refreshInstances();
                    toast({ level: "success", title: t("create.imported", { name: inst.name }), body: t("import.copied") });
                    onImported(inst.id);
                  } catch (err) { toast({ level: "error", title: t("create.importFailed"), body: errorMessage(err) }); }
                  setBusy(null);
                }}>{t("import.import")}</Button>
              </div>
            ))}
          </div>
        </>
      ))}
    </div>
  );
}
