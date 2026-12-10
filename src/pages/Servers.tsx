import { useEffect, useMemo, useState } from "react";
import { Server as ServerIcon, Plus, RefreshCcw, Star, Play, Pencil, Trash2, Users, Activity, Copy, Signal } from "lucide-react";
import { useApp } from "../store/app";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Server, HistoryPoint } from "../lib/types";
import { relativeTime, dateTime } from "../lib/format";
import { writeText } from "../lib/clipboard";
import { Button, Card, Empty, IconButton, Modal, PageHeader, SearchInput, Field, Badge, Spinner, Toggle } from "../components/ui";

export default function Servers() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const [list, setList] = useState<Server[] | null>(null);
  const [q, setQ] = useState("");
  const [collection, setCollection] = useState("");
  const [editing, setEditing] = useState<Partial<Server> | null>(null);
  const [joining, setJoining] = useState<Server | null>(null);
  const [history, setHistory] = useState<{ s: Server; points: HistoryPoint[] } | null>(null);
  const [checking, setChecking] = useState<Set<string>>(new Set());
  const load = () => api.servers().then(setList).catch(() => setList([]));
  useEffect(() => { void load(); }, []);
  const check = async (s: Server) => {
    setChecking((c) => new Set(c).add(s.id));
    try { const u = await api.serverCheck(s.id); setList((l) => l?.map((x) => (x.id === s.id ? u : x)) ?? null); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
    setChecking((c) => { const n = new Set(c); n.delete(s.id); return n; });
  };
  const checkAll = () => list?.forEach((s) => void check(s));
  const collections = useMemo(() => Array.from(new Set((list ?? []).map((s) => s.collection).filter(Boolean))).sort(), [list]);
  const shown = (list ?? []).filter((s) => (!collection || s.collection === collection) && (!q || `${s.name} ${s.address} ${s.notes} ${s.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="page">
      <PageHeader title={t("nav.servers")} subtitle={t("servers.subtitle")} actions={<>
        <Button icon={<RefreshCcw size={15} />} onClick={checkAll} disabled={!list?.length}>{t("servers.checkAll")}</Button>
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing({ name: "", address: "", collection: collection, notes: "", tags: [], favorite: false })}>{t("servers.add")}</Button>
      </>} />
      <div className="row wrap" style={{ marginBottom: 14 }}>
        <SearchInput value={q} onChange={setQ} placeholder={t("servers.search")} />
        <div className="row wrap" style={{ gap: 6 }}>
          <button className={`chip ${!collection ? "active" : ""}`} onClick={() => setCollection("")}>{t("servers.allCollections")}</button>
          {collections.map((c) => <button key={c} className={`chip ${collection === c ? "active" : ""}`} onClick={() => setCollection(c)}>{c}</button>)}
        </div>
      </div>
      {list === null ? <Spinner /> : shown.length === 0 ? <Empty icon={<ServerIcon size={26} />} title={t("servers.empty")} body={t("servers.emptyBody")} /> : (
        <div className="grid auto">
          {shown.map((s) => {
            const st = s.lastStatus;
            return (
              <Card key={s.id} pad={false}>
                <div className="row" style={{ padding: 14, alignItems: "flex-start" }}>
                  <div className="thumb lg">{s.icon ? <img src={s.icon} alt="" /> : <ServerIcon size={26} />}</div>
                  <div className="grow">
                    <div className="row"><strong className="ellipsis">{s.name}</strong>{s.favorite && <Star size={14} fill="var(--accent)" color="var(--accent)" />}</div>
                    <div className="small mono faint ellipsis selectable">{s.address}</div>
                    <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                      {checking.has(s.id) ? <Spinner /> : st ? (st.online ? <><Badge tone="success"><Signal size={11} /> {st.latencyMs ?? "?"} ms</Badge><Badge><Users size={11} /> {st.playersOnline}/{st.playersMax}</Badge>{st.version && <Badge>{st.version}</Badge>}{st.modded && <Badge tone="warning">{st.modded}</Badge>}</> : <Badge tone="danger">{t("servers.offline")}</Badge>) : <Badge>{t("servers.unchecked")}</Badge>}
                      {s.collection && <Badge tone="primary">{s.collection}</Badge>}
                    </div>
                  </div>
                </div>
                {st?.online && st.motd && <div className="small muted clamp-2" style={{ padding: "0 14px 8px", whiteSpace: "pre-line" }}>{st.motd}</div>}
                {s.notes && <div className="tiny faint clamp-2" style={{ padding: "0 14px 8px" }}>{s.notes}</div>}
                <div className="row" style={{ padding: "8px 10px", borderTop: "1px solid var(--border)", gap: 2 }}>
                  <Button size="sm" variant="primary" icon={<Play size={13} />} onClick={() => setJoining(s)}>{t("servers.join")}</Button>
                  <IconButton size="sm" label={t("servers.ping")} icon={<RefreshCcw size={14} />} onClick={() => check(s)} />
                  <IconButton size="sm" label={t("servers.history")} icon={<Activity size={14} />} onClick={async () => setHistory({ s, points: await api.serverHistory(s.id) })} />
                  <IconButton size="sm" label={t("common.copy")} icon={<Copy size={14} />} onClick={() => void writeText(s.address)} />
                  <span className="grow tiny faint">{s.lastJoined ? t("servers.joinedAgo", { when: relativeTime(s.lastJoined) }) : ""}</span>
                  <IconButton size="sm" label={t("common.edit")} icon={<Pencil size={14} />} onClick={() => setEditing(s)} />
                  <IconButton size="sm" label={t("common.delete")} icon={<Trash2 size={14} />} onClick={async () => { await api.serverDelete(s.id); await load(); }} />
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {editing && <EditServer initial={editing} collections={collections} onClose={() => setEditing(null)} onSaved={load} />}
      {joining && (
        <Modal title={t("servers.joinTitle", { name: joining.name })} onClose={() => setJoining(null)}>
          <div className="small muted">{t("servers.chooseInstance")}</div>
          {instances.filter((i) => !i.archived).map((i) => (
            <div key={i.id} className="list-row clickable" onClick={async () => {
              setJoining(null);
              try { await api.serverAddToInstance(i.id, joining.id).catch(() => undefined); await api.serverJoin(joining.id, i.id); } catch (e) { toast({ level: "error", title: t("launch.failed"), body: errorMessage(e) }); }
            }}>
              <div className="grow"><strong>{i.name}</strong> <span className="small faint">{i.minecraft} · {i.loader}</span></div>
              {joining.lastStatus?.version && !joining.lastStatus.version.includes(i.minecraft) && <Badge tone="warning">{t("servers.versionMismatch")}</Badge>}
            </div>
          ))}
        </Modal>
      )}
      {history && (
        <Modal title={t("servers.historyTitle", { name: history.s.name })} onClose={() => setHistory(null)} size="wide">
          {history.points.length === 0 ? <div className="muted">{t("servers.noHistory")}</div> : (
            <>
              <div className="chart-bars" style={{ height: 120 }}>
                {history.points.slice(0, 60).reverse().map((p) => <div key={p.checkedAt} title={`${dateTime(p.checkedAt)}: ${p.online ? `${p.players} players, ${p.latencyMs} ms` : "offline"}`} style={{ height: `${p.online ? Math.max(6, Math.min(100, ((p.players ?? 0) / Math.max(1, ...history.points.map((x) => x.players ?? 0))) * 100)) : 4}%`, background: p.online ? undefined : "var(--danger)" }} />)}
              </div>
              <table className="table small"><thead><tr><th>{t("servers.checked")}</th><th>{t("servers.status")}</th><th>{t("servers.players")}</th><th>{t("servers.latency")}</th></tr></thead>
                <tbody>{history.points.slice(0, 30).map((p) => <tr key={p.checkedAt}><td>{dateTime(p.checkedAt)}</td><td>{p.online ? t("servers.online") : t("servers.offline")}</td><td>{p.players ?? "—"}</td><td>{p.latencyMs ?? "—"}</td></tr>)}</tbody></table>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

function EditServer({ initial, collections, onClose, onSaved }: { initial: Partial<Server>; collections: string[]; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [d, setD] = useState({ id: initial.id, name: initial.name ?? "", address: initial.address ?? "", collection: initial.collection ?? "", notes: initial.notes ?? "", tags: initial.tags ?? [], favorite: initial.favorite ?? false });
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={initial.id ? t("servers.edit") : t("servers.add")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!d.name.trim() || !d.address.trim()} onClick={async () => {
      setBusy(true);
      try { const s = await api.serverSave(d); onSaved(); onClose(); void api.serverCheck(s.id).then(onSaved); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
      setBusy(false);
    }}>{t("common.save")}</Button></>}>
      <div className="grid cols-2">
        <Field label={t("servers.name")}><input className="input" autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label={t("servers.address")}><input className="input mono" value={d.address} placeholder="play.example.com:25565" onChange={(e) => setD({ ...d, address: e.target.value })} /></Field>
        <Field label={t("servers.collection")}><input className="input" list="srv-collections" value={d.collection} onChange={(e) => setD({ ...d, collection: e.target.value })} /><datalist id="srv-collections">{collections.map((c) => <option key={c} value={c} />)}</datalist></Field>
        <Field label={t("instSettings.tags")}><input className="input" value={d.tags.join(", ")} onChange={(e) => setD({ ...d, tags: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} /></Field>
      </div>
      <Field label={t("servers.notes")} hint={t("servers.notesHint")}><textarea className="input" value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
      <div className="row"><Toggle label={t("library.favorite")} checked={d.favorite} onChange={(v) => setD({ ...d, favorite: v })} /> {t("library.favorite")}</div>
    </Modal>
  );
}
