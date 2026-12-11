import { Sparkles } from "lucide-react";
import { useApp } from "../store/app";
import { useT } from "../i18n";
import { Card, SettingRow, Toggle, Segmented, Callout } from "../components/ui";
import { PARTICLE_STYLES, type ParticleChoice } from "./particles";
import type { FxPrefs } from "../store/prefs";

/** Settings → Appearance → Effects. */
export function EffectsSettings() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const fx = (k: keyof FxPrefs, v: boolean) => setPrefs({ fx: { ...prefs.fx, [k]: v } });
  const systemReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const still = prefs.reducedMotion || systemReduced;
  return (
    <Card style={{ marginTop: 14 }}>
      <div className="card-title"><Sparkles size={17} /><h3>{t("fx.title")}</h3></div>
      {still && <Callout tone="info" title={t("fx.reducedTitle")}>{t("fx.reducedBody")}</Callout>}
      <SettingRow title={t("fx.particles")} desc={t("fx.particlesDesc")}>
        <select className="select" aria-label={t("fx.particles")} value={prefs.particles} onChange={(e) => setPrefs({ particles: e.target.value as ParticleChoice })}>
          <option value="auto">{t("fx.style.auto")}</option>
          {PARTICLE_STYLES.map((s) => <option key={s} value={s}>{t(`fx.style.${s}`)}</option>)}
          <option value="none">{t("fx.style.none")}</option>
        </select>
      </SettingRow>
      <SettingRow title={t("fx.density")} desc={t("fx.densityDesc")}>
        <Segmented label={t("fx.density")} value={prefs.particleDensity} onChange={(v) => setPrefs({ particleDensity: v })}
          options={[{ id: "low", label: t("fx.density.low") }, { id: "medium", label: t("fx.density.medium") }, { id: "high", label: t("fx.density.high") }]} />
      </SettingRow>
      <SettingRow title={t("fx.interactive")} desc={t("fx.interactiveDesc")}><Toggle label={t("fx.interactive")} checked={prefs.particlesInteractive} onChange={(v) => setPrefs({ particlesInteractive: v })} /></SettingRow>
      <SettingRow title={t("fx.bursts")} desc={t("fx.burstsDesc")}><Toggle label={t("fx.bursts")} checked={prefs.fx.bursts} onChange={(v) => fx("bursts", v)} /></SettingRow>
      <SettingRow title={t("fx.spotlight")} desc={t("fx.spotlightDesc")}><Toggle label={t("fx.spotlight")} checked={prefs.fx.spotlight} onChange={(v) => fx("spotlight", v)} /></SettingRow>
      <SettingRow title={t("fx.ripple")} desc={t("fx.rippleDesc")}><Toggle label={t("fx.ripple")} checked={prefs.fx.ripple} onChange={(v) => fx("ripple", v)} /></SettingRow>
      <SettingRow title={t("fx.glow")} desc={t("fx.glowDesc")}><Toggle label={t("fx.glow")} checked={prefs.fx.glow} onChange={(v) => fx("glow", v)} /></SettingRow>
      <SettingRow title={t("fx.pauseInGame")} desc={t("fx.pauseInGameDesc")}><Toggle label={t("fx.pauseInGame")} checked={prefs.fx.pauseInGame} onChange={(v) => fx("pauseInGame", v)} /></SettingRow>
    </Card>
  );
}
