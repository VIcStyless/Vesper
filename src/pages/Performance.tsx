import { useEffect, useRef, useState } from "react";
import { Cpu, MemoryStick, Thermometer, HardDrive, MonitorSmartphone, Sparkles, Gamepad2, Info } from "lucide-react";
import { useApp } from "../store/app";
import { useT } from "../i18n";
import { api, errorMessage } from "../lib/ipc";
import type { Metrics, SystemInfo, Assessment, Recommendation } from "../lib/types";
import { bytes } from "../lib/format";
import { Button, Card, PageHeader, Progress, Spinner, Badge, Callout, Confirm } from "../components/ui";

function Spark({ data, max = 100 }: { data: number[]; max?: number }) {
  const w = 220, h = 46;
  const pts = data.map((v, i) => `${(i / Math.max(1, data.length - 1)) * w},${h - (Math.min(v, max) / max) * h}`).join(" ");
  return (
    <svg width="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ height: h }} aria-hidden>
      <polyline points={pts} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" />
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill="color-mix(in srgb, var(--primary) 18%, transparent)" />
    </svg>
  );
}

export default function Performance({ instance }: { instance?: string }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const instances = useApp((s) => s.instances);
  const running = useApp((s) => s.running);
  const jobs = useApp((s) => s.jobs);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const hist = useRef<{ cpu: number[]; ram: number[]; gpu: number[] }>({ cpu: [], ram: [], gpu: [] });
  const [target, setTarget] = useState(instance ?? instances[0]?.id ?? "");
  const [assess, setAssess] = useState<Assessment | null>(null);
  const [apply, setApply] = useState<Recommendation | null>(null);
  useEffect(() => { void api.systemInfo().then(setInfo); }, []);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const x = await api.systemMetrics();
        if (!alive) return;
        const h = hist.current;
        h.cpu = [...h.cpu, x.cpuPercent].slice(-60);
        h.ram = [...h.ram, (x.usedMemoryMb / x.totalMemoryMb) * 100].slice(-60);
        if (x.gpuBusyPercent !== null) h.gpu = [...h.gpu, x.gpuBusyPercent].slice(-60);
        setM(x);
      } catch { /* metrics are best effort */ }
    };
    void tick();
    const iv = setInterval(tick, 1500);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  useEffect(() => { setAssess(null); if (target) api.perfAssess(target).then(setAssess).catch(() => setAssess(null)); }, [target]);
  const downloadSpeed = Object.values(jobs).filter((j) => j.state === "running").reduce((a, j) => a + j.speedBps, 0);
  const inst = instances.find((i) => i.id === target);
  return (
    <div className="page">
      <PageHeader title={t("nav.performance")} subtitle={info ? `${info.cpuBrand} · ${info.cpuCores}C/${info.cpuThreads}T · ${bytes(info.totalMemoryMb * 1048576)}` : undefined} />
      {!m ? <Spinner /> : (
        <div className="grid cols-3">
          <Card><div className="card-title"><Cpu size={16} /><h3>CPU</h3><Badge>{m.cpuPercent.toFixed(0)}%</Badge></div><Spark data={hist.current.cpu} />
            <div className="row" style={{ gap: 2, marginTop: 8 }}>{m.perCore.map((c, i) => <div key={i} title={`#${i}: ${c.toFixed(0)}%`} style={{ flex: 1, height: 18, borderRadius: 3, background: `color-mix(in srgb, var(--primary) ${Math.round(c)}%, var(--surface-hover))` }} />)}</div></Card>
          <Card><div className="card-title"><MemoryStick size={16} /><h3>{t("perf.memory")}</h3><Badge>{bytes(m.usedMemoryMb * 1048576)} / {bytes(m.totalMemoryMb * 1048576)}</Badge></div><Spark data={hist.current.ram} />
            {m.swapUsedMb > 0 && <div className="tiny faint">{t("perf.swap", { size: bytes(m.swapUsedMb * 1048576) })}</div>}</Card>
          <Card><div className="card-title"><MonitorSmartphone size={16} /><h3>GPU</h3>{m.gpuBusyPercent !== null && <Badge>{m.gpuBusyPercent}%</Badge>}</div>
            {m.gpuBusyPercent !== null ? <Spark data={hist.current.gpu} /> : <div className="small muted">{t("perf.gpuUnavailable")}</div>}
            {m.gpuMemoryUsedMb !== null && <div className="tiny faint">{t("perf.vram", { size: bytes(m.gpuMemoryUsedMb * 1048576) })}</div>}
            <div className="tiny faint" style={{ marginTop: 6 }}>{info?.gpus.join(" · ")}</div></Card>
          <Card><div className="card-title"><Gamepad2 size={16} /><h3>{t("perf.game")}</h3></div>
            {m.processes.length === 0 ? <div className="small muted">{t("perf.noGame")}</div> : m.processes.map((p) => {
              const id = Object.entries(running).find(([, r]) => r.pid === p.pid)?.[0];
              return <div key={p.pid} className="col" style={{ gap: 4 }}><strong className="small">{instances.find((i) => i.id === id)?.name ?? `PID ${p.pid}`}</strong>
                <div className="row between small"><span>CPU</span><span>{p.cpuPercent.toFixed(0)}%</span></div>
                <div className="row between small"><span>{t("perf.memory")}</span><span>{bytes(p.memoryMb * 1048576)}</span></div></div>;
            })}
            <div className="tiny faint" style={{ marginTop: 8 }}><Info size={11} /> {t("perf.fpsNote")}</div></Card>
          <Card><div className="card-title"><Thermometer size={16} /><h3>{t("perf.temperatures")}</h3></div>
            {m.temperatures.length === 0 ? <div className="small muted">{t("perf.noSensors")}</div> : m.temperatures.slice(0, 6).map(([l, v]) => <div key={l} className="row between small"><span className="ellipsis">{l}</span><span style={{ color: v > 85 ? "var(--danger)" : v > 70 ? "var(--warning)" : undefined }}>{v.toFixed(0)} °C</span></div>)}</Card>
          <Card><div className="card-title"><HardDrive size={16} /><h3>{t("perf.disks")}</h3>{downloadSpeed > 0 && <Badge tone="primary">↓ {bytes(downloadSpeed)}/s</Badge>}</div>
            {m.disks.slice(0, 4).map((d) => <div key={d.mount} className="meter" style={{ marginBottom: 6 }}><div className="row between small"><span className="ellipsis">{d.mount}</span><span>{bytes(d.available)} {t("perf.free")}</span></div><Progress value={1 - d.available / d.total} /></div>)}</Card>
        </div>
      )}

      <div className="section">
        <div className="row"><h2 className="grow"><Sparkles size={18} /> {t("perf.assistant")}</h2>
          <select className="select" style={{ width: 260 }} value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t("perf.instance")}>
            {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </div>
        <div className="small muted" style={{ margin: "6px 0 12px" }}>{t("perf.assistantHint")}</div>
        {!target ? <Callout tone="info">{t("perf.noInstances")}</Callout> : !assess ? <Spinner /> : (
          <div className="col">
            <Card className="row wrap" style={{ gap: 30 }}>
              <div className="stat"><span className="value">{assess.allocatedMb} MB</span><span className="label">{t("perf.allocated")}</span></div>
              <div className="stat"><span className="value">{assess.recommendedMb} MB</span><span className="label">{t("perf.recommended")}</span></div>
              <div className="stat"><span className="value">{assess.modCount}</span><span className="label">{t("instance.mods")}</span></div>
              <div className="stat"><span className="value">{t(`perf.profile.${assess.recommendedProfile}`)}</span><span className="label">{t("perf.suggestedProfile")}</span></div>
            </Card>
            {assess.recommendations.length === 0 ? <Callout tone="success">{t("perf.allGood")}</Callout> : assess.recommendations.map((r, i) => (
              <Card key={i}><div className="row" style={{ alignItems: "flex-start" }}>
                <Badge tone={r.severity === "error" ? "danger" : r.severity === "warning" ? "warning" : undefined}>{t(`perf.severity.${r.severity}`)}</Badge>
                <div className="grow"><strong>{r.title}</strong><div className="small muted">{r.explanation}</div></div>
                {r.change && <Button size="sm" onClick={() => setApply(r)}>{t("common.apply")}</Button>}
              </div></Card>
            ))}
            <div className="tiny faint">{t("perf.honesty")}</div>
          </div>
        )}
      </div>
      {apply && inst && (
        <Confirm title={t("perf.applyTitle")} body={`${apply.title}: ${describeChange(apply.change ?? "", t)}`} confirmLabel={t("common.apply")} onClose={() => setApply(null)}
          onConfirm={async () => {
            const c = apply.change ?? "";
            const next = { ...inst, java: { ...inst.java } };
            if (c.startsWith("memory:")) next.java.maxMemoryMb = Number(c.slice(7));
            else if (c.startsWith("profile:")) next.performanceProfile = c.slice(8);
            else if (c === "jvm:clear") next.java.jvmArgs = "";
            try { await api.saveInstance(next); await useApp.getState().refreshInstances(); setAssess(await api.perfAssess(inst.id)); toast({ level: "success", title: t("common.saved") }); } catch (e) { toast({ level: "error", title: t("common.failed"), body: errorMessage(e) }); }
          }} />
      )}
    </div>
  );
}

function describeChange(c: string, t: (k: string, v?: Record<string, string | number>) => string) {
  if (c.startsWith("memory:")) return t("perf.change.memory", { mb: c.slice(7) });
  if (c.startsWith("profile:")) return t("perf.change.profile", { name: t(`perf.profile.${c.slice(8)}`) });
  if (c === "jvm:clear") return t("perf.change.jvmClear");
  return c;
}
