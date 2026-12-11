import { useState } from "react";
import { UserCircle, LogIn, RefreshCcw, Trash2, CheckCircle2, XCircle, Activity, Crown, Info, WifiOff, Lock, UserPlus } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Account, AuthCheck } from "../lib/types";
import { relativeTime } from "../lib/format";
import { Button, Card, Empty, IconButton, PageHeader, Badge, Callout, Spinner, Confirm, Modal, Field } from "../components/ui";
import { AccountBadge, accountAvatar, hasLicensedAccount, isPlayerName } from "../components/AccountBits";

function OfflineDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = isPlayerName(name);
  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const a = await api.addOfflineAccount(name);
      await useApp.getState().refreshAccounts();
      toast({ level: "success", title: t("accounts.offlineAdded", { name: a.name }) });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };
  return (
    <Modal title={t("accounts.addOffline")} icon={<WifiOff size={20} />} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" disabled={!valid} loading={busy} onClick={submit}>{t("accounts.addOffline")}</Button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="col" style={{ gap: 12 }}>
        <Field label={t("accounts.playerName")} hint={t("accounts.playerNameHint")} error={name && !valid ? t("accounts.playerNameInvalid") : error}>
          <input className="input" autoFocus value={name} maxLength={16} onChange={(e) => setName(e.target.value.trim())} spellCheck={false} />
        </Field>
        <p className="small muted">{t("accounts.offlineExplain")}</p>
      </form>
    </Modal>
  );
}

