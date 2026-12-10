import { useEffect, useState } from "react";
import { Workflow, Plus, Play, Trash2, Pencil, Zap, Filter, ListChecks, History, Sparkles } from "lucide-react";
import { useApp } from "../store/app";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Automation as A, AutomationRun, AutomationAction, AutomationCondition } from "../lib/types";
import { dateTime, relativeTime } from "../lib/format";
import { Button, Card, Empty, IconButton, Modal, PageHeader, Toggle, Field, Badge, Tabs } from "../components/ui";

const TRIGGERS = ["beforeLaunch", "exited", "crashed", "beforeUpdate", "launcherStarted", "schedule"];
const ACTIONS = ["snapshot", "notify", "checkUpdates", "analyze", "organizeScreenshots", "cleanupScan", "launch", "checkMinecraft", "identifyContent"];
const CONDITIONS = ["instance", "loader", "tag", "group", "minecraft"];
const ACTION_PARAMS: Record<string, string[]> = { snapshot: ["label", "instance", "worlds"], notify: ["title", "body"], checkUpdates: ["instance"], analyze: ["instance"], organizeScreenshots: ["instance"], launch: ["instance"], identifyContent: ["instance"], cleanupScan: [], checkMinecraft: [] };

export default function Automation() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<A[]>([]);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [templates, setTemplates] = useState<A[]>([]);
  const [editing, setEditing] = useState<A | null>(null);
  const [tab, setTab] = useState<"rules" | "history">("rules");
  const load = () => { void api.automations().then(setList); void api.automationHistory().then(setRuns); };
  useEffect(() => { load(); void api.automationTemplates().then(setTemplates); }, []);
  const blank: A = { id: "", name: "", enabled: true, trigger: { kind: "beforeLaunch", intervalMinutes: null }, conditions: [], actions: [{ kind: "snapshot", params: {} }], createdAt: 0, lastRunAt: null };
  return (
    <div className="page">
      <PageHeader title={t("nav.automation")} subtitle={t("automation.subtitle")} actions={<Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing(blank)}>{t("automation.new")}</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "rules", label: t("automation.rules"), icon: <Workflow size={15} />, count: list.length }, { id: "history", label: t("automation.history"), icon: <History size={15} /> }]} />
      {tab === "rules" ? (
        <>
          {list.length === 0 ? <Empty icon={<Workflow size={26} />} title={t("automation.empty")} body={t("automation.emptyBody")} /> : (
            <div className="col">
              {list.map((a) => (
                <Card key={a.id}>
                  <div className="row">
                    <Toggle label={t("automation.enabled")} checked={a.enabled} onChange={async (v) => { await api.automationSave({ ...a, enabled: v }); load(); }} />
                    <div className="grow">
                      <strong>{a.name}</strong>
                      <div className="row wrap small" style={{ gap: 6, marginTop: 4 }}>
                        <Badge tone="primary"><Zap size={11} /> {t(`automation.trigger.${a.trigger.kind}`)}{a.trigger.kind === "schedule" ? ` · ${t("automation.everyMinutes", { count: a.trigger.intervalMinutes ?? 60 })}` : ""}</Badge>
                        {a.conditions.map((c, i) => <Badge key={i}><Filter size={11} /> {c.negate ? "≠" : ""}{t(`automation.condition.${c.kind}`)}: {c.value}</Badge>)}
                        {a.actions.map((x, i) => <Badge key={i} tone="success"><ListChecks size={11} /> {t(`automation.action.${x.kind}`)}</Badge>)}
                      </div>
                      <div className="tiny faint" style={{ marginTop: 4 }}>{a.lastRunAt ? t("automation.lastRun", { when: relativeTime(a.lastRunAt) }) : t("automation.neverRun")}</div>
                    </div>
                    <IconButton label={t("automation.runNow")} icon={<Play size={15} />} onClick={async () => {
                      try { const [ok, msg] = await api.automationRun(a.id); toast({ level: ok ? "success" : "error", title: a.name, body: msg }); load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
                    }} />
                    <IconButton label={t("common.edit")} icon={<Pencil size={15} />} onClick={() => setEditing(a)} />
                    <IconButton label={t("common.delete")} icon={<Trash2 size={15} />} onClick={async () => { await api.automationDelete(a.id); load(); }} />
                  </div>
                </Card>
              ))}
            </div>
          )}
          <div className="section">
            <h2 className="section-title"><Sparkles size={18} /> {t("automation.templates")}</h2>
            <div className="grid auto">
              {templates.map((tp, i) => (
                <Card key={i} onClick={() => setEditing({ ...tp, name: t(`automation.template.${i}`) })}>
                  <strong>{t(`automation.template.${i}`)}</strong>
                  <div className="small muted">{t(`automation.trigger.${tp.trigger.kind}`)} → {tp.actions.map((x) => t(`automation.action.${x.kind}`)).join(", ")}</div>
                </Card>
              ))}
            </div>
          </div>
        </>
      ) : (
        <Card pad={false}>
          {runs.length === 0 ? <Empty icon={<History size={26} />} title={t("automation.noRuns")} /> : (
            <table className="table small"><thead><tr><th>{t("automation.when")}</th><th>{t("automation.rule")}</th><th>{t("automation.triggerCol")}</th><th>{t("automation.result")}</th></tr></thead>
              <tbody>{runs.map((r, i) => <tr key={i}><td>{dateTime(r.ranAt)}</td><td>{list.find((a) => a.id === r.automationId)?.name ?? r.automationId.slice(0, 8)}</td><td>{t(`automation.trigger.${r.trigger}`)}</td><td><Badge tone={r.ok ? "success" : "danger"}>{r.ok ? t("automation.ok") : t("automation.failed")}</Badge> <span className="muted">{r.message}</span></td></tr>)}</tbody></table>
          )}
        </Card>
      )}
      {editing && <Editor initial={editing} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function Editor({ initial, onClose, onSaved }: { initial: A; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const [a, setA] = useState<A>(initial);
  const [busy, setBusy] = useState(false);
  const setAction = (i: number, x: AutomationAction) => setA({ ...a, actions: a.actions.map((y, j) => (j === i ? x : y)) });
  const setCond = (i: number, x: AutomationCondition) => setA({ ...a, conditions: a.conditions.map((y, j) => (j === i ? x : y)) });
  const step = (n: number, title: string, icon: React.ReactNode, body: React.ReactNode) => (
    <div className="row" style={{ alignItems: "flex-start", gap: 14 }}>
      <div className="col" style={{ alignItems: "center", gap: 4 }}><div className="thumb" style={{ background: "color-mix(in srgb, var(--primary) 18%, transparent)", color: "var(--primary)" }}>{icon}</div>{n < 3 && <div style={{ width: 2, flex: 1, minHeight: 20, background: "var(--border)" }} />}</div>
      <div className="grow col" style={{ paddingBottom: 12 }}><strong>{title}</strong>{body}</div>
    </div>
  );
  return (
    <Modal title={initial.id ? t("automation.edit") : t("automation.new")} onClose={onClose} size="wide" icon={<Workflow size={20} />}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!a.name.trim()} onClick={async () => {
        setBusy(true);
        try { await api.automationSave(a); onSaved(); onClose(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
        setBusy(false);
      }}>{t("common.save")}</Button></>}>
      <Field label={t("automation.name")}><input className="input" autoFocus value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} /></Field>
      {step(1, t("automation.when"), <Zap size={18} />, (
        <div className="row wrap">
          <select className="select" style={{ width: 260 }} value={a.trigger.kind} onChange={(e) => setA({ ...a, trigger: { kind: e.target.value, intervalMinutes: e.target.value === "schedule" ? a.trigger.intervalMinutes ?? 60 : null } })}>
            {TRIGGERS.map((x) => <option key={x} value={x}>{t(`automation.trigger.${x}`)}</option>)}
          </select>
          {a.trigger.kind === "schedule" && <><span className="small muted">{t("automation.every")}</span><input className="input" type="number" min={5} style={{ width: 100 }} value={a.trigger.intervalMinutes ?? 60} onChange={(e) => setA({ ...a, trigger: { ...a.trigger, intervalMinutes: Number(e.target.value) } })} /><span className="small muted">{t("automation.minutes")}</span></>}
        </div>
      ))}
      {step(2, t("automation.if"), <Filter size={18} />, (
        <div className="col">
          {a.conditions.length === 0 && <span className="small muted">{t("automation.always")}</span>}
          {a.conditions.map((c, i) => (
            <div key={i} className="row">
              <select className="select" style={{ width: 160 }} value={c.kind} onChange={(e) => setCond(i, { ...c, kind: e.target.value })}>{CONDITIONS.map((x) => <option key={x} value={x}>{t(`automation.condition.${x}`)}</option>)}</select>
              <select className="select" style={{ width: 90 }} value={c.negate ? "ne" : "eq"} onChange={(e) => setCond(i, { ...c, negate: e.target.value === "ne" })}><option value="eq">{t("automation.is")}</option><option value="ne">{t("automation.isNot")}</option></select>
              {c.kind === "instance" ? (
                <select className="select" value={c.value} onChange={(e) => setCond(i, { ...c, value: e.target.value })}><option value="" />{instances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              ) : c.kind === "loader" ? (
                <select className="select" value={c.value} onChange={(e) => setCond(i, { ...c, value: e.target.value })}><option value="" />{["vanilla", "fabric", "quilt", "forge", "neoforge"].map((x) => <option key={x} value={x}>{t(`loader.${x}`)}</option>)}</select>
              ) : <input className="input" value={c.value} onChange={(e) => setCond(i, { ...c, value: e.target.value })} />}
              <IconButton label={t("common.remove")} icon={<Trash2 size={14} />} onClick={() => setA({ ...a, conditions: a.conditions.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setA({ ...a, conditions: [...a.conditions, { kind: "instance", value: "", negate: false }] })}>{t("automation.addCondition")}</Button>
        </div>
      ))}
      {step(3, t("automation.then"), <ListChecks size={18} />, (
        <div className="col">
          {a.actions.map((x, i) => (
            <Card key={i}>
              <div className="row">
                <span className="badge">{i + 1}</span>
                <select className="select" style={{ width: 280 }} value={x.kind} onChange={(e) => setAction(i, { kind: e.target.value, params: {} })}>{ACTIONS.map((k) => <option key={k} value={k}>{t(`automation.action.${k}`)}</option>)}</select>
                <span className="grow" />
                <IconButton label={t("common.remove")} icon={<Trash2 size={14} />} onClick={() => setA({ ...a, actions: a.actions.filter((_, j) => j !== i) })} />
              </div>
              <div className="grid cols-2" style={{ marginTop: 8 }}>
                {(ACTION_PARAMS[x.kind] ?? []).map((p) => (
                  <Field key={p} label={t(`automation.param.${p}`)}>
                    {p === "instance" ? (
                      <select className="select" value={x.params[p] ?? ""} onChange={(e) => setAction(i, { ...x, params: { ...x.params, [p]: e.target.value } })}><option value="">{t("automation.triggeringInstance")}</option>{instances.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select>
                    ) : p === "worlds" ? (
                      <select className="select" value={x.params[p] ?? "false"} onChange={(e) => setAction(i, { ...x, params: { ...x.params, [p]: e.target.value } })}><option value="false">{t("common.no")}</option><option value="true">{t("common.yes")}</option></select>
                    ) : <input className="input" value={x.params[p] ?? ""} onChange={(e) => setAction(i, { ...x, params: { ...x.params, [p]: e.target.value } })} />}
                  </Field>
                ))}
              </div>
            </Card>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setA({ ...a, actions: [...a.actions, { kind: "notify", params: {} }] })}>{t("automation.addAction")}</Button>
          {a.actions.some((x) => x.kind === "launch") && !["launcherStarted", "schedule"].includes(a.trigger.kind) && <div className="error-text">{t("automation.launchRestriction")}</div>}
        </div>
      ))}
    </Modal>
  );
}
