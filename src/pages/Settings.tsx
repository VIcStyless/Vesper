import { useEffect, useState, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Settings as SettingsIcon, UserCircle, Coffee, Download, Boxes, Palette, Keyboard, Accessibility, Database, Bell, Save, RotateCcw, FolderOpen, ExternalLink, Heart, RefreshCcw, Globe, Bug, Sparkles } from "lucide-react";
import { AUTHOR, SOCIALS, PROJECT, ACKNOWLEDGEMENTS } from "../lib/credits";
import { Markdown } from "../components/Markdown";
import { UpdateAction } from "../components/AppUpdate";
import { useUpdate } from "../store/update";
import { isoDate } from "../lib/format";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT, languages } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Settings as S, InstalledVersionInfo } from "../lib/types";
import { bytes } from "../lib/format";
import { DEFAULT_SHORTCUTS } from "../store/prefs";
import { comboFromEvent, displayCombo } from "../lib/shortcuts";
import { Button, Card, Field, PageHeader, SettingRow, Toggle, Segmented, Callout, Badge, Confirm } from "../components/ui";
import { LITE } from "../lib/edition";
import { BUILTIN_THEMES } from "../theme/builtins";
import { EffectsSettings } from "../fx/EffectsSettings";

const SECTIONS: { id: string; icon: ReactNode }[] = [
  { id: "general", icon: <SettingsIcon size={16} /> }, { id: "accounts", icon: <UserCircle size={16} /> }, { id: "java", icon: <Coffee size={16} /> },
  { id: "downloads", icon: <Download size={16} /> }, { id: "content", icon: <Boxes size={16} /> }, { id: "appearance", icon: <Palette size={16} /> },
  { id: "notifications", icon: <Bell size={16} /> }, { id: "shortcuts", icon: <Keyboard size={16} /> }, { id: "accessibility", icon: <Accessibility size={16} /> },
  { id: "data", icon: <Database size={16} /> }, { id: "about", icon: <Heart size={16} /> },
];

export default function Settings({ section }: { section?: string }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const save = useApp((s) => s.saveSettings);
  const toast = useApp((s) => s.toast);
  const [sec, setSec] = useState(section ?? "general");
  const [d, setD] = useState<S | null>(settings);
  useEffect(() => setD(settings), [settings]);
  if (!d || !settings) return null;
  const dirty = JSON.stringify(d) !== JSON.stringify(settings);
  return (
    <div className="page">
      <PageHeader title={t("nav.settings")} actions={<>
        <Button icon={<RotateCcw size={15} />} disabled={!dirty} onClick={() => setD(settings)}>{t("common.reset")}</Button>
        <Button variant="primary" icon={<Save size={15} />} disabled={!dirty} onClick={async () => { if (await save(d)) toast({ level: "success", title: t("common.saved") }); }}>{t("common.save")}</Button>
      </>} />
      <div className="split" style={{ gridTemplateColumns: "220px 1fr" }}>
        <nav className="col" style={{ gap: 2 }} aria-label={t("nav.settings")}>
          {SECTIONS.map((s) => <button key={s.id} className={`nav-item ${sec === s.id ? "active" : ""}`} onClick={() => setSec(s.id)}>{s.icon}<span>{t(`settings.section.${s.id}`)}</span></button>)}
        </nav>
        <div className="col" style={{ gap: 16 }}>
          {sec === "general" && <General d={d} setD={setD} />}
          {sec === "accounts" && <AccountsSection d={d} setD={setD} />}
          {sec === "java" && <JavaSection d={d} setD={setD} />}
          {sec === "downloads" && <Card><SettingRow title={t("settings.concurrency")} desc={t("settings.concurrencyDesc")}><input type="range" min={1} max={32} value={d.maxConcurrentDownloads} onChange={(e) => setD({ ...d, maxConcurrentDownloads: Number(e.target.value) })} /><Badge>{d.maxConcurrentDownloads}</Badge></SettingRow>
            <div className="small muted">{t("settings.downloadsNote")}</div></Card>}
          {sec === "content" && <ContentSection d={d} setD={setD} />}
          {sec === "appearance" && <Appearance />}
          {sec === "notifications" && <Notifications d={d} setD={setD} />}
          {sec === "shortcuts" && <Shortcuts />}
          {sec === "accessibility" && <AccessibilitySection />}
          {sec === "data" && <DataSection />}
          {sec === "about" && <AboutSection />}
          {dirty && <Callout tone="info">{t("settings.unsavedHint")}</Callout>}
        </div>
      </div>
    </div>
  );
}

