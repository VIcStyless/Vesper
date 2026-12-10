import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Image as ImageIcon, FolderOpen, FolderTree, Trash2, Palette } from "lucide-react";
import { useApp } from "../../store/app";
import { useT } from "../../i18n";
import { api, errorMessage } from "../../lib/ipc";
import type { Instance, Screenshot } from "../../lib/types";
import { bytes, dateTime } from "../../lib/format";
import { Button, Empty, IconButton, Spinner } from "../../components/ui";
import { BUILTIN_THEMES } from "../../theme/builtins";

export default function Screenshots({ inst }: { inst: Instance }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<Screenshot[] | null>(null);
  const [view, setView] = useState<Screenshot | null>(null);
  const load = () => api.screenshots(inst.id).then(setList).catch(() => setList([]));
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inst.id]);
  const groups = useMemo(() => {
    const m = new Map<string, Screenshot[]>();
    for (const s of list ?? []) {
      const d = new Date(s.modified * 1000);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return Array.from(m.entries());
  }, [list]);
  const useAsWallpaper = async (s: Screenshot) => {
    try {
      const path = await api.themeImportBackground(s.path);
      const st = useApp.getState();
      const base = [...BUILTIN_THEMES, ...st.userThemes].find((x) => x.id === st.prefs.themeId) ?? BUILTIN_THEMES[0];
      const theme = { ...base, id: `wallpaper-${base.id}`.slice(0, 48), name: `${base.name} + ${t("screenshots.wallpaper")}`, author: "", background: { type: "image" as const, value: path, dim: 0.55, blur: 0 } };
      await api.userThemeSave(theme.id, JSON.stringify(theme));
      await st.refreshThemes();
      st.setPrefs({ themeId: theme.id });
      toast({ level: "success", title: t("screenshots.wallpaperSet") });
    } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <Button icon={<FolderOpen size={15} />} onClick={() => void api.openFolder("instance", inst.id, "screenshots")}>{t("instance.openFolder")}</Button>
        <Button icon={<FolderTree size={15} />} onClick={async () => { const n = await api.organizeScreenshots(inst.id); toast({ level: "success", title: t("screenshots.organized", { count: n }) }); await load(); }}>{t("screenshots.organize")}</Button>
      </div>
      {list === null ? <Spinner /> : list.length === 0 ? <Empty icon={<ImageIcon size={26} />} title={t("screenshots.none")} body={t("screenshots.noneBody")} /> : groups.map(([g, items]) => (
        <div key={g}>
          <h3 style={{ margin: "8px 0" }}>{g}</h3>
          <div className="screens">
            {items.map((s) => (
              <figure key={s.rel}>
                <img src={convertFileSrc(s.path)} alt={s.rel} loading="lazy" onClick={() => setView(s)} />
                <figcaption className="row tiny faint" style={{ marginTop: 4 }}>
                  <span className="grow ellipsis">{dateTime(s.modified)} · {bytes(s.size)}</span>
                  <IconButton size="sm" label={t("screenshots.useAsWallpaper")} icon={<Palette size={13} />} onClick={() => useAsWallpaper(s)} />
                  <IconButton size="sm" label={t("common.delete")} icon={<Trash2 size={13} />} onClick={async () => { await api.screenshotDelete(inst.id, s.rel); await load(); }} />
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}
      {view && <div className="lightbox" onClick={() => setView(null)} role="dialog" aria-label={view.rel}><img src={convertFileSrc(view.path)} alt={view.rel} /></div>}
    </div>
  );
}
