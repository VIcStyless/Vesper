import { useEffect, useState } from "react";
import { History, Plus, RotateCcw, GitCompare, Trash2, FileCheck2 } from "lucide-react";
import { useApp } from "../../store/app";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, SnapshotInfo, SnapshotDiff } from "../../lib/types";
import { bytes, dateTime, relativeTime } from "../../lib/format";
import { Button, Card, Empty, IconButton, Spinner, Modal, Confirm, Field, Badge, Callout } from "../../components/ui";

export default function Snapshots({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<SnapshotInfo[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [diff, setDiff] = useState<{ snap: SnapshotInfo; other: string | null; diff: SnapshotDiff } | null>(null);
  const [restore, setRestore] = useState<SnapshotInfo | null>(null);
  const load = () => api.snapshots(inst.id).then(setList).catch(() => setList([]));
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inst.id]);
  const openDiff = async (snap: SnapshotInfo, other: string | null) => {
    try { setDiff({ snap, other, diff: await api.snapshotDiff(inst.id, snap.id, other) }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <Callout tone="info">{t("snapshots.hint")}</Callout>
      <div className="row">
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setCreating(true)}>{t("snapshots.create")}</Button>
        <span className="small faint">{t("snapshots.retention", { count: inst.backups.retention })}</span>
      </div>
      {list === null ? <Spinner /> : list.length === 0 ? <Empty icon={<History size={26} />} title={t("snapshots.none")} /> : (
        <Card pad={false}>
          {list.map((s, i) => (
            <div key={s.id} className="list-row">
              <History size={18} />
              <div className="grow">
                <div className="row"><strong>{s.label}</strong><Badge tone={s.kind === "manual" ? "primary" : undefined}>{t(`snapshots.kind.${s.kind}`)}</Badge>{s.includeWorlds && <Badge>{t("snapshots.withWorlds")}</Badge>}</div>
                <div className="tiny faint">{dateTime(s.createdAt)} ({relativeTime(s.createdAt)}) · {t("snapshots.files", { count: s.fileCount })} · {bytes(s.size)}</div>
              </div>
              <Button size="sm" icon={<GitCompare size={14} />} onClick={() => openDiff(s, null)}>{t("snapshots.vsCurrent")}</Button>
              {list[i + 1] && <Button size="sm" variant="ghost" onClick={() => openDiff(list[i + 1], s.id)}>{t("snapshots.vsPrevious")}</Button>}
              <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => setRestore(s)}>{t("snapshots.restore")}</Button>
              <IconButton size="sm" label={t("common.delete")} icon={<Trash2 size={14} />} onClick={async () => { await api.snapshotDelete(inst.id, s.id); await load(); }} />
            </div>
          ))}
        </Card>
      )}
      {creating && <CreateDialog inst={inst} onClose={() => setCreating(false)} onDone={load} />}
      {diff && <DiffDialog inst={inst} data={diff} onClose={() => setDiff(null)} />}
      {restore && (
        <Confirm title={t("snapshots.restoreTitle", { label: restore.label })} body={t("snapshots.restoreBody")} confirmLabel={t("snapshots.restore")} onClose={() => setRestore(null)}
          onConfirm={async () => {
            try { const n = await api.snapshotRestore(inst.id, restore.id, null); toast({ level: "success", title: t("snapshots.restored", { count: n }) }); await load(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
          }} />
      )}
    </div>
  );
}

function CreateDialog({ inst, onClose, onDone }: { inst: Instance; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [label, setLabel] = useState("");
  const [worlds, setWorlds] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t("snapshots.create")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} onClick={async () => {
      setBusy(true);
      try { await api.snapshotCreate(inst.id, label || t("snapshots.manualLabel"), worlds); onDone(); onClose(); } catch (e) { toast({ level: "error", title: t("snapshots.failed"), body: errorMessage(e) }); }
      setBusy(false);
    }}>{t("common.create")}</Button></>}>
      <Field label={t("snapshots.label")}><input className="input" autoFocus value={label} placeholder={t("snapshots.manualLabel")} onChange={(e) => setLabel(e.target.value)} /></Field>
      <label className="row" style={{ cursor: "pointer" }}><input type="checkbox" checked={worlds} onChange={(e) => setWorlds(e.target.checked)} />{t("snapshots.includeWorlds")}</label>
    </Modal>
  );
}

function DiffDialog({ inst, data, onClose }: { inst: Instance; data: { snap: SnapshotInfo; other: string | null; diff: SnapshotDiff }; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const { diff, snap } = data;
  // Files that exist in the snapshot and can be recovered: removed + modified (relative to snapshot).
  const recoverable = data.other === null ? [...diff.removed, ...diff.modified] : [];
  const section = (title: string, files: string[], color: string, selectable: boolean) => files.length > 0 && (
    <div>
      <h3 style={{ color, margin: "6px 0" }}>{title} ({files.length})</h3>
      <div className="list" style={{ maxHeight: 200, overflow: "auto" }}>
        {files.map((f) => (
          <label key={f} className="row small mono" style={{ padding: "2px 4px", cursor: selectable ? "pointer" : "default" }}>
            {selectable && <input type="checkbox" checked={sel.has(f)} onChange={() => { const n = new Set(sel); if (n.has(f)) n.delete(f); else n.add(f); setSel(n); }} />}
            <span className="ellipsis">{f}</span>
          </label>
        ))}
      </div>
    </div>
  );
  return (
    <Modal title={t("snapshots.diffTitle", { label: snap.label })} onClose={onClose} size="wide" icon={<GitCompare size={20} />}
      footer={recoverable.length > 0 ? <><span className="grow small muted">{t("snapshots.recoverHint")}</span><Button variant="primary" icon={<FileCheck2 size={15} />} disabled={sel.size === 0} onClick={async () => {
        try { const n = await api.snapshotRestore(inst.id, snap.id, Array.from(sel)); toast({ level: "success", title: t("snapshots.recovered", { count: n }) }); onClose(); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
      }}>{t("snapshots.recoverSelected", { count: sel.size })}</Button></> : undefined}>
      {diff.added.length + diff.removed.length + diff.modified.length === 0 && <div className="muted">{t("snapshots.noChanges")}</div>}
      {section(data.other === null ? t("snapshots.addedSince") : t("snapshots.added"), diff.added, "var(--success)", false)}
      {section(data.other === null ? t("snapshots.deletedSince") : t("snapshots.removed"), diff.removed, "var(--danger)", data.other === null)}
      {section(t("snapshots.modified"), diff.modified, "var(--warning)", data.other === null)}
    </Modal>
  );
}