type SP = { d: S; setD: (s: S) => void };

function General({ d, setD }: SP) {
  const t = useT();
  return (
    <Card>
      <SettingRow title={t("settings.language")} desc={t("settings.languageDesc")}><select className="select" style={{ width: 180 }} value={d.language} onChange={(e) => setD({ ...d, language: e.target.value })}>{languages.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></SettingRow>
      <SettingRow title={t("settings.afterLaunch")} desc={t("settings.afterLaunchDesc")}><Segmented label={t("settings.afterLaunch")} value={d.afterLaunch} onChange={(v) => setD({ ...d, afterLaunch: v })} options={(["keep", "minimize", "close"] as const).map((x) => ({ id: x, label: t(`settings.after.${x}`) }))} /></SettingRow>
      <SettingRow title={t("settings.showSnapshots")} desc={t("settings.showSnapshotsDesc")}><Toggle label={t("settings.showSnapshots")} checked={d.showSnapshots} onChange={(v) => setD({ ...d, showSnapshots: v })} /></SettingRow>
      <SettingRow title={t("settings.showHistorical")} desc={t("settings.showHistoricalDesc")}><Toggle label={t("settings.showHistorical")} checked={d.showHistorical} onChange={(v) => setD({ ...d, showHistorical: v })} /></SettingRow>
      <SettingRow title={t("settings.gamemode")} desc={t("settings.gamemodeDesc")}><Toggle label={t("settings.gamemode")} checked={d.launchWithGamemode} onChange={(v) => setD({ ...d, launchWithGamemode: v })} /></SettingRow>
      <SettingRow title={t("settings.backupBeforeUpdates")} desc={t("settings.backupBeforeUpdatesDesc")}><Toggle label={t("settings.backupBeforeUpdates")} checked={d.backupBeforeUpdates} onChange={(v) => setD({ ...d, backupBeforeUpdates: v })} /></SettingRow>
      <SettingRow title={t("settings.checkUpdates")} desc={t("settings.checkUpdatesDesc")}><Toggle label={t("settings.checkUpdates")} checked={d.checkLauncherUpdates} onChange={(v) => setD({ ...d, checkLauncherUpdates: v })} /></SettingRow>
      <SettingRow title={t("settings.resolution")}><input className="input" type="number" style={{ width: 90 }} value={d.defaultWidth} onChange={(e) => setD({ ...d, defaultWidth: Number(e.target.value) })} />×<input className="input" type="number" style={{ width: 90 }} value={d.defaultHeight} onChange={(e) => setD({ ...d, defaultHeight: Number(e.target.value) })} /></SettingRow>
    </Card>
  );
}

function AccountsSection({ d, setD }: SP) {
  const t = useT();
  const valid = !d.msaClientId || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.msaClientId);
  return (
    <Card>
      <Field label={t("settings.clientId")} error={valid ? null : t("settings.clientIdInvalid")} hint={t("settings.clientIdHint")}>
        <input className="input mono" placeholder="00000000-0000-0000-0000-000000000000" value={d.msaClientId} onChange={(e) => setD({ ...d, msaClientId: e.target.value.trim() })} />
      </Field>
      <div style={{ height: 12 }} />
      <Callout tone="info" title={t("settings.clientIdWhyTitle")}>{t("settings.clientIdWhy")}</Callout>
      <div className="row" style={{ marginTop: 10 }}>
        <Button size="sm" icon={<ExternalLink size={14} />} onClick={() => void openUrl("https://learn.microsoft.com/entra/identity-platform/quickstart-register-app")}>{t("settings.registerApp")}</Button>
        <Button size="sm" icon={<ExternalLink size={14} />} onClick={() => void openUrl("https://aka.ms/mce-reviewappid")}>{t("settings.requestAccess")}</Button>
      </div>
    </Card>
  );
}

