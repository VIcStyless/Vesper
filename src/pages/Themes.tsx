import { useEffect, useMemo, useState, type ReactNode } from "react";
import { open as openDialog, save } from "@tauri-apps/plugin-dialog";
import { Palette, Plus, Pencil, Copy, Trash2, Download, Upload, Share2, Check, RotateCcw, Eye, ImagePlus, Save, X, LayoutPanelLeft } from "lucide-react";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import { writeText } from "../lib/clipboard";
import { BUILTIN_THEMES } from "../theme/builtins";
import { FONT_FAMILIES, parseTheme, type Theme, type ThemeTokens } from "../theme/schema";
import { Button, Card, Field, IconButton, Modal, PageHeader, Segmented, Badge, Callout, Toggle } from "../components/ui";
import { EXPERIENCE_IDS, applyExperience, previewExperience, useExperience, type ExperienceId } from "../experience/experiences";
import { LITE } from "../lib/edition";

/** A schematic of an experience's layout (navigation, content regions, status bars). */
function ExperienceWire({ id }: { id: ExperienceId }) {
  const cells: Record<ExperienceId, number> = { studio: 7, nexus: 7, command: 11, atelier: 6, voxel: 36, classic: 13 };
  return <div className={`xp-wire ${id}`} aria-hidden>{Array.from({ length: cells[id] }, (_, n) => <i key={n} className={n === 1 || (id === "voxel" && n >= 27 && n < 36 && n % 2 === 0) ? "p" : ""} />)}</div>;
}

