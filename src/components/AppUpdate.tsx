import { useEffect } from "react";
import { ArrowDownCircle, Download, Globe } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button, Callout, Progress } from "./ui";
import { useApp } from "../store/app";
import { go } from "../store/nav";
import { busyReason, useUpdate } from "../store/update";
import { useT } from "../i18n";
import { bytes } from "../lib/format";
import { PROJECT } from "../lib/credits";

/** The newer release, when there is one (from the release check). */
function useNewerVersion(): string | null {
  const update = useApp((s) => s.launcherUpdate);
  return update?.newer ? update.latest : null;
}

/**
 * One-click update: downloads the signed package for this installation, verifies it,
 * installs it and restarts Vesper. Falls back to the website when this copy can't
 * replace itself (for example a package-manager or development build).
 */
export function UpdateAction({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const latest = useNewerVersion();
  const running = useApp((s) => s.running);
  const jobs = useApp((s) => s.jobs);
  const busy = busyReason(running, jobs);
  const readiness = useUpdate((s) => s.readiness);
  const preparing = useUpdate((s) => s.preparing);
  const prepareError = useUpdate((s) => s.prepareError);
  const progress = useUpdate((s) => s.progress);
  const prepare = useUpdate((s) => s.prepare);
  const install = useUpdate((s) => s.install);

  useEffect(() => {
    if (latest) void prepare(latest);
  }, [latest, prepare]);

  if (!latest) return null;

  if (progress && progress.phase !== "failed") {
    const fraction = progress.phase === "downloading" && progress.total ? progress.downloaded / progress.total : undefined;
    const label = { downloading: t("update.downloading"), installing: t("update.installing"), restarting: t("update.restarting") }[progress.phase];
    const packageInstall = readiness?.installer === "deb" || readiness?.installer === "rpm";
    return (
      <div className="col update-progress" aria-live="polite">
        <div className="row between small">
          <span style={{ fontWeight: 600 }}>{label}</span>
          {progress.phase === "downloading" && (
            <span className="muted">{bytes(progress.downloaded)}{progress.total ? ` / ${bytes(progress.total)}` : ""}</span>
          )}
        </div>
        <Progress value={fraction} indeterminate={fraction === undefined} />
        {progress.phase === "installing" && packageInstall && <div className="tiny faint">{t("update.passwordPrompt")}</div>}
      </div>
    );
  }

  const failed = progress?.phase === "failed" ? progress.message : null;
  const ready = !!readiness?.version && !readiness.blocked;
  const why = prepareError
    ? t("update.prepareFailed", { error: prepareError })
    : readiness?.blocked
      ? t(`update.blocked.${readiness.blocked}`)
      : null;

  return (
    <div className="col" style={{ gap: 8 }}>
      {ready || preparing ? (
        <div className="row wrap">
          <Button variant="primary" size={compact ? "sm" : undefined} icon={<Download size={15} />} loading={preparing} disabled={!!busy || preparing} onClick={() => void install()}>
            {failed ? t("update.retry") : t("update.now", { version: readiness?.version ?? latest })}
          </Button>
          {busy && !preparing && <span className="tiny faint">{t(`update.busy.${busy}`)}</span>}
          {!compact && !busy && !preparing && <span className="tiny faint">{t("update.nowHint")}</span>}
        </div>
      ) : (
        <div className="col" style={{ gap: 6 }}>
          <div className="row wrap">
            <Button variant="primary" size={compact ? "sm" : undefined} icon={<Globe size={15} />} onClick={() => void openUrl(PROJECT.website)}>{t("about.download")}</Button>
          </div>
          {why && !compact && <div className="tiny faint">{why}</div>}
        </div>
      )}
      {failed && <Callout tone="error" title={t("update.failed")}>{failed}</Callout>}
    </div>
  );
}

/** Title-bar hint that a new version is out; opens Settings → About. */
export function UpdatePill() {
  const t = useT();
  const latest = useNewerVersion();
  const progress = useUpdate((s) => s.progress);
  if (!latest) return null;
  const working = progress && progress.phase !== "failed";
  return (
    <button className="update-pill" onClick={() => go({ name: "settings", section: "about" })} title={t("about.available", { version: latest })} aria-label={t("about.available", { version: latest })}>
      <ArrowDownCircle size={14} />
      {working ? t("update.pillWorking") : t("update.pill")}
    </button>
  );
}