function JavaSection({ d, setD }: SP) {
  const t = useT();
  return (
    <Card>
      <SettingRow title={t("settings.javaAuto")} desc={t("java.autoDesc")}><Toggle label={t("settings.javaAuto")} checked={d.javaAutoDownload} onChange={(v) => setD({ ...d, javaAutoDownload: v })} /></SettingRow>
      <SettingRow title={t("settings.defaultMemory")} desc={t("settings.defaultMemoryDesc")}><input type="range" min={1024} max={16384} step={256} value={d.defaultMemoryMb} onChange={(e) => setD({ ...d, defaultMemoryMb: Number(e.target.value) })} /><Badge>{d.defaultMemoryMb} MB</Badge></SettingRow>
      <Field label={t("settings.defaultJvmArgs")} hint={t("settings.defaultJvmArgsHint")}><textarea className="input mono" value={d.defaultJvmArgs} onChange={(e) => setD({ ...d, defaultJvmArgs: e.target.value })} /></Field>
      <Button style={{ marginTop: 12 }} variant="ghost" onClick={() => go({ name: "java" })}>{t("settings.openJavaManager")}</Button>
    </Card>
  );
}

function ContentSection({ d, setD }: SP) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const info = useApp((s) => s.info);
  const [cf, setCf] = useState("");
  const [mr, setMr] = useState("");
  const saveSecret = async (kind: "curseforge" | "modrinth", v: string) => {
    try { await api.setSecret(kind, v); useApp.setState({ info: await api.appInfo() }); toast({ level: "success", title: v ? t("settings.keySaved") : t("settings.keyRemoved") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
  };
  return (
    <>
      <Card>
        <div className="card-title"><h3>CurseForge</h3>{info?.curseforgeEnabled ? <Badge tone="success">{t("settings.configured")}</Badge> : <Badge>{t("settings.notConfigured")}</Badge>}</div>
        <div className="small muted" style={{ marginBottom: 8 }}>{t("settings.cfKeyDesc")}</div>
        <div className="row"><input className="input mono" type="password" placeholder={info?.curseforgeEnabled ? "••••••••" : "$2a$10$…"} value={cf} onChange={(e) => setCf(e.target.value)} />
          <Button onClick={() => { void saveSecret("curseforge", cf); setCf(""); }} disabled={!cf}>{t("common.save")}</Button>
          {info?.curseforgeEnabled && <Button variant="danger" onClick={() => void saveSecret("curseforge", "")}>{t("common.remove")}</Button>}</div>
        <Button size="sm" variant="ghost" icon={<ExternalLink size={13} />} onClick={() => void openUrl("https://console.curseforge.com/")}>{t("settings.cfConsole")}</Button>
      </Card>
      <Card>
        <div className="card-title"><h3>{t("settings.modrinthToken")}</h3>{info?.modrinthTokenSet ? <Badge tone="success">{t("settings.configured")}</Badge> : <Badge>{t("settings.optional")}</Badge>}</div>
        <div className="small muted" style={{ marginBottom: 8 }}>{t("settings.modrinthTokenDesc")}</div>
        <div className="row"><input className="input mono" type="password" placeholder={info?.modrinthTokenSet ? "••••••••" : "mrp_…"} value={mr} onChange={(e) => setMr(e.target.value)} />
          <Button onClick={() => { void saveSecret("modrinth", mr); setMr(""); }} disabled={!mr}>{t("common.save")}</Button>
          {info?.modrinthTokenSet && <Button variant="danger" onClick={() => void saveSecret("modrinth", "")}>{t("common.remove")}</Button>}</div>
      </Card>
      <Card>
        <Field label={t("settings.communityIndex")} hint={t("settings.communityIndexHint")}><input className="input mono" placeholder="https://example.com/vesper-community.json" value={d.communityIndexUrl} onChange={(e) => setD({ ...d, communityIndexUrl: e.target.value.trim() })} /></Field>
      </Card>
    </>
  );
}

function Appearance() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const userThemes = useApp((s) => s.userThemes);
  return (
    <>
      <Card>
        {LITE ? (
          <SettingRow title={t("settings.theme")} desc={t("settings.themeDescLite")}>
            <select className="select" aria-label={t("settings.theme")} value={prefs.themeId} onChange={(e) => setPrefs({ themeId: e.target.value })}>
              {[...BUILTIN_THEMES, ...userThemes].map((th) => <option key={th.id} value={th.id}>{th.name}</option>)}
            </select>
          </SettingRow>
        ) : (
          <SettingRow title={t("settings.theme")} desc={t("settings.themeDesc")}><Button onClick={() => go({ name: "themes" })}>{t("settings.openThemes")}</Button></SettingRow>
        )}
        {!LITE && <SettingRow title={t("settings.animatedBackground")} desc={t("settings.animatedBackgroundDesc")}><Toggle label={t("settings.animatedBackground")} checked={prefs.animatedBackground} onChange={(v) => setPrefs({ animatedBackground: v })} /></SettingRow>}
        <SettingRow title={t("layout.sidebarPosition")}><Segmented label={t("layout.sidebarPosition")} value={prefs.sidebarPosition} onChange={(v) => setPrefs({ sidebarPosition: v })} options={[{ id: "left", label: t("layout.left") }, { id: "right", label: t("layout.right") }]} /></SettingRow>
        <SettingRow title={t("settings.compactSidebar")}><Toggle label={t("settings.compactSidebar")} checked={prefs.sidebarCollapsed} onChange={(v) => setPrefs({ sidebarCollapsed: v })} /></SettingRow>
        {!LITE && <SettingRow title={t("settings.dashboards")} desc={t("settings.dashboardsDesc")}><Button onClick={() => go({ name: "home" })}>{t("home.customize")}</Button></SettingRow>}
      </Card>
      {!LITE && <EffectsSettings />}
    </>
  );
}

function Notifications({ d, setD }: SP) {
  const t = useT();
  const kinds = ["download", "update", "backup", "crash", "automation", "content", "launcher"];
  return (
    <Card>
      {kinds.map((k) => (
        <SettingRow key={k} title={t(`settings.notify.${k}`)}><Toggle label={t(`settings.notify.${k}`)} checked={d.notifications[k] ?? true} onChange={(v) => setD({ ...d, notifications: { ...d.notifications, [k]: v } })} /></SettingRow>
      ))}
    </Card>
  );
}

function Shortcuts() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const [recording, setRecording] = useState<string | null>(null);
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") { setRecording(null); return; }
      const c = comboFromEvent(e);
      if (!c) return;
      const conflict = Object.entries(prefs.shortcuts).find(([k, v]) => v === c && k !== recording);
      const next = { ...prefs.shortcuts, [recording]: c };
      if (conflict) next[conflict[0]] = "";
      setPrefs({ shortcuts: next });
      setRecording(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, prefs.shortcuts, setPrefs]);
  return (
    <Card>
      {Object.keys(DEFAULT_SHORTCUTS).map((a) => (
        <SettingRow key={a} title={t(`shortcuts.${a}`)}>
          <button className="btn sm" style={{ minWidth: 150 }} onClick={() => setRecording(a)} aria-label={t("shortcuts.change", { action: t(`shortcuts.${a}`) })}>
            {recording === a ? t("shortcuts.press") : prefs.shortcuts[a] ? <kbd>{displayCombo(prefs.shortcuts[a])}</kbd> : <span className="faint">{t("shortcuts.none")}</span>}
          </button>
        </SettingRow>
      ))}
      <Button style={{ marginTop: 12 }} icon={<RotateCcw size={14} />} onClick={() => setPrefs({ shortcuts: { ...DEFAULT_SHORTCUTS } })}>{t("shortcuts.reset")}</Button>
    </Card>
  );
}