function ExperiencePicker() {
  const t = useT();
  const current = useExperience();
  const preview = useApp((s) => s.previewExperience);
  return (
    <section className="section" style={{ marginTop: 0 }}>
      <h2 className="section-title">{t("xp.title")}</h2>
      <p className="small muted" style={{ margin: "-4px 0 12px" }}>{t("xp.subtitle")}</p>
      <div className="xp-cards">
        {EXPERIENCE_IDS.map((id) => {
          const isCurrent = current.id === id && !preview;
          return (
            <div key={id} className={`xp-card ${isCurrent ? "current" : ""}`}>
              <ExperienceWire id={id} />
              <div className="xp-body">
                <div className="row"><strong className="grow">{t(`xp.${id}.name`)}</strong>{isCurrent && <Badge tone="primary"><Check size={11} /> {t("themes.active")}</Badge>}</div>
                <div className="small muted">{t(`xp.${id}.desc`)}</div>
                <div className="row" style={{ marginTop: "auto", paddingTop: 8, gap: 6 }}>
                  <Button size="sm" variant="primary" disabled={isCurrent} onClick={() => applyExperience(id)}>{t("xp.apply")}</Button>
                  <Button size="sm" icon={<Eye size={14} />} disabled={isCurrent || preview === id} onClick={() => previewExperience(id)}>{t("xp.try")}</Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function encodeShare(theme: Theme): string {
  const json = JSON.stringify(theme);
  return "VESPER-THEME:" + btoa(String.fromCharCode(...new TextEncoder().encode(json)));
}
export function decodeShare(code: string): unknown {
  const raw = code.trim().replace(/^VESPER-THEME:/, "");
  const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function ThemePreview({ theme }: { theme: Theme }) {
  const k = theme.tokens;
  return (
    <div className="theme-preview" style={{ background: k.bg, fontFamily: undefined }} aria-hidden>
      <div className="tp-side" style={{ background: k.sidebarBg, padding: 8, display: "flex", flexDirection: "column", gap: 5 }}>
        <div className="tp-bar" style={{ background: k.primary, width: "70%" }} />
        <div className="tp-bar" style={{ background: k.textFaint, width: "50%", opacity: 0.6 }} />
        <div className="tp-bar" style={{ background: k.textFaint, width: "60%", opacity: 0.6 }} />
      </div>
      <div className="tp-main" style={{ background: k.gradient.enabled ? `linear-gradient(${k.gradient.angle}deg, ${k.gradient.from}, ${k.gradient.to})` : undefined }}>
        <div className="tp-bar" style={{ background: k.text, width: "55%" }} />
        <div className="tp-bar" style={{ background: k.textMuted, width: "35%", opacity: 0.7 }} />
        <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
          <div className="tp-btn" style={{ background: `linear-gradient(135deg, ${k.playFrom}, ${k.playTo})`, borderRadius: k.buttonRadius / 2 }} />
          <div className="tp-btn" style={{ background: k.cardBg, border: `1px solid ${k.border}`, width: 34, borderRadius: k.buttonRadius / 2 }} />
        </div>
      </div>
    </div>
  );
}

export default function Themes({ edit }: { edit?: string }) {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const userThemes = useApp((s) => s.userThemes);
  const toast = useApp((s) => s.toast);
  const [editing, setEditing] = useState<Theme | null>(null);
  const [shareImport, setShareImport] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const all = [...BUILTIN_THEMES, ...userThemes];
  useEffect(() => {
    if (edit === "new") startNew();
    else if (edit) { const th = all.find((x) => x.id === edit); if (th) setEditing(structuredClone(th)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit]);
  const startNew = () => {
    const base = all.find((x) => x.id === prefs.themeId) ?? BUILTIN_THEMES[0];
    setEditing({ ...structuredClone(base), id: `custom-${Date.now().toString(36)}`, name: t("themes.myTheme"), author: "", version: "1.0.0" });
  };
  const importFile = async () => {
    const f = await openDialog({ filters: [{ name: "Vesper theme", extensions: ["json"] }] });
    if (typeof f !== "string") return;
    try { await installTheme(JSON.parse(await api.readJsonFile(f))); } catch (e) { toast({ level: "error", title: t("themes.importFailed"), body: errorMessage(e) }); }
  };
  const installTheme = async (raw: unknown) => {
    const p = parseTheme(raw);
    if (!p.ok) throw new Error(p.error);
    if (BUILTIN_THEMES.some((b) => b.id === p.theme.id)) p.theme.id = `${p.theme.id}-custom`;
    // Imported themes cannot point at arbitrary files: drop background paths that aren't ours.
    if (p.theme.background.value && !p.theme.background.value.includes("backgrounds")) p.theme.background = { ...p.theme.background, type: "none", value: "" };
    await api.userThemeSave(p.theme.id, JSON.stringify(p.theme));
    await useApp.getState().refreshThemes();
    toast({ level: "success", title: t("themes.imported", { name: p.theme.name }) });
  };
  return (
    <div className="page">
      <PageHeader title={t("nav.themes")} subtitle={t("themes.subtitle")} actions={<>
        <Button icon={<LayoutPanelLeft size={15} />} onClick={() => setLayoutOpen(true)}>{t("themes.layout")}</Button>
        <Button icon={<Upload size={15} />} onClick={importFile}>{t("themes.import")}</Button>
        <Button icon={<Share2 size={15} />} onClick={() => setShareImport(true)}>{t("themes.fromCode")}</Button>
        <Button variant="primary" icon={<Plus size={15} />} onClick={startNew}>{t("themes.create")}</Button>
      </>} />
      {!LITE && <ExperiencePicker />}
      <h2 className="section-title">{t("xp.palettes")}</h2>
      <div className="grid auto">
        {all.map((th) => {
          const isUser = !BUILTIN_THEMES.some((b) => b.id === th.id);
          const active = prefs.themeId === th.id;
          return (
            <Card key={th.id} pad={false} className="theme-card" style={active ? { outline: "2px solid var(--primary)" } : undefined}>
              <ThemePreview theme={th} />
              <div style={{ padding: 12 }}>
                <div className="row"><strong className="grow ellipsis">{th.name}</strong>{active && <Badge tone="primary"><Check size={11} /> {t("themes.active")}</Badge>}{isUser && <Badge>{t("themes.custom")}</Badge>}{th.experience && <Badge>{t(`xp.${th.experience}.name`)}</Badge>}</div>
                <div className="tiny faint clamp-2">{th.description || (th.author ? t("themes.by", { author: th.author }) : "")}</div>
                <div className="row" style={{ marginTop: 10, gap: 4 }}>
                  <Button size="sm" variant={active ? "default" : "primary"} disabled={active} onClick={() => setPrefs({ themeId: th.id })}>{t("common.apply")}</Button>
                  <IconButton size="sm" label={t("themes.preview")} icon={<Eye size={14} />} onMouseEnter={() => useApp.setState({ previewTheme: th })} onMouseLeave={() => useApp.setState({ previewTheme: null })} onFocus={() => useApp.setState({ previewTheme: th })} onBlur={() => useApp.setState({ previewTheme: null })} />
                  <IconButton size="sm" label={isUser ? t("common.edit") : t("themes.duplicateEdit")} icon={isUser ? <Pencil size={14} /> : <Copy size={14} />} onClick={() => setEditing(isUser ? structuredClone(th) : { ...structuredClone(th), id: `${th.id}-copy-${Date.now().toString(36)}`.slice(0, 48), name: `${th.name} (${t("themes.copy")})`, author: "" })} />
                  <IconButton size="sm" label={t("themes.export")} icon={<Download size={14} />} onClick={async () => {
                    const dest = await save({ defaultPath: `${th.id}.json`, filters: [{ name: "Vesper theme", extensions: ["json"] }] });
                    if (dest) { await api.writeTextExport(dest, JSON.stringify({ ...th, background: { ...th.background, value: "" } }, null, 2)); toast({ level: "success", title: t("themes.exported") }); }
                  }} />
                  <IconButton size="sm" label={t("themes.share")} icon={<Share2 size={14} />} onClick={async () => { await writeText(encodeShare({ ...th, background: { ...th.background, value: "" } })); toast({ level: "success", title: t("themes.codeCopied") }); }} />
                  {isUser && <IconButton size="sm" label={t("common.delete")} icon={<Trash2 size={14} />} onClick={async () => { await api.userThemeDelete(th.id); if (active) setPrefs({ themeId: "midnight" }); await useApp.getState().refreshThemes(); }} />}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <div className="section"><Button variant="ghost" onClick={() => go({ name: "community" })}>{t("themes.browseCommunity")}</Button></div>
      {editing && <ThemeEditor initial={editing} onClose={() => { setEditing(null); useApp.setState({ previewTheme: null }); }} />}
      {shareImport && <ShareImport onClose={() => setShareImport(false)} onImport={installTheme} />}
      {layoutOpen && <LayoutDialog onClose={() => setLayoutOpen(false)} />}
    </div>
  );
}

function ShareImport({ onClose, onImport }: { onClose: () => void; onImport: (raw: unknown) => Promise<void> }) {
  const t = useT();
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title={t("themes.fromCode")} onClose={onClose} footer={<Button variant="primary" disabled={!code.trim()} onClick={async () => { try { await onImport(decodeShare(code)); onClose(); } catch (e) { setErr(errorMessage(e)); } }}>{t("themes.import")}</Button>}>
      <textarea className="input mono" rows={5} value={code} placeholder="VESPER-THEME:…" onChange={(e) => setCode(e.target.value)} />
      {err && <Callout tone="error">{err}</Callout>}
      <div className="tiny faint">{t("themes.safeNote")}</div>
    </Modal>
  );
}

function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : null;
  return (
    <div className="swatch-row">
      <input type="color" value={hex ?? "#000000"} aria-label={label} onChange={(e) => onChange(e.target.value)} />
      <span className="small grow">{label}</span>
      <input className="input" style={{ width: 170, height: 28 }} value={value} aria-label={`${label} value`} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <div className="col" style={{ gap: 8 }}><div className="field-label" style={{ marginTop: 8 }}>{title}</div>{children}</div>;
}

function ThemeEditor({ initial, onClose }: { initial: Theme; onClose: () => void }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const setPrefs = useApp((s) => s.setPrefs);
  const [th, setTh] = useState<Theme>(initial);
  const [livePreview, setLivePreview] = useState(true);
  const validation = useMemo(() => parseTheme(th), [th]);
  useEffect(() => {
    if (livePreview && validation.ok) useApp.setState({ previewTheme: validation.theme });
    if (!livePreview) useApp.setState({ previewTheme: null });
  }, [th, livePreview, validation]);
  const tok = <K extends keyof ThemeTokens>(k: K, v: ThemeTokens[K]) => setTh({ ...th, tokens: { ...th.tokens, [k]: v } });
  const colors: [keyof ThemeTokens, string][][] = [
    [["bg", "bg"], ["bgElevated", "bgElevated"], ["surface", "surface"], ["surfaceHover", "surfaceHover"], ["border", "border"]],
    [["text", "text"], ["textMuted", "textMuted"], ["textFaint", "textFaint"]],
    [["primary", "primary"], ["primaryText", "primaryText"], ["secondary", "secondary"], ["accent", "accent"]],
    [["success", "success"], ["warning", "warning"], ["danger", "danger"]],
    [["sidebarBg", "sidebarBg"], ["sidebarText", "sidebarText"], ["titlebarBg", "titlebarBg"], ["cardBg", "cardBg"], ["inputBg", "inputBg"], ["playFrom", "playFrom"], ["playTo", "playTo"]],
  ];
  const groupNames = ["base", "text", "brand", "status", "elements"];
  const save = async () => {
    if (!validation.ok) return;
    try {
      await api.userThemeSave(th.id, JSON.stringify(validation.theme));
      await useApp.getState().refreshThemes();
      setPrefs({ themeId: th.id });
      toast({ level: "success", title: t("themes.saved") });
      onClose();
    } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
  };
  return (
    <Modal title={t("themes.editor")} onClose={onClose} size="xwide" icon={<Palette size={20} />}
      footer={<>
        <label className="row small grow" style={{ cursor: "pointer" }}><Toggle label={t("themes.livePreview")} checked={livePreview} onChange={setLivePreview} />{t("themes.livePreview")}</label>
        {!validation.ok && <span className="error-text">{validation.error}</span>}
        <Button icon={<RotateCcw size={15} />} onClick={() => setTh(initial)}>{t("common.reset")}</Button>
        <Button icon={<X size={15} />} onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" icon={<Save size={15} />} disabled={!validation.ok} onClick={save}>{t("themes.saveApply")}</Button>
      </>}>
      <div className="grid" style={{ gridTemplateColumns: "1fr 340px", gap: 20 }}>
        <div className="col" style={{ maxHeight: "62vh", overflow: "auto", paddingRight: 8 }}>
          <div className="grid cols-2">
            <Field label={t("themes.name")}><input className="input" value={th.name} maxLength={48} onChange={(e) => setTh({ ...th, name: e.target.value })} /></Field>
            <Field label={t("themes.author")}><input className="input" value={th.author} onChange={(e) => setTh({ ...th, author: e.target.value })} /></Field>
          </div>
          <Field label={t("themes.description")}><input className="input" value={th.description} maxLength={280} onChange={(e) => setTh({ ...th, description: e.target.value })} /></Field>
          <Field label={t("themes.mode")}><Segmented label={t("themes.mode")} value={th.mode} onChange={(m) => setTh({ ...th, mode: m })} options={[{ id: "dark", label: t("themes.dark") }, { id: "light", label: t("themes.light") }]} /></Field>
          {colors.map((g, i) => (
            <Group key={i} title={t(`themes.group.${groupNames[i]}`)}>
              {g.map(([k]) => <ColorRow key={k} label={t(`themes.token.${k}`)} value={th.tokens[k] as string} onChange={(v) => tok(k, v as never)} />)}
            </Group>
          ))}
          <Group title={t("themes.group.shape")}>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.radius")}</span><input type="range" min={0} max={28} value={th.tokens.radius} onChange={(e) => tok("radius", Number(e.target.value))} /><span className="small" style={{ width: 40 }}>{th.tokens.radius}px</span></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.buttonRadius")}</span><input type="range" min={0} max={28} value={th.tokens.buttonRadius} onChange={(e) => tok("buttonRadius", Number(e.target.value))} /><span className="small" style={{ width: 40 }}>{th.tokens.buttonRadius}px</span></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.shadow")}</span><Segmented label={t("themes.token.shadow")} value={th.tokens.shadow} onChange={(v) => tok("shadow", v)} options={(["none", "soft", "medium", "strong"] as const).map((s) => ({ id: s, label: t(`themes.shadow.${s}`) }))} /></div>
          </Group>
          <Group title={t("themes.group.typography")}>
            {!LITE && <div className="row"><span className="small" style={{ width: 160 }}>{t("xp.themeExperience")}</span><select className="select" value={th.experience ?? ""} onChange={(e) => { const v = e.target.value as ExperienceId | ""; const next = { ...th }; if (v) next.experience = v; else delete next.experience; setTh(next); }}>
              <option value="">{t("xp.anyExperience")}</option>
              {EXPERIENCE_IDS.map((id) => <option key={id} value={id}>{t(`xp.${id}.name`)}</option>)}
            </select></div>}
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.fontFamily")}</span><select className="select" value={th.tokens.fontFamily} onChange={(e) => tok("fontFamily", e.target.value as ThemeTokens["fontFamily"])}>{FONT_FAMILIES.map((f) => <option key={f} value={f}>{t(`themes.font.${f}`)}</option>)}</select></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.fontSize")}</span><input type="range" min={12} max={18} value={th.tokens.fontSize} onChange={(e) => tok("fontSize", Number(e.target.value))} /><span className="small" style={{ width: 40 }}>{th.tokens.fontSize}px</span></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.density")}</span><Segmented label={t("themes.token.density")} value={th.tokens.density} onChange={(v) => tok("density", v)} options={(["compact", "comfortable", "spacious"] as const).map((s) => ({ id: s, label: t(`themes.density.${s}`) }))} /></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.iconStyle")}</span><Segmented label={t("themes.token.iconStyle")} value={th.tokens.iconStyle} onChange={(v) => tok("iconStyle", v)} options={[{ id: "outline", label: t("themes.icon.outline") }, { id: "bold", label: t("themes.icon.bold") }]} /></div>
          </Group>
          <Group title={t("themes.group.effects")}>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.animationSpeed")}</span><input type="range" min={0} max={2} step={0.1} value={th.tokens.animationSpeed} onChange={(e) => tok("animationSpeed", Number(e.target.value))} /><span className="small" style={{ width: 40 }}>{th.tokens.animationSpeed}×</span></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.transparency")}</span><input type="range" min={0} max={0.9} step={0.05} value={th.tokens.transparency} onChange={(e) => tok("transparency", Number(e.target.value))} /><span className="small" style={{ width: 40 }}>{Math.round(th.tokens.transparency * 100)}%</span></div>
            <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.token.blur")}</span><input type="range" min={0} max={40} value={th.tokens.blur} onChange={(e) => tok("blur", Number(e.target.value))} /><span className="small" style={{ width: 40 }}>{th.tokens.blur}px</span></div>
            <div className="row"><Toggle label={t("themes.token.gradient")} checked={th.tokens.gradient.enabled} onChange={(v) => tok("gradient", { ...th.tokens.gradient, enabled: v })} /><span className="small">{t("themes.token.gradient")}</span></div>
            {th.tokens.gradient.enabled && <>
              <ColorRow label={t("themes.gradientFrom")} value={th.tokens.gradient.from} onChange={(v) => tok("gradient", { ...th.tokens.gradient, from: v })} />
              <ColorRow label={t("themes.gradientTo")} value={th.tokens.gradient.to} onChange={(v) => tok("gradient", { ...th.tokens.gradient, to: v })} />
              <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.gradientAngle")}</span><input type="range" min={0} max={360} value={th.tokens.gradient.angle} onChange={(e) => tok("gradient", { ...th.tokens.gradient, angle: Number(e.target.value) })} /><span className="small" style={{ width: 40 }}>{th.tokens.gradient.angle}°</span></div>
            </>}
          </Group>
          <Group title={t("themes.group.background")}>
            <Segmented label={t("themes.backgroundType")} value={th.background.type} onChange={(v) => setTh({ ...th, background: { ...th.background, type: v } })} options={(["none", "aurora", "image", "video"] as const).map((x) => ({ id: x, label: t(`themes.bg.${x}`) }))} />
            {(th.background.type === "image" || th.background.type === "video") && (
              <div className="row">
                <Button size="sm" icon={<ImagePlus size={14} />} onClick={async () => {
                  const f = await openDialog({ filters: [{ name: "Media", extensions: th.background.type === "video" ? ["mp4", "webm"] : ["png", "jpg", "jpeg", "webp", "gif"] }] });
                  if (typeof f === "string") { try { const p = await api.themeImportBackground(f); setTh({ ...th, background: { ...th.background, value: p } }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); } }
                }}>{t("themes.chooseFile")}</Button>
                <span className="tiny faint ellipsis grow">{th.background.value ? th.background.value.split(/[\\/]/).pop() : t("themes.noFile")}</span>
              </div>
            )}
            {th.background.type !== "none" && th.background.type !== "aurora" && <>
              <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.dim")}</span><input type="range" min={0} max={1} step={0.05} value={th.background.dim} onChange={(e) => setTh({ ...th, background: { ...th.background, dim: Number(e.target.value) } })} /></div>
              <div className="row"><span className="small" style={{ width: 160 }}>{t("themes.bgBlur")}</span><input type="range" min={0} max={40} value={th.background.blur} onChange={(e) => setTh({ ...th, background: { ...th.background, blur: Number(e.target.value) } })} /></div>
            </>}
            <div className="tiny faint">{t("themes.screenshotTip")}</div>
          </Group>
        </div>
        <div className="col">
          <Card pad={false} className="theme-card"><ThemePreview theme={th} /></Card>
          <Card>
            <div className="field-label">{t("themes.sample")}</div>
            <div className="row wrap" style={{ marginTop: 8 }}>
              <Button variant="play" size="sm">{t("launch.play")}</Button><Button variant="primary" size="sm">{t("common.save")}</Button><Button size="sm">{t("common.cancel")}</Button>
              <Badge tone="success">OK</Badge><Badge tone="warning">!</Badge><Badge tone="danger">×</Badge>
            </div>
            <div className="small muted" style={{ marginTop: 8 }}>{t("themes.sampleText")}</div>
          </Card>
          <Callout tone="info">{t("themes.safeNote")}</Callout>
        </div>
      </div>
    </Modal>
  );
}

function LayoutDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const move = (i: number, d: number) => { const n = [...prefs.navOrder]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); setPrefs({ navOrder: n }); };
  return (
    <Modal title={t("themes.layout")} onClose={onClose} size="wide" icon={<LayoutPanelLeft size={20} />}>
      <div className="grid cols-2">
        <div className="col">
          <Field label={t("layout.sidebarPosition")}><Segmented label={t("layout.sidebarPosition")} value={prefs.sidebarPosition} onChange={(v) => setPrefs({ sidebarPosition: v })} options={[{ id: "left", label: t("layout.left") }, { id: "right", label: t("layout.right") }]} /></Field>
          <Field label={`${t("layout.sidebarWidth")} (${prefs.sidebarWidth}px)`}><input type="range" min={196} max={340} value={prefs.sidebarWidth} onChange={(e) => setPrefs({ sidebarWidth: Number(e.target.value) })} /></Field>
          <Field label={t("layout.density")}><Segmented label={t("layout.density")} value={prefs.density ?? "theme"} onChange={(v) => setPrefs({ density: v === "theme" ? null : (v as "compact") })} options={[{ id: "theme", label: t("layout.fromTheme") }, { id: "compact", label: t("themes.density.compact") }, { id: "comfortable", label: t("themes.density.comfortable") }, { id: "spacious", label: t("themes.density.spacious") }]} /></Field>
          <Field label={t("layout.welcomeTitle")} hint={t("layout.welcomeHint")}><input className="input" value={prefs.welcome.title} onChange={(e) => setPrefs({ welcome: { ...prefs.welcome, title: e.target.value } })} /></Field>
          <Field label={t("layout.welcomeSubtitle")}><input className="input" value={prefs.welcome.subtitle} onChange={(e) => setPrefs({ welcome: { ...prefs.welcome, subtitle: e.target.value } })} /></Field>
          <label className="row small"><Toggle label={t("layout.showGreeting")} checked={prefs.welcome.enabled} onChange={(v) => setPrefs({ welcome: { ...prefs.welcome, enabled: v } })} />{t("layout.showGreeting")}</label>
        </div>
        <div className="col">
          <div className="field-label">{t("layout.navigation")}</div>
          <Card pad={false} style={{ maxHeight: 420, overflow: "auto" }}>
            {prefs.navOrder.map((n, i) => (
              <div key={n} className="list-row" style={{ padding: "5px 10px" }}>
                <input type="checkbox" checked={!prefs.navHidden.includes(n)} disabled={n === "home" || n === "settings"} aria-label={t(`nav.${n}`)}
                  onChange={(e) => setPrefs({ navHidden: e.target.checked ? prefs.navHidden.filter((x) => x !== n) : [...prefs.navHidden, n] })} />
                <span className="grow small">{t(`nav.${n}`)}</span>
                <IconButton size="sm" label={t("common.moveUp")} icon={<span>↑</span>} disabled={i === 0} onClick={() => move(i, -1)} />
                <IconButton size="sm" label={t("common.moveDown")} icon={<span>↓</span>} disabled={i === prefs.navOrder.length - 1} onClick={() => move(i, 1)} />
              </div>
            ))}
          </Card>
        </div>
      </div>
    </Modal>
  );
}
