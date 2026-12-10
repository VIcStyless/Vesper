import { useEffect, useMemo, useState } from "react";
import { open as openDialog, save } from "@tauri-apps/plugin-dialog";
import { Globe, Archive, Copy, Pencil, Trash2, FileDown, FileUp, ArrowRightLeft, History, Play, Skull, Eye } from "lucide-react";
import { useApp } from "../../store/app";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, WorldInfo, WorldBackup } from "../../lib/types";
import { bytes, duration, relativeTime, dateTime } from "../../lib/format";
import { Button, Card, Empty, IconButton, SearchInput, Spinner, Prompt, Confirm, Modal, Badge, Field } from "../../components/ui";

export default function Worlds({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const [list, setList] = useState<WorldInfo[] | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"played" | "name" | "size">("played");
  const [mode, setMode] = useState("all");
  const [rename, setRename] = useState<WorldInfo | null>(null);
  const [del, setDel] = useState<WorldInfo | null>(null);
  const [transfer, setTransfer] = useState<WorldInfo | null>(null);
  const [backups, setBackups] = useState<WorldBackup[] | null>(null);
  const [details, setDetails] = useState<WorldInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api.worlds(inst.id).then(setList).catch((e) => { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); setList([]); });
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inst.id]);
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); toast({ level: "success", title: ok }); await load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
    setBusy(null);
  };
  const shown = useMemo(() => {
    const ql = q.toLowerCase();
    const l = (list ?? []).filter((w) => (mode === "all" || w.gameMode === mode || (mode === "hardcore" && w.hardcore)) && (!ql || `${w.name} ${w.folder}`.toLowerCase().includes(ql)));
    return l.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "size" ? b.size - a.size : (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
  }, [list, q, sort, mode]);
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row wrap">
        <SearchInput value={q} onChange={setQ} placeholder={t("worlds.search")} />
        <select className="select" style={{ width: 150 }} value={mode} onChange={(e) => setMode(e.target.value)} aria-label={t("worlds.gameMode")}>
          {["all", "survival", "creative", "adventure", "spectator", "hardcore"].map((m) => <option key={m} value={m}>{t(`worlds.mode.${m}`)}</option>)}
        </select>
        <select className="select" style={{ width: 150 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t("library.sort")}>
          <option value="played">{t("library.sort.lastPlayed")}</option><option value="name">{t("library.sort.name")}</option><option value="size">{t("worlds.sortSize")}</option>
        </select>
        <Button icon={<FileUp size={15} />} onClick={async () => {
          const f = await openDialog({ filters: [{ name: "World", extensions: ["zip"] }] });
          if (typeof f === "string") await act("import", () => api.worldImport(inst.id, f), t("worlds.imported"));
        }}>{t("worlds.import")}</Button>
        <Button icon={<History size={15} />} onClick={async () => setBackups(await api.worldBackups(inst.id))}>{t("worlds.backups")}</Button>
      </div>
      {list === null ? <Spinner /> : shown.length === 0 ? <Empty icon={<Globe size={26} />} title={t("worlds.none")} body={t("worlds.noneBody")} /> : (
        <div className="grid auto">
          {shown.map((w) => (
            <Card key={w.folder} pad={false} style={{ overflow: "hidden" }}>
              <div className="row" style={{ padding: 14, alignItems: "flex-start" }}>
                <div className="thumb lg">{w.icon ? <img src={w.icon} alt="" /> : <Globe size={26} />}</div>
                <div className="grow">
                  <div className="ellipsis" style={{ fontWeight: 650 }}>{w.name}</div>
                  <div className="tiny faint ellipsis">{w.folder}</div>
                  <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                    {w.gameMode && <Badge>{t(`worlds.mode.${w.gameMode}`)}</Badge>}
                    {w.hardcore && <Badge tone="danger"><Skull size={11} /> {t("worlds.mode.hardcore")}</Badge>}
                    {w.version && <Badge>{w.version}</Badge>}
                  </div>
                </div>
              </div>
              <div className="row small faint" style={{ padding: "0 14px 10px" }}>
                <span>{relativeTime(w.lastPlayed)}</span>·<span>{bytes(w.size)}</span>{w.playtimeSecs ? <>·<span>{duration(w.playtimeSecs)}</span></> : null}
              </div>
              <div className="row" style={{ padding: "8px 10px", borderTop: "1px solid var(--border)", gap: 2 }}>
                <IconButton size="sm" label={t("worlds.quickPlay")} icon={<Play size={14} />} onClick={() => void useApp.getState().launch(inst.id, { world: w.folder })} />
                <IconButton size="sm" label={t("worlds.details")} icon={<Eye size={14} />} onClick={() => setDetails(w)} />
                <IconButton size="sm" label={t("worlds.backup")} icon={busy === `b-${w.folder}` ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Archive size={14} />} onClick={() => act(`b-${w.folder}`, () => api.worldBackup(inst.id, w.folder), t("worlds.backedUp"))} />
                <IconButton size="sm" label={t("worlds.rename")} icon={<Pencil size={14} />} onClick={() => setRename(w)} />
                <IconButton size="sm" label={t("worlds.duplicate")} icon={<Copy size={14} />} onClick={() => act(`d-${w.folder}`, () => api.worldDuplicate(inst.id, w.folder), t("worlds.duplicated"))} />
                <IconButton size="sm" label={t("worlds.export")} icon={<FileDown size={14} />} onClick={async () => {
                  const dest = await save({ defaultPath: `${w.folder}.zip`, filters: [{ name: "World", extensions: ["zip"] }] });
                  if (dest) await act(`e-${w.folder}`, () => api.worldExport(inst.id, w.folder, dest), t("worlds.exported"));
                }} />
                <IconButton size="sm" label={t("worlds.transfer")} icon={<ArrowRightLeft size={14} />} onClick={() => setTransfer(w)} />
                <span className="grow" />
                <IconButton size="sm" label={t("common.delete")} icon={<Trash2 size={14} />} onClick={() => setDel(w)} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {rename && <Prompt title={t("worlds.rename")} label={t("worlds.name")} initial={rename.name} confirmLabel={t("common.save")} onClose={() => setRename(null)} onSubmit={(n) => act("r", () => api.worldRename(inst.id, rename.folder, n), t("worlds.renamed"))} />}
      {del && <Confirm danger title={t("worlds.deleteTitle", { name: del.name })} body={t("worlds.deleteBody")} confirmLabel={t("common.delete")} onClose={() => setDel(null)} onConfirm={() => act("x", () => api.worldDelete(inst.id, del.folder), t("worlds.deleted"))} />}
      {transfer && <TransferDialog inst={inst} world={transfer} instances={instances.filter((i) => i.id !== inst.id)} onClose={() => setTransfer(null)} onDone={load} />}
      {backups && (
        <Modal title={t("worlds.backups")} onClose={() => setBackups(null)} size="wide" icon={<History size={20} />}>
          {backups.length === 0 ? <div className="muted">{t("worlds.noBackups")}</div> : backups.map((b) => (
            <div key={b.file} className="list-row">
              <div className="grow"><strong>{b.folder}</strong><div className="tiny faint">{dateTime(b.createdAt)} · {bytes(b.size)}</div></div>
              <Button size="sm" onClick={() => act(`rs-${b.file}`, () => api.worldRestore(inst.id, b.file), t("worlds.restored"))}>{t("worlds.restore")}</Button>
            </div>
          ))}
        </Modal>
      )}
      {details && (
        <Modal title={details.name} onClose={() => setDetails(null)} icon={<Globe size={20} />}>
          <div className="kv small selectable">
            <span>{t("worlds.folder")}</span><span>{details.folder}</span>
            <span>{t("worlds.version")}</span><span>{details.version ?? "—"}</span>
            <span>{t("worlds.gameMode")}</span><span>{details.gameMode ? t(`worlds.mode.${details.gameMode}`) : "—"}</span>
            <span>{t("worlds.cheats")}</span><span>{details.cheats ? t("common.yes") : t("common.no")}</span>
            <span>{t("worlds.seed")}</span><span className="mono">{details.seed ?? "—"}</span>
            <span>{t("worlds.lastPlayed")}</span><span>{dateTime(details.lastPlayed)}</span>
            <span>{t("worlds.playtime")}</span><span>{details.playtimeSecs ? duration(details.playtimeSecs) : t("worlds.unknown")}</span>
            <span>{t("worlds.size")}</span><span>{bytes(details.size)}</span>
            <span>{t("worlds.dataVersion")}</span><span>{details.dataVersion ?? "—"}</span>
          </div>
        </Modal>
      )}
    </div>
  );
}

function TransferDialog({ inst, world, instances, onClose, onDone }: { inst: Instance; world: WorldInfo; instances: Instance[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [to, setTo] = useState(instances[0]?.id ?? "");
  const [move, setMove] = useState(false);
  const target = instances.find((i) => i.id === to);
  return (
    <Modal title={t("worlds.transfer")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!to} onClick={async () => {
      try { await api.worldTransfer(inst.id, world.folder, to, move); toast({ level: "success", title: t("worlds.transferred", { name: target?.name ?? to }) }); onDone(); onClose(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
    }}>{move ? t("worlds.move") : t("worlds.copy")}</Button></>}>
      <Field label={t("worlds.targetInstance")}>
        <select className="select" value={to} onChange={(e) => setTo(e.target.value)}>{instances.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.minecraft})</option>)}</select>
      </Field>
      {target && world.version && target.minecraft !== world.version && <div className="small" style={{ color: "var(--warning)" }}>{t("worlds.versionWarning", { world: world.version, target: target.minecraft })}</div>}
      <label className="row" style={{ cursor: "pointer" }}><input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />{t("worlds.moveInstead")}</label>
    </Modal>
  );
}
