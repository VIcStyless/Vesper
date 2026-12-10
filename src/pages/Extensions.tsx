import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Puzzle, FolderOpen, FileArchive, Trash2, ShieldCheck, ExternalLink, BookOpen } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { ExtInstalled } from "../lib/types";
import { bytes } from "../lib/format";
import { Button, Card, Empty, IconButton, Modal, PageHeader, Toggle, Badge, Callout } from "../components/ui";
import { ExtensionFrame } from "../ext/host";

export default function Extensions({ page }: { page?: string }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const list = useApp((s) => s.extensions);
  const refresh = useApp((s) => s.refreshExtensions);
  const [perms, setPerms] = useState<Record<string, string>>({});
  const [review, setReview] = useState<ExtInstalled | null>(null);
  const [docs, setDocs] = useState(false);
  useEffect(() => { void api.extensionPermissions().then((p) => setPerms(Object.fromEntries(p))); void refresh(); }, [refresh]);
  if (page) {
    const [extId, pageId] = page.split("/");
    const ext = list.find((e) => e.manifest.id === extId && e.enabled);
    const pg = ext?.manifest.pages.find((p) => p.id === pageId);
    return (
      <div className="page">
        <PageHeader title={pg?.title ?? t("nav.extensions")} subtitle={ext?.manifest.name} back={{ label: t("nav.extensions"), onClick: () => go({ name: "extensions" }) }} />
        {ext && pg ? <ExtensionFrame ext={ext} entry={pg.entry} height="calc(100vh - 220px)" /> : <Empty icon={<Puzzle size={26} />} title={t("extensions.widgetUnavailable")} />}
      </div>
    );
  }
  const install = async (dir: boolean) => {
    const p = await openDialog({ directory: dir, multiple: false, filters: dir ? undefined : [{ name: "Extension", extensions: ["zip"] }] });
    if (typeof p !== "string") return;
    try { const m = await api.extensionInstall(p); await refresh(); toast({ level: "success", title: t("extensions.installed", { name: m.name }), body: t("extensions.reviewHint") }); } catch (e) { toast({ level: "error", title: t("extensions.installFailed"), body: errorMessage(e) }); }
  };
  return (
    <div className="page">
      <PageHeader title={t("nav.extensions")} subtitle={t("extensions.subtitle")} actions={<>
        <Button icon={<BookOpen size={15} />} onClick={() => setDocs(true)}>{t("extensions.devDocs")}</Button>
        <Button icon={<FolderOpen size={15} />} onClick={() => install(true)}>{t("extensions.fromFolder")}</Button>
        <Button variant="primary" icon={<FileArchive size={15} />} onClick={() => install(false)}>{t("extensions.fromZip")}</Button>
      </>} />
      <Callout tone="info" title={t("extensions.sandboxTitle")}>{t("extensions.sandboxBody")}</Callout>
      <div style={{ height: 14 }} />
      {list.length === 0 ? <Empty icon={<Puzzle size={26} />} title={t("extensions.none")} body={t("extensions.noneBody")} /> : (
        <div className="col">
          {list.map((e) => (
            <Card key={e.manifest.id}>
              <div className="row" style={{ alignItems: "flex-start" }}>
                <div className="thumb"><Puzzle size={20} /></div>
                <div className="grow col" style={{ gap: 4 }}>
                  <div className="row"><strong>{e.manifest.name}</strong><span className="small faint">v{e.manifest.version}</span>{e.manifest.author && <span className="small faint">{t("themes.by", { author: e.manifest.author })}</span>}<Badge>{bytes(e.size)}</Badge></div>
                  <div className="small muted">{e.manifest.description}</div>
                  <div className="row wrap" style={{ gap: 4 }}>{e.manifest.permissions.length === 0 ? <Badge tone="success">{t("extensions.noPermissions")}</Badge> : e.manifest.permissions.map((p) => <Badge key={p} tone="warning">{p}</Badge>)}</div>
                  {e.enabled && e.manifest.pages.length > 0 && <div className="row wrap">{e.manifest.pages.map((p) => <Button key={p.id} size="sm" icon={<ExternalLink size={13} />} onClick={() => go({ name: "extensions", page: `${e.manifest.id}/${p.id}` })}>{p.title}</Button>)}</div>}
                  {e.enabled && e.manifest.widgets.length > 0 && <div className="tiny faint">{t("extensions.widgetsHint", { count: e.manifest.widgets.length })}</div>}
                </div>
                <Toggle label={t("automation.enabled")} checked={e.enabled} onChange={async (v) => { if (v) setReview(e); else { await api.extensionSetEnabled(e.manifest.id, false); await refresh(); } }} />
                <IconButton label={t("common.remove")} icon={<Trash2 size={15} />} onClick={async () => { await api.extensionRemove(e.manifest.id); await refresh(); }} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {review && (
        <Modal title={t("extensions.reviewTitle", { name: review.manifest.name })} onClose={() => setReview(null)} icon={<ShieldCheck size={20} />}
          footer={<><Button onClick={() => setReview(null)}>{t("common.cancel")}</Button><Button variant="primary" onClick={async () => { await api.extensionSetEnabled(review.manifest.id, true); await refresh(); setReview(null); }}>{t("extensions.allowEnable")}</Button></>}>
          <div className="small muted">{t("extensions.reviewBody")}</div>
          {review.manifest.permissions.length === 0 ? <Callout tone="success">{t("extensions.noPermissions")}</Callout> : review.manifest.permissions.map((p) => <div key={p} className="row small"><ShieldCheck size={15} color="var(--warning)" /><strong>{p}</strong><span className="muted">{perms[p]}</span></div>)}
          <div className="tiny faint">{t("extensions.neverTokens")}</div>
        </Modal>
      )}
      {docs && (
        <Modal title={t("extensions.devDocs")} onClose={() => setDocs(false)} size="wide" icon={<BookOpen size={20} />}>
          <pre className="log-view selectable" style={{ padding: 14, whiteSpace: "pre-wrap" }}>{`manifest.json
{
  "id": "my-extension", "name": "My Extension", "version": "1.0.0", "apiVersion": 1,
  "author": "you", "description": "…",
  "permissions": ["instances:read", "notifications", "storage"],
  "widgets": [{ "id": "main", "title": "My widget", "entry": "widget.html", "height": 180 }],
  "pages":   [{ "id": "main", "title": "My page",   "entry": "page.html" }]
}

// In your HTML (sandboxed iframe, no network). Use classic scripts, not ES modules:
let seq = 0; const pending = new Map();
window.addEventListener("message", (e) => { const m = e.data; if (m?.vesper === 1 && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
function vesper(method, params = {}) { return new Promise((res, rej) => { const id = ++seq; pending.set(id, (m) => m.error ? rej(new Error(m.error)) : res(m.result)); parent.postMessage({ vesper: 1, id, method, params }, "*"); }); }

Methods: host.info · theme.get · instances.list · instances.launch {id} · notify {title, body}
         system.metrics · content.search {query, kind, limit} · storage.get {key} · storage.set {key, value}`}</pre>
          <div className="small muted">{t("extensions.sampleHint")}</div>
        </Modal>
      )}
    </div>
  );
}