function AccountCard({ a, onRemove }: { a: Account; onRemove: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const refresh = useApp((s) => s.refreshAccounts);
  const [busy, setBusy] = useState(false);
  return (
    <Card style={a.active ? { outline: "2px solid var(--primary)" } : undefined}>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <img className="thumb lg" src={accountAvatar(a, "body", 128)} alt="" referrerPolicy="no-referrer" style={{ objectFit: "contain", background: "var(--input-bg)" }} />
        <div className="grow">
          <strong className="ellipsis" style={{ display: "block" }} title={a.name}>{a.name}</strong>
          <div className="row wrap" style={{ gap: 4, marginTop: 4 }}><AccountBadge account={a} />{a.active && <Badge tone="primary">{t("accounts.active")}</Badge>}</div>
          <div className="tiny faint mono selectable" style={{ marginTop: 4 }}>{a.uuid}</div>
          <div className="tiny faint">{t("accounts.lastUsed", { when: relativeTime(a.lastUsed) })}</div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        {!a.active && <Button size="sm" variant="primary" onClick={async () => { await api.setActiveAccount(a.uuid); await refresh(); }}>{t("accounts.use")}</Button>}
        {a.kind === "msa" && (
          <Button size="sm" icon={<RefreshCcw size={13} />} loading={busy} onClick={async () => {
            setBusy(true);
            try { await api.refreshAccount(a.uuid); await refresh(); toast({ level: "success", title: t("accounts.refreshed") }); } catch (e) { toast({ level: "error", title: t("accounts.refreshFailed"), body: errorMessage(e) }); }
            setBusy(false);
          }}>{t("accounts.refresh")}</Button>
        )}
        <span className="grow" />
        <IconButton size="sm" label={a.kind === "offline" ? t("accounts.removeOffline") : t("accounts.remove")} icon={<Trash2 size={14} />} onClick={onRemove} />
      </div>
    </Card>
  );
}

export default function Accounts() {
  const t = useT();
  const accounts = useApp((s) => s.accounts);
  const settings = useApp((s) => s.settings);
  const set = useApp((s) => s.set);
  const [diag, setDiag] = useState<AuthCheck[] | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);
  const [offlineOpen, setOfflineOpen] = useState(false);
  const refresh = useApp((s) => s.refreshAccounts);
  const premium = accounts.filter((a) => a.kind === "msa");
  const offline = accounts.filter((a) => a.kind === "offline");
  const unlocked = hasLicensedAccount(accounts);
  return (
    <div className="page">
      <PageHeader title={t("nav.accounts")} subtitle={t("accounts.subtitle")} actions={<>
        <Button icon={<Activity size={15} />} loading={diagBusy} onClick={async () => { setDiagBusy(true); setDiag(await api.authDiagnostics()); setDiagBusy(false); }}>{t("accounts.diagnostics")}</Button>
        <Button variant="primary" icon={<LogIn size={15} />} onClick={() => set({ loginOpen: true })}>{t("accounts.add")}</Button>
      </>} />
      {!settings?.msaClientId && <Callout tone="warning" title={t("accounts.notConfiguredTitle")}>{t("accounts.notConfiguredBody")} <a href="#" onClick={(e) => { e.preventDefault(); go({ name: "settings", section: "accounts" }); }}>{t("accounts.openSettings")}</a></Callout>}

      <div className="section-title row" style={{ marginTop: 18 }}><Crown size={16} /><h2>{t("accounts.premiumTitle")}</h2></div>
      <p className="small muted" style={{ margin: "4px 0 12px" }}>{t("accounts.premiumBody")}</p>
      {premium.length === 0 ? <Empty icon={<UserCircle size={26} />} title={t("accounts.none")} body={t("accounts.noneBody")} action={<Button variant="primary" onClick={() => set({ loginOpen: true })}>{t("accounts.signInMicrosoft")}</Button>} /> : (
        <div className="grid auto">{premium.map((a) => <AccountCard key={a.uuid} a={a} onRemove={() => setRemoving(a)} />)}</div>
      )}

      <div className="section-title row" style={{ marginTop: 26 }}><WifiOff size={16} /><h2 className="grow">{t("accounts.offlineTitle")}</h2>
        <Button size="sm" icon={unlocked ? <UserPlus size={14} /> : <Lock size={14} />} disabled={!unlocked} onClick={() => setOfflineOpen(true)}>{t("accounts.addOffline")}</Button>
      </div>
      <p className="small muted" style={{ margin: "4px 0 12px" }}>{t("accounts.offlineBody")}</p>
      {!unlocked && <Callout tone="info" title={t("accounts.offlineLockedTitle")}>{t("accounts.offlineLockedBody")}</Callout>}
      {offline.length > 0 && <div className="grid auto" style={{ marginTop: 12 }}>{offline.map((a) => <AccountCard key={a.uuid} a={a} onRemove={() => setRemoving(a)} />)}</div>}

      {diag && (
        <Card style={{ marginTop: 16 }}>
          <div className="card-title"><Activity size={17} /><h3>{t("accounts.diagnostics")}</h3></div>
          {diag.length === 0 ? <Spinner /> : diag.map((c) => <div key={c.name} className="row small" style={{ padding: "4px 0" }}>{c.ok ? <CheckCircle2 size={16} color="var(--success)" /> : <XCircle size={16} color="var(--danger)" />}<strong style={{ width: 200 }}>{c.name}</strong><span className="muted">{c.detail}</span></div>)}
        </Card>
      )}
      <Card style={{ marginTop: 16 }}>
        <div className="row small muted" style={{ alignItems: "flex-start" }}><Info size={16} /><div>{t("accounts.legal")}</div></div>
      </Card>
      {offlineOpen && <OfflineDialog onClose={() => setOfflineOpen(false)} />}
      {removing && <Confirm danger
        title={removing.kind === "offline" ? t("accounts.removeOfflineTitle") : t("accounts.removeTitle")}
        body={removing.kind === "offline" ? t("accounts.removeOfflineBody") : t("accounts.removeBody")}
        confirmLabel={removing.kind === "offline" ? t("accounts.removeOffline") : t("accounts.remove")}
        onClose={() => setRemoving(null)} onConfirm={async () => { await api.removeAccount(removing.uuid); await refresh(); }} />}
    </div>
  );
}
