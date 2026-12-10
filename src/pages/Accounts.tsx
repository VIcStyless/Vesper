import { useState } from "react";
import { UserCircle, LogIn, RefreshCcw, Trash2, CheckCircle2, XCircle, Activity, Crown, Info } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { AuthCheck } from "../lib/types";
import { relativeTime } from "../lib/format";
import { Button, Card, Empty, IconButton, PageHeader, Badge, Callout, Spinner, Confirm } from "../components/ui";

export default function Accounts() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const accounts = useApp((s) => s.accounts);
  const settings = useApp((s) => s.settings);
  const set = useApp((s) => s.set);
  const [diag, setDiag] = useState<AuthCheck[] | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const refresh = useApp((s) => s.refreshAccounts);
  return (
    <div className="page">
      <PageHeader title={t("nav.accounts")} subtitle={t("accounts.subtitle")} actions={<>
        <Button icon={<Activity size={15} />} loading={diagBusy} onClick={async () => { setDiagBusy(true); setDiag(await api.authDiagnostics()); setDiagBusy(false); }}>{t("accounts.diagnostics")}</Button>
        <Button variant="primary" icon={<LogIn size={15} />} onClick={() => set({ loginOpen: true })}>{t("accounts.add")}</Button>
      </>} />
      {!settings?.msaClientId && <Callout tone="warning" title={t("accounts.notConfiguredTitle")}>{t("accounts.notConfiguredBody")} <a href="#" onClick={(e) => { e.preventDefault(); go({ name: "settings", section: "accounts" }); }}>{t("accounts.openSettings")}</a></Callout>}
      <div style={{ height: 14 }} />
      {accounts.length === 0 ? <Empty icon={<UserCircle size={26} />} title={t("accounts.none")} body={t("accounts.noneBody")} action={<Button variant="primary" onClick={() => set({ loginOpen: true })}>{t("accounts.signInMicrosoft")}</Button>} /> : (
        <div className="grid auto">
          {accounts.map((a) => (
            <Card key={a.uuid} style={a.active ? { outline: "2px solid var(--primary)" } : undefined}>
              <div className="row" style={{ alignItems: "flex-start" }}>
                <img className="thumb lg" src={`https://mc-heads.net/body/${a.uuid.startsWith("demo-") ? "MHF_Steve" : a.uuid}/128`} alt="" referrerPolicy="no-referrer" style={{ objectFit: "contain", background: "var(--input-bg)" }} />
                <div className="grow">
                  <div className="row"><strong className="ellipsis">{a.name}</strong>{a.active && <Badge tone="primary">{t("accounts.active")}</Badge>}</div>
                  <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>{a.ownsGame ? <Badge tone="success"><Crown size={11} /> {t("accounts.licensed")}</Badge> : <Badge tone="warning">{t("accounts.demoOnly")}</Badge>}</div>
                  <div className="tiny faint mono selectable" style={{ marginTop: 4 }}>{a.uuid}</div>
                  <div className="tiny faint">{t("accounts.lastUsed", { when: relativeTime(a.lastUsed) })}</div>
                </div>
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                {!a.active && <Button size="sm" variant="primary" onClick={async () => { await api.setActiveAccount(a.uuid); await refresh(); }}>{t("accounts.use")}</Button>}
                <Button size="sm" icon={<RefreshCcw size={13} />} loading={busy === a.uuid} onClick={async () => {
                  setBusy(a.uuid);
                  try { await api.refreshAccount(a.uuid); await refresh(); toast({ level: "success", title: t("accounts.refreshed") }); } catch (e) { toast({ level: "error", title: t("accounts.refreshFailed"), body: errorMessage(e) }); }
                  setBusy(null);
                }}>{t("accounts.refresh")}</Button>
                <span className="grow" />
                <IconButton size="sm" label={t("accounts.remove")} icon={<Trash2 size={14} />} onClick={() => setRemoving(a.uuid)} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {diag && (
        <Card style={{ marginTop: 16 }}>
          <div className="card-title"><Activity size={17} /><h3>{t("accounts.diagnostics")}</h3></div>
          {diag.length === 0 ? <Spinner /> : diag.map((c) => <div key={c.name} className="row small" style={{ padding: "4px 0" }}>{c.ok ? <CheckCircle2 size={16} color="var(--success)" /> : <XCircle size={16} color="var(--danger)" />}<strong style={{ width: 200 }}>{c.name}</strong><span className="muted">{c.detail}</span></div>)}
        </Card>
      )}
      <Card style={{ marginTop: 16 }}>
        <div className="row small muted" style={{ alignItems: "flex-start" }}><Info size={16} /><div>{t("accounts.legal")}</div></div>
      </Card>
      {removing && <Confirm danger title={t("accounts.removeTitle")} body={t("accounts.removeBody")} confirmLabel={t("accounts.remove")} onClose={() => setRemoving(null)} onConfirm={async () => { await api.removeAccount(removing); await refresh(); }} />}
    </div>
  );
}
