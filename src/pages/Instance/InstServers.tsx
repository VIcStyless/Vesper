import { useEffect, useState } from "react";
import { Server as ServerIcon, Plus, Trash2, Play, Signal, Download, Save, ArrowUp, ArrowDown } from "lucide-react";
import { useApp } from "../../store/app";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, DatServer, ServerStatus } from "../../lib/types";
import { Button, Card, Empty, IconButton, Spinner, Callout, Badge } from "../../components/ui";

export default function InstServers({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const running = useApp((s) => !!s.running[inst.id]);
  const [list, setList] = useState<DatServer[] | null>(null);
  const [status, setStatus] = useState<Record<string, ServerStatus | "loading">>({});
  const [dirty, setDirty] = useState(false);
  const load = () => api.serverDat(inst.id).then((l) => { setList(l); setDirty(false); }).catch(() => setList([]));
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inst.id]);
  const ping = async (ip: string) => {
    setStatus((s) => ({ ...s, [ip]: "loading" }));
    const st = await api.serverPing(ip);
    setStatus((s) => ({ ...s, [ip]: st }));
  };
  useEffect(() => { list?.slice(0, 12).forEach((s) => s.ip && void ping(s.ip)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [list?.length]);
  const update = (i: number, patch: Partial<DatServer>) => { if (!list) return; const n = [...list]; n[i] = { ...n[i], ...patch }; setList(n); setDirty(true); };
  const move = (i: number, d: number) => { if (!list) return; const n = [...list]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); setList(n); setDirty(true); };
  return (
    <div className="col" style={{ gap: 14 }}>
      <Callout tone="info">{t("instServers.hint")}</Callout>
      {running && <Callout tone="warning">{t("instServers.runningWarning")}</Callout>}
      <div className="row">
        <Button icon={<Plus size={15} />} onClick={() => { setList([...(list ?? []), { name: t("instServers.newServer"), ip: "", icon: null, hidden: false }]); setDirty(true); }}>{t("instServers.add")}</Button>
        <Button icon={<Download size={15} />} onClick={async () => { const n = await api.serverImportFromInstance(inst.id, inst.name); toast({ level: "success", title: t("instServers.imported", { count: n }) }); }}>{t("instServers.toLibrary")}</Button>
        <span className="grow" />
        <Button variant="primary" icon={<Save size={15} />} disabled={!dirty || running} onClick={async () => {
          try { await api.serverDatSave(inst.id, (list ?? []).filter((s) => s.ip.trim())); toast({ level: "success", title: t("instServers.saved") }); await load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
        }}>{t("common.save")}</Button>
      </div>
      {list === null ? <Spinner /> : list.length === 0 ? <Empty icon={<ServerIcon size={26} />} title={t("instServers.empty")} /> : (
        <Card pad={false}>
          {list.map((s, i) => {
            const st = status[s.ip];
            return (
              <div key={i} className="list-row">
                <div className="thumb">{(st && st !== "loading" && st.favicon) || s.icon ? <img src={(st && st !== "loading" && st.favicon) || s.icon || ""} alt="" /> : <ServerIcon size={18} />}</div>
                <input className="input" style={{ width: 200 }} value={s.name} aria-label={t("servers.name")} onChange={(e) => update(i, { name: e.target.value })} />
                <input className="input mono" style={{ width: 230 }} value={s.ip} aria-label={t("servers.address")} placeholder="play.example.com" onChange={(e) => update(i, { ip: e.target.value })} />
                <div className="grow small">
                  {st === "loading" ? <Spinner /> : st ? (st.online ? <span className="row"><Badge tone="success">{st.latencyMs ?? "?"} ms</Badge><span className="faint">{st.playersOnline}/{st.playersMax} · {st.version}</span></span> : <Badge tone="danger">{t("servers.offline")}</Badge>) : null}
                </div>
                <IconButton size="sm" label={t("servers.ping")} icon={<Signal size={14} />} onClick={() => ping(s.ip)} disabled={!s.ip} />
                <IconButton size="sm" label={t("servers.join")} icon={<Play size={14} />} disabled={!s.ip || running} onClick={() => void useApp.getState().launch(inst.id, { server: s.ip })} />
                <IconButton size="sm" label={t("common.moveUp")} icon={<ArrowUp size={14} />} disabled={i === 0} onClick={() => move(i, -1)} />
                <IconButton size="sm" label={t("common.moveDown")} icon={<ArrowDown size={14} />} disabled={i === list.length - 1} onClick={() => move(i, 1)} />
                <IconButton size="sm" label={t("common.remove")} icon={<Trash2 size={14} />} onClick={() => { setList(list.filter((_, j) => j !== i)); setDirty(true); }} />
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
