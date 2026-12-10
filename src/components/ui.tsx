import { useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import { X, Info, AlertTriangle, AlertCircle, CheckCircle2, Search } from "lucide-react";
import { useT } from "../i18n";

type BtnVariant = "default" | "primary" | "ghost" | "danger" | "play";
export function Button({
  variant = "default", size, icon, loading, children, className = "", ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "lg"; icon?: ReactNode; loading?: boolean }) {
  const cls = ["btn", variant !== "default" ? variant : "", size ?? "", !children ? "icon" : "", className].filter(Boolean).join(" ");
  return (
    <button type="button" className={cls} disabled={loading || rest.disabled} {...rest}>
      {loading ? <span className="spinner" style={{ width: 14, height: 14 }} /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, icon, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode; size?: "sm" | "lg"; variant?: BtnVariant }) {
  return <Button aria-label={label} title={label} icon={icon} variant={rest.variant ?? "ghost"} {...rest} />;
}

export function Card({ children, className = "", pad = true, onClick, ...rest }: { children: ReactNode; className?: string; pad?: boolean; onClick?: () => void } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`card ${pad ? "pad" : ""} ${onClick ? "hover" : ""} ${className}`}
      onClick={onClick}
      onKeyDown={onClick ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick()) : undefined}
      tabIndex={onClick ? 0 : undefined}
      role={onClick ? "button" : undefined}
      {...rest}
    >
      {children}
    </div>
  );
}

export function Badge({ children, tone }: { children: ReactNode; tone?: "primary" | "success" | "warning" | "danger" | string }) {
  return <span className={`badge ${tone ?? ""}`}>{children}</span>;
}

export function LoaderBadge({ loader, version }: { loader: string; version?: string | null }) {
  const names: Record<string, string> = { vanilla: "Vanilla", fabric: "Fabric", quilt: "Quilt", forge: "Forge", neoforge: "NeoForge" };
  return <span className={`badge loader-${loader}`}>{names[loader] ?? loader}{version ? ` ${version.replace(/^\d+(\.\d+)+-/, "")}` : ""}</span>;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span className="thumb" />
    </label>
  );
}

export function SettingRow({ title, desc, children }: { title: ReactNode; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="row-setting">
      <div className="grow">
        <div className="title">{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

export function Field({ label, hint, children, error }: { label: ReactNode; hint?: ReactNode; children: ReactNode; error?: string | null }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {error ? <span className="error-text">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

export function SearchInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  return (
    <div className="input-group grow" style={{ minWidth: 220 }}>
      <Search size={16} />
      <input className="input" value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode; icon?: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={`tab ${value === t.id ? "active" : ""}`} onClick={() => onChange(t.id)}>
          {t.icon}
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="badge">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} className={value === o.id ? "active" : ""} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, size, icon }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: "wide" | "xwide"; icon?: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () => Array.from(node?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter((e) => !e.hasAttribute("disabled"));
    (node?.querySelector<HTMLElement>("[autofocus]") ?? focusables()[1] ?? node)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
      if (e.key === "Tab") {
        const f = focusables();
        if (f.length === 0) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size ?? ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          {icon}
          <h2>{title}</h2>
          <IconButton label={t("common.close")} icon={<X size={18} />} onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Confirm({ title, body, confirmLabel, danger, onConfirm, onClose }: { title: string; body: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            className={danger ? "solid" : ""}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="muted">{body}</div>
    </Modal>
  );
}

export function Prompt({ title, label, initial = "", confirmLabel, onSubmit, onClose }: { title: string; label: string; initial?: string; confirmLabel: string; onSubmit: (v: string) => void | Promise<void>; onClose: () => void }) {
  const t = useT();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!v.trim()) return;
    setBusy(true);
    try {
      await onSubmit(v.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" loading={busy} disabled={!v.trim()} onClick={submit}>{confirmLabel}</Button></>}>
      <Field label={label}>
        <input className="input" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
      </Field>
    </Modal>
  );
}

export function Progress({ value, indeterminate }: { value?: number; indeterminate?: boolean }) {
  return (
    <div className={`progress ${indeterminate ? "indeterminate" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : Math.round((value ?? 0) * 100)}>
      <div style={{ width: `${Math.max(0, Math.min(1, value ?? 0)) * 100}%` }} />
    </div>
  );
}

export function Spinner({ large }: { large?: boolean }) {
  return <span className={`spinner ${large ? "lg" : ""}`} role="status" aria-label="Loading" />;
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="icon-wrap">{icon}</div>
      <h3>{title}</h3>
      {body && <p style={{ maxWidth: 440 }}>{body}</p>}
      {action}
    </div>
  );
}

export function Callout({ tone = "info", children, title }: { tone?: "info" | "warning" | "error" | "success"; children?: ReactNode; title?: ReactNode }) {
  const Icon = { info: Info, warning: AlertTriangle, error: AlertCircle, success: CheckCircle2 }[tone];
  return (
    <div className={`callout ${tone}`} role={tone === "error" ? "alert" : undefined}>
      <Icon size={18} />
      <div className="grow">
        {title && <div style={{ fontWeight: 600, marginBottom: children ? 2 : 0 }}>{title}</div>}
        {children && <div className="small muted">{children}</div>}
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { label: string; onClick: () => void } }) {
  return (
    <div>
      {back && (
        <button className="back-link" onClick={back.onClick}>
          ← {back.label}
        </button>
      )}
      <div className="page-header">
        <div className="titles">
          <h1>{title}</h1>
          {subtitle && <div className="subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Skeleton({ h = 16, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />;
}

/** Run an async action with a busy flag and toast on error. */
export function useAsync() {
  const [busy, setBusy] = useState(false);
  const run = async <R,>(fn: () => Promise<R>, onError?: (e: unknown) => void): Promise<R | undefined> => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      onError?.(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
