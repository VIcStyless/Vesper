import { lazy, Suspense, useEffect, useState } from "react";
import { LayoutDashboard, Boxes, Globe, Server, Image, ScrollText, History, Stethoscope, Settings2, Star } from "lucide-react";
import { useApp } from "../../store/app";
import { useNav } from "../../store/nav";
import { useT } from "../../i18n";
import { api } from "../../lib/ipc";
import type { Instance } from "../../lib/types";
import { Tabs, Spinner, Empty, Badge, LoaderBadge, IconButton } from "../../components/ui";
import { PlayButton } from "../../components/Shell";
import { InstanceIcon } from "../../components/InstanceIcon";
import Overview from "./Overview";

const Content = lazy(() => import("./Content"));
const Worlds = lazy(() => import("./Worlds"));
const InstServers = lazy(() => import("./InstServers"));
const Screenshots = lazy(() => import("./Screenshots"));
const Logs = lazy(() => import("./Logs"));
const Snapshots = lazy(() => import("./Snapshots"));
const Analyzer = lazy(() => import("./Analyzer"));
const InstSettings = lazy(() => import("./InstSettings"));

type Tab = "overview" | "content" | "worlds" | "servers" | "screenshots" | "logs" | "snapshots" | "analyzer" | "settings";

export default function InstancePage({ id, tab: initialTab }: { id: string; tab?: string }) {
  const t = useT();
  const inst = useApp((s) => s.instances.find((i) => i.id === id));
  const back = useNav((s) => s.back);
  const [tab, setTab] = useState<Tab>((initialTab as Tab) ?? "overview");
  const [loaded, setLoaded] = useState<Instance | null>(null);
  useEffect(() => { if (!inst) void api.instance(id).then(setLoaded).catch(() => setLoaded(null)); }, [id, inst]);
  const i = inst ?? loaded;
  if (!i) return <div className="page"><Empty icon={<Boxes size={26} />} title={t("instance.notFound")} /></div>;
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: t("instance.tab.overview"), icon: <LayoutDashboard size={15} /> },
    { id: "content", label: t("instance.tab.content"), icon: <Boxes size={15} /> },
    { id: "worlds", label: t("instance.tab.worlds"), icon: <Globe size={15} /> },
    { id: "servers", label: t("instance.tab.servers"), icon: <Server size={15} /> },
    { id: "screenshots", label: t("instance.tab.screenshots"), icon: <Image size={15} /> },
    { id: "logs", label: t("instance.tab.logs"), icon: <ScrollText size={15} /> },
    { id: "snapshots", label: t("instance.tab.snapshots"), icon: <History size={15} /> },
    { id: "analyzer", label: t("instance.tab.analyzer"), icon: <Stethoscope size={15} /> },
    { id: "settings", label: t("instance.tab.settings"), icon: <Settings2 size={15} /> },
  ];
  return (
    <div className="page">
      <button className="back-link" onClick={back}>← {t("common.back")}</button>
      <div className="row" style={{ gap: 18, marginBottom: 18, alignItems: "center" }}>
        <InstanceIcon icon={i.icon} id={i.id} size="lg" />
        <div className="grow">
          <div className="row">
            <h1 className="ellipsis">{i.name}</h1>
            <IconButton label={t("library.favorite")} icon={<Star size={18} fill={i.favorite ? "var(--accent)" : "none"} color={i.favorite ? "var(--accent)" : "currentColor"} />}
              onClick={() => void api.saveInstance({ ...i, favorite: !i.favorite }).then(() => useApp.getState().refreshInstances())} />
          </div>
          <div className="row wrap" style={{ marginTop: 6 }}>
            <Badge>{t("instance.minecraft")} {i.minecraft}</Badge>
            <LoaderBadge loader={i.loader} version={i.loaderVersion} />
            {i.modpack && <Badge tone="primary">{i.modpack.name} {i.modpack.versionName}</Badge>}
            {i.group && <Badge>{i.group}</Badge>}
            {i.tags.map((x) => <Badge key={x}>#{x}</Badge>)}
          </div>
        </div>
        <PlayButton id={i.id} size="lg" />
      </div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <Suspense fallback={<Spinner />}>
        {tab === "overview" && <Overview inst={i} onTab={(x) => setTab(x as Tab)} />}
        {tab === "content" && <Content inst={i} />}
        {tab === "worlds" && <Worlds inst={i} />}
        {tab === "servers" && <InstServers inst={i} />}
        {tab === "screenshots" && <Screenshots inst={i} />}
        {tab === "logs" && <Logs inst={i} />}
        {tab === "snapshots" && <Snapshots inst={i} />}
        {tab === "analyzer" && <Analyzer inst={i} onTab={(x) => setTab(x as Tab)} />}
        {tab === "settings" && <InstSettings inst={i} />}
      </Suspense>
    </div>
  );
}
