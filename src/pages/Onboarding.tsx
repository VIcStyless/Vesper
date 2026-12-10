import { useState } from "react";
import { Sparkles, LogIn, Palette, ArrowRight, Languages } from "lucide-react";
import { useApp } from "../store/app";
import { useT, languages } from "../i18n";
import { BUILTIN_THEMES } from "../theme/builtins";
import { Button, Modal, Segmented } from "../components/ui";
import { AUTHOR } from "../lib/credits";

export function Onboarding() {
  const t = useT();
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const [step, setStep] = useState(0);
  const finish = () => setPrefs({ onboarded: true });
  return (
    <Modal title={t("onboarding.title")} onClose={finish} size="wide" icon={<Sparkles size={20} />}
      footer={<>
        <span className="grow faint small">{step + 1} / 3</span>
        <Button variant="ghost" onClick={finish}>{t("onboarding.skip")}</Button>
        {step < 2 ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => setStep(step + 1)}>{t("common.next")}</Button>
          : <Button variant="primary" onClick={finish}>{t("onboarding.start")}</Button>}
      </>}>
      {step === 0 && (
        <div className="col">
          <p className="muted">{t("onboarding.intro")}</p>
          <div className="row small"><img src={AUTHOR.avatar} alt="" referrerPolicy="no-referrer" style={{ width: 28, height: 28, borderRadius: "50%" }} /><span className="muted">{t("onboarding.madeBy", { name: AUTHOR.name })}</span></div>
          <div className="row"><Languages size={18} /><strong>{t("settings.language")}</strong></div>
          {settings && (
            <Segmented label={t("settings.language")} value={settings.language} onChange={(l) => void saveSettings({ ...settings, language: l })}
              options={languages.map((l) => ({ id: l.code, label: l.name }))} />
          )}
        </div>
      )}
      {step === 1 && (
        <div className="col">
          <div className="row"><Palette size={18} /><strong>{t("onboarding.pickTheme")}</strong></div>
          <div className="grid auto-sm">
            {BUILTIN_THEMES.map((th) => (
              <button key={th.id} className={`card hover ${prefs.themeId === th.id ? "" : ""}`} style={{ padding: 0, overflow: "hidden", textAlign: "left", outline: prefs.themeId === th.id ? "2px solid var(--primary)" : undefined }}
                onClick={() => setPrefs({ themeId: th.id })} aria-pressed={prefs.themeId === th.id}>
                <div style={{ height: 54, background: `linear-gradient(135deg, ${th.tokens.playFrom}, ${th.tokens.playTo})` }} />
                <div style={{ padding: "8px 10px", background: th.tokens.bg, color: th.tokens.text }}>{th.name}</div>
              </button>
            ))}
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="col">
          <div className="row"><LogIn size={18} /><strong>{t("onboarding.account")}</strong></div>
          <p className="muted">{t("onboarding.accountBody")}</p>
          <Button variant="primary" icon={<LogIn size={16} />} onClick={() => { finish(); useApp.getState().set({ loginOpen: true }); }}>{t("accounts.signInMicrosoft")}</Button>
        </div>
      )}
    </Modal>
  );
}