function AccessibilitySection() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  return (
    <Card>
      <SettingRow title={t("settings.reducedMotion")} desc={t("settings.reducedMotionDesc")}><Toggle label={t("settings.reducedMotion")} checked={prefs.reducedMotion} onChange={(v) => setPrefs({ reducedMotion: v })} /></SettingRow>
      <SettingRow title={t("layout.density")} desc={t("settings.densityDesc")}><Segmented label={t("layout.density")} value={prefs.density ?? "theme"} onChange={(v) => setPrefs({ density: v === "theme" ? null : (v as "compact") })} options={[{ id: "theme", label: t("layout.fromTheme") }, { id: "compact", label: t("themes.density.compact") }, { id: "comfortable", label: t("themes.density.comfortable") }, { id: "spacious", label: t("themes.density.spacious") }]} /></SettingRow>
      {!LITE && <SettingRow title={t("settings.fontSize")} desc={t("settings.fontSizeDesc")}><Button onClick={() => go({ name: "themes", edit: prefs.themeId })}>{t("settings.openThemeEditor")}</Button></SettingRow>}
      <div className="small muted">{t("settings.a11yNote")}</div>
    </Card>
  );
}

function DataSection() {
  const t = useT();
  const info = useApp((s) => s.info);
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const [versions, setVersions] = useState<InstalledVersionInfo[] | null>(null);
  const [backups, setBackups] = useState<string[]>([]);
  const [restore, setRestore] = useState<string | null>(null);
  const loadVersions = () => api.installedVersions().then(setVersions).catch(() => setVersions([]));
  useEffect(() => { void loadVersions(); void api.dbBackups().then(setBackups); }, []);
  const used = new Set(instances.flatMap((i) => [i.versionId ?? "", i.minecraft]));
  return (
    <>
    <Card>
      <div className="card-title"><h3>{t("settings.gameVersions")}</h3><Badge>{bytes((versions ?? []).reduce((a, v) => a + v.sizeBytes, 0))}</Badge></div>
      <div className="small muted" style={{ marginBottom: 8 }}>{t("settings.gameVersionsDesc")}</div>
      {(versions ?? []).map((v) => (
        <div key={v.id} className="row small" style={{ padding: "4px 0" }}>
          <span className="mono grow ellipsis">{v.id}</span>{v.inheritsFrom && <span className="faint">← {v.inheritsFrom}</span>}
          <span className="faint" style={{ width: 80, textAlign: "right" }}>{bytes(v.sizeBytes)}</span>
          {used.has(v.id) ? <Badge tone="primary">{t("settings.inUse")}</Badge> : <Button size="sm" variant="ghost" onClick={async () => { try { await api.removeVersion(v.id); await loadVersions(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); } }}>{t("common.remove")}</Button>}
        </div>
      ))}
    </Card>
    <Card>
      <div className="card-title"><h3>{t("settings.dbBackups")}</h3></div>
      <div className="small muted" style={{ marginBottom: 8 }}>{t("settings.dbBackupsDesc")}</div>
      {backups.length === 0 ? <div className="small faint">{t("tools.backups.none")}</div> : backups.map((b) => (
        <div key={b} className="row small"><span className="mono grow">{b}</span><Button size="sm" variant="ghost" onClick={() => setRestore(b)}>{t("worlds.restore")}</Button></div>
      ))}
      {restore && <Confirm title={t("settings.dbRestoreTitle")} body={t("settings.dbRestoreBody", { file: restore })} confirmLabel={t("worlds.restore")} onClose={() => setRestore(null)} onConfirm={() => api.dbRestore(restore)} />}
    </Card>
    <Card>
      <div className="kv small selectable">
        <span>{t("settings.version")}</span><span>Vesper {info?.version}</span>
        <span>{t("settings.dataDir")}</span><span className="mono">{info?.dataDir}</span>
        <span>{t("settings.platform")}</span><span>{info?.os} / {info?.arch}</span>
        <span>{t("settings.schema")}</span><span>v{info?.schemaVersion}</span>
        <span>{t("settings.secrets")}</span><span>{info?.secretBackend === "keychain" ? t("accounts.keychain") : t("accounts.fileStorage")}</span>
      </div>
      <div className="row wrap" style={{ marginTop: 14 }}>
        {(["data", "backups", "logs", "trash"] as const).map((k) => <Button key={k} size="sm" icon={<FolderOpen size={14} />} onClick={() => void api.openFolder(k)}>{t(`settings.open.${k}`)}</Button>)}
      </div>
      <div className="small muted" style={{ marginTop: 12 }}>{t("settings.dataNote")}</div>
    </Card>
    </>
  );
}

