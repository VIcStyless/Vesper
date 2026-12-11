import type { ReactNode } from "react";
import { Star } from "lucide-react";
import { go } from "../store/nav";
import { useT } from "../i18n";
import type { Instance } from "../lib/types";
import { duration, relativeTime } from "../lib/format";
import { Badge, LoaderBadge } from "../components/ui";
import { PlayButton } from "../components/Shell";
import { InstanceIcon, iconColor } from "../components/InstanceIcon";
import type { ExperienceId } from "./experiences";

export interface CollectionProps {
  groups: [string, Instance[]][];
  selecting: boolean;
  selected: Set<string>;
  onSelect: (id: string) => void;
  running: Record<string, unknown>;
}

const open = (p: CollectionProps, id: string) => (p.selecting ? p.onSelect(id) : go({ name: "instance", id }));

function Groups({ p, render }: { p: CollectionProps; render: (list: Instance[]) => ReactNode }) {
  return <>{p.groups.map(([g, list]) => (
    <div key={g} className={g ? "section" : ""}>
      {g && <h2 className="section-title">{g} <Badge>{list.length}</Badge></h2>}
      {render(list)}
    </div>
  ))}</>;
}

function Check({ p, id }: { p: CollectionProps; id: string }) {
  const t = useT();
  return p.selecting ? <input type="checkbox" checked={p.selected.has(id)} readOnly aria-label={t("library.select")} /> : null;
}

/** Nexus: poster-like covers. */
function Covers(p: CollectionProps) {
  const t = useT();
  return <Groups p={p} render={(list) => (
    <div className="nx-covers">
      {list.map((i) => (
        <div key={i.id} className={`nx-cover ${p.selected.has(i.id) ? "sel" : ""}`} role="button" tabIndex={0} aria-label={i.name} onClick={() => open(p, i.id)}
          style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${iconColor(i.icon)} 55%, #000), color-mix(in srgb, var(--primary) 30%, #05060a) 70%)` }}>
          <div className="nx-cover-art"><InstanceIcon icon={i.icon} id={i.id} size="lg" /></div>
          {i.favorite && <Star className="nx-fav" size={15} fill="var(--accent)" color="var(--accent)" />}
          {p.running[i.id] ? <span className="nx-live">{t("launch.running")}</span> : null}
          <div className="nx-cover-check"><Check p={p} id={i.id} /></div>
          <div className="nx-cover-info"><div className="nx-cover-title">{i.name}</div><div className="nx-cover-meta">{i.minecraft} · {t(`loader.${i.loader}`)}</div></div>
          {!p.selecting && <div className="nx-cover-play" onClick={(e) => e.stopPropagation()}><PlayButton id={i.id} size="sm" /></div>}
        </div>
      ))}
    </div>
  )} />;
}

/** Command: a dense table with every column visible. */
function Table(p: CollectionProps) {
  const t = useT();
  return <Groups p={p} render={(list) => (
    <table className="cmd-table">
      <thead><tr>{p.selecting && <th />}<th>{t("xp.col.name")}</th><th>{t("xp.col.version")}</th><th>{t("xp.col.loader")}</th><th>{t("create.group")}</th><th>{t("library.tag")}</th><th className="num">{t("xp.col.playtime")}</th><th className="num">{t("xp.col.last")}</th><th /></tr></thead>
      <tbody>
        {list.map((i) => (
          <tr key={i.id} onClick={() => open(p, i.id)} className={`${p.running[i.id] ? "live" : ""} ${p.selected.has(i.id) ? "sel" : ""}`}>
            {p.selecting && <td><Check p={p} id={i.id} /></td>}
            <td><span className="row" style={{ gap: 8 }}><InstanceIcon icon={i.icon} id={i.id} size="sm" /><span className="ellipsis">{i.name}</span>{i.favorite && <Star size={12} fill="var(--accent)" color="var(--accent)" />}</span></td>
            <td className="mono">{i.minecraft}</td>
            <td>{t(`loader.${i.loader}`)}{i.loaderVersion ? <span className="faint"> {i.loaderVersion}</span> : null}</td>
            <td className="faint">{i.group || "—"}</td>
            <td className="faint">{i.tags.map((x) => `#${x}`).join(" ") || "—"}</td>
            <td className="num mono">{duration(i.playtimeSecs)}</td>
            <td className="num">{relativeTime(i.lastPlayed)}</td>
            <td className="num" onClick={(e) => e.stopPropagation()}>{!p.selecting && <PlayButton id={i.id} size="sm" />}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )} />;
}

/** Atelier: an editorial index. */
function Index(p: CollectionProps) {
  const t = useT();
  let n = 0;
  return <Groups p={p} render={(list) => (
    <ol className="at-list">
      {list.map((i) => (
        <li key={i.id} onClick={() => open(p, i.id)} className={p.selected.has(i.id) ? "sel" : ""}>
          <Check p={p} id={i.id} />
          <span className="at-num">{String(++n).padStart(2, "0")}</span>
          <span className="at-title">{i.name}{i.favorite ? " ★" : ""}</span>
          <span className="at-meta">{i.minecraft} · {t(`loader.${i.loader}`)} · {duration(i.playtimeSecs)} · {i.lastPlayed ? relativeTime(i.lastPlayed) : t("library.neverPlayed")}</span>
        </li>
      ))}
    </ol>
  )} />;
}

/** Voxel: inventory slots with a tooltip card. */
function Slots(p: CollectionProps) {
  return <Groups p={p} render={(list) => (
    <div className="vx-slots">
      {list.map((i) => (
        <button key={i.id} className={`vx-slot filled ${p.selected.has(i.id) ? "sel" : ""}`} aria-label={i.name} onClick={() => open(p, i.id)}>
          <InstanceIcon icon={i.icon} id={i.id} />
          {i.favorite && <span className="vx-badge">★</span>}
          <span className="vx-tooltip"><b>{i.name}</b><br />{i.minecraft} · {i.loader}<br />{duration(i.playtimeSecs)}</span>
        </button>
      ))}
    </div>
  )} />;
}

/** Classic: one compact line per instance. */
function Lines(p: CollectionProps) {
  return <Groups p={p} render={(list) => (
    <div className="cl-list">
      {list.map((i) => (
        <div key={i.id} className={`cl-row ${p.selected.has(i.id) ? "sel" : ""}`} onClick={() => open(p, i.id)}>
          <Check p={p} id={i.id} />
          <InstanceIcon icon={i.icon} id={i.id} size="sm" />
          <span className="grow ellipsis">{i.name}{i.favorite ? " ★" : ""}</span>
          <span className="mono faint">{i.minecraft}</span>
          <LoaderBadge loader={i.loader} version={i.loaderVersion} />
          <span className="faint" style={{ width: 70, textAlign: "right" }}>{duration(i.playtimeSecs)}</span>
          {!p.selecting && <span onClick={(e) => e.stopPropagation()}><PlayButton id={i.id} size="sm" /></span>}
        </div>
      ))}
    </div>
  )} />;
}

/** The library presenter of each experience (Studio keeps the original grid and list views). */
export const COLLECTIONS: Partial<Record<ExperienceId, (p: CollectionProps) => ReactNode>> = {
  nexus: Covers,
  command: Table,
  atelier: Index,
  voxel: Slots,
  classic: Lines,
};