export function SocialLinks({ compact }: { compact?: boolean }) {
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      {SOCIALS.map((s) => (
        <button key={s.id} className="social" onClick={() => void openUrl(s.url)} aria-label={s.label} title={s.label}>
          <span className="social-icon" style={{ ["--icon" as string]: `url(/social/${s.id}.svg)` }} />
          {!compact && s.label}
        </button>
      ))}
    </div>
  );
}

function AboutSection() {
  const t = useT();
  const info = useApp((s) => s.info);
  const update = useApp((s) => s.launcherUpdate);
  const toast = useApp((s) => s.toast);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      const u = await api.launcherUpdateCheck();
      useApp.setState({ launcherUpdate: u });
      if (u.newer && u.latest) void useUpdate.getState().prepare(u.latest, true);
      if (!u.newer) toast({ level: "success", title: u.latest ? t("about.upToDate") : t("about.noReleases") });
    } catch (e) { toast({ level: "error", title: t("about.checkFailed"), body: errorMessage(e) }); }
    setChecking(false);
  };
  return (
    <>
      <Card>
        <div className="about-hero">
          <img className="logo" src="/logo.svg" alt="" />
          <div className="grow">
            <h2>Vesper <span className="muted" style={{ fontWeight: 500 }}>v{info?.version}</span></h2>
            <div className="muted">{t("about.tagline")}</div>
            <div className="row wrap" style={{ marginTop: 10 }}>
              <Button size="sm" icon={<Globe size={14} />} onClick={() => void openUrl(PROJECT.website)}>{t("about.website")}</Button>
              <Button size="sm" icon={<span className="social-icon" style={{ ["--icon" as string]: "url(/social/github.svg)" }} />} onClick={() => void openUrl(PROJECT.repo)}>{t("about.source")}</Button>
              <Button size="sm" icon={<Bug size={14} />} onClick={() => void openUrl(PROJECT.issues)}>{t("about.reportIssue")}</Button>
            </div>
          </div>
        </div>
      </Card>
      <Card>
        <div className="card-title"><Sparkles size={17} /><h3>{t("about.updates")}</h3>
          <Button size="sm" icon={<RefreshCcw size={14} />} loading={checking} onClick={check}>{t("about.checkNow")}</Button></div>
        {update?.newer ? (
          <div className="col">
            <Callout tone="success" title={t("about.available", { version: update.latest ?? "" })}>{update.publishedAt ? isoDate(update.publishedAt) : ""}</Callout>
            <UpdateAction />
            {update.notes && (
              <div className="release-notes">
                <div className="row between"><span className="small" style={{ fontWeight: 600 }}>{t("update.whatsNew")}</span>
                  <Button size="sm" variant="ghost" icon={<ExternalLink size={13} />} onClick={() => void openUrl(update.url)}>{t("about.releaseNotes")}</Button></div>
                <Markdown source={update.notes} />
              </div>
            )}
          </div>
        ) : (
          <div className="small muted">{update ? (update.latest ? t("about.currentLatest", { version: update.latest }) : t("about.noReleases")) : t("about.neverChecked")}</div>
        )}
        {info && (
          <div className="tiny faint" style={{ marginTop: 12 }}>
            {info.installer ? t("update.installedAs", { kind: t(`update.kind.${info.installer}`) }) : t(`update.footer.${info.selfUpdateBlocked ?? "unsupportedInstall"}`)}
          </div>
        )}
      </Card>
      <Card>
        <div className="card-title"><Heart size={17} color="var(--danger)" /><h3>{t("about.credits")}</h3></div>
        <div className="credit-card">
          <img className="avatar" src={AUTHOR.avatar} alt="" referrerPolicy="no-referrer" />
          <div className="col grow" style={{ gap: 6 }}>
            <div><div className="small muted">{t("about.createdBy")}</div><h2>{AUTHOR.name} <span className="small muted">@{AUTHOR.handle}</span></h2></div>
            <SocialLinks />
            <div><Button size="sm" variant="ghost" icon={<ExternalLink size={13} />} onClick={() => void openUrl(AUTHOR.links)}>{t("about.allLinks")}</Button></div>
          </div>
        </div>
      </Card>
      <Card>
        <div className="card-title"><h3>{t("about.thanks")}</h3></div>
        <div className="row wrap" style={{ gap: 6 }}>{ACKNOWLEDGEMENTS.map((a) => <Badge key={a}>{a}</Badge>)}</div>
        <div className="small muted" style={{ marginTop: 12 }}>{t("about.legal")}</div>
      </Card>
    </>
  );
}
