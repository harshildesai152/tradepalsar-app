"use client";

/**
 * Trade Pulsar UI primitives. Every screen is built from these so spacing,
 * radius, type and states stay consistent. Colours come from globals.css tokens.
 */
import clsx from "clsx";
import { forwardRef, useEffect, useId, useRef } from "react";
import { AlertTriangle, Inbox, Loader2, X } from "lucide-react";
import { STATUS_LABEL, initials } from "@/lib/format";

export const cx = clsx;

const BTN = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-900 disabled:bg-brand-200",
  secondary: "bg-canvas text-ink border border-line hover:border-line-strong hover:bg-surface disabled:text-faint",
  ghost: "text-ink-2 hover:bg-surface-2 disabled:text-faint",
  danger: "bg-sell text-white hover:brightness-95 disabled:opacity-50",
  buy: "bg-buy text-white hover:brightness-95",
};
const SIZE = { sm: "h-8 px-3 text-[13px] gap-1.5", md: "h-10 px-4 text-sm gap-2", lg: "h-12 px-5 text-[15px] gap-2" };

export const Button = forwardRef(function Button(
  { variant = "primary", size = "md", loading = false, className, children, icon: Icon, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center rounded-md font-medium transition-colors select-none disabled:cursor-not-allowed",
        BTN[variant], SIZE[size], className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </button>
  );
});

export function Field({ label, hint, error, children, required, htmlFor }) {
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink-2">
          {label}
          {required && <span className="text-sell"> *</span>}
        </label>
      )}
      {children}
      {error ? <p className="text-[12.5px] text-sell" role="alert">{error}</p> : hint ? <p className="text-[12.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

const INPUT =
  "w-full rounded-md border border-line bg-canvas px-3 text-sm text-ink placeholder:text-faint transition-colors " +
  "hover:border-line-strong focus:border-brand-500 focus:outline-none focus:shadow-[var(--shadow-focus)] disabled:bg-surface disabled:text-muted";

export const Input = forwardRef(function Input({ className, invalid, ...rest }, ref) {
  return <input ref={ref} className={cx(INPUT, "h-10", invalid && "border-sell", className)} {...rest} />;
});

export const Textarea = forwardRef(function Textarea({ className, invalid, ...rest }, ref) {
  return <textarea ref={ref} className={cx(INPUT, "py-2.5 min-h-24 resize-y", invalid && "border-sell", className)} {...rest} />;
});

export const Select = forwardRef(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cx(INPUT, "h-10 pr-8 appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat", className)}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2366758c' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
      {...rest}>
      {children}
    </select>
  );
});

export function Checkbox({ label, description, className, ...rest }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cx("flex items-start gap-3 cursor-pointer", className)}>
      <input id={id} type="checkbox" className="mt-0.5 size-4 rounded border-line-strong accent-brand-600" {...rest} />
      <span className="text-sm">
        <span className="text-ink">{label}</span>
        {description && <span className="block text-[12.5px] text-muted mt-0.5">{description}</span>}
      </span>
    </label>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <div className="text-sm text-ink">{label}</div>
        {description && <div className="text-[12.5px] text-muted mt-0.5">{description}</div>}
      </div>
      <button
        type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", checked ? "bg-brand-600" : "bg-line-strong")}
      >
        <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5.5" : "translate-x-0.5")} />
      </button>
    </div>
  );
}

export function Card({ className, children, padded = true, as: As = "div", ...rest }) {
  return (
    <As className={cx("rounded-lg border border-line bg-canvas shadow-[var(--shadow-card)]", padded && "p-4 sm:p-5", className)} {...rest}>
      {children}
    </As>
  );
}

export function SectionTitle({ title, action, subtitle }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <div>
        <h2 className="font-display text-[15px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between mb-5 sm:mb-6">
      <div className="min-w-0">
        {back}
        <h1 className="font-display text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink truncate">{title}</h1>
        {subtitle && <p className="text-sm text-muted mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const BADGE = {
  neutral: "bg-surface-2 text-ink-2",
  brand: "bg-brand-50 text-brand-700",
  buy: "bg-buy-bg text-buy",
  sell: "bg-sell-bg text-sell",
  warn: "bg-warn-bg text-warn",
  outline: "border border-line text-ink-2",
};

export function Badge({ tone = "neutral", className, children, dot }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-semibold tracking-wide whitespace-nowrap", BADGE[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

const STATUS_TONE = {
  DRAFT: "neutral", PUBLISHED: "brand", ACTIVE: "brand", MODIFIED: "warn", TARGET_HIT: "buy", SL_HIT: "sell",
  CANCELLED: "sell", EXPIRED: "neutral", CLOSED: "neutral",
};

export function StatusBadge({ status }) {
  const live = ["PUBLISHED", "ACTIVE", "MODIFIED"].includes(status);
  return <Badge tone={STATUS_TONE[status] || "neutral"} dot={live}>{STATUS_LABEL[status] || status}</Badge>;
}

export function DirectionPill({ direction, size = "md" }) {
  const buy = direction === "BUY";
  return (
    <span className={cx("inline-flex items-center justify-center rounded-md font-bold tracking-wider",
      size === "lg" ? "h-8 px-3 text-sm" : "h-6 px-2 text-[11.5px]", buy ? "bg-buy text-white" : "bg-sell text-white")}>
      {direction}
    </span>
  );
}

export function Avatar({ name, size = 36, tone = "brand" }) {
  return (
    <span
      className={cx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        tone === "brand" ? "bg-brand-50 text-brand-700" : "bg-surface-2 text-ink-2")}
      style={{ width: size, height: size, fontSize: Math.max(11, size * 0.36) }} aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function Skeleton({ className }) {
  return <div className={cx("animate-pulse rounded-md bg-surface-2", className)} aria-hidden />;
}

export function LoadingList({ rows = 4 }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-20 w-full" />)}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, body, action }) {
  return (
    <div className="flex flex-col items-center text-center py-12 px-6">
      <span className="mb-3 inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted"><Icon className="size-5" /></span>
      <p className="font-medium text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <div className="flex flex-col items-center text-center py-10 px-6">
      <span className="mb-3 inline-flex size-12 items-center justify-center rounded-full bg-sell-bg text-sell"><AlertTriangle className="size-5" /></span>
      <p className="font-medium text-ink">Couldn&apos;t load this</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{error?.message || "Something went wrong."}</p>
      {onRetry && <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Alert({ tone = "info", title, children, className }) {
  const tones = { info: "bg-info-bg text-brand-900 border-brand-100", warn: "bg-warn-bg text-warn border-[#f5dfb5]", danger: "bg-sell-bg text-sell border-[#f6c9ce]", success: "bg-buy-bg text-buy border-[#bfe5d4]" };
  return (
    <div className={cx("rounded-md border px-3.5 py-3 text-[13.5px]", tones[tone], className)} role={tone === "danger" ? "alert" : "status"}>
      {title && <p className="font-semibold mb-0.5">{title}</p>}
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, size = "md" }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement;
    const onKey = (e) => e.key === "Escape" && onClose?.();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    setTimeout(() => ref.current?.querySelector("input,textarea,select,button")?.focus(), 30);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  const width = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl" }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={ref} className={cx("relative w-full max-h-[92dvh] overflow-y-auto rounded-t-xl sm:rounded-xl bg-canvas shadow-[var(--shadow-raised)] animate-in", width)}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-canvas px-5 py-4">
          <h2 className="font-display text-base font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1.5 text-muted hover:bg-surface-2" aria-label="Close"><X className="size-4" /></button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="sticky bottom-0 flex flex-col-reverse gap-2 border-t border-line bg-canvas px-5 py-3 sm:flex-row sm:justify-end safe-bottom">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, children, confirmLabel = "Confirm", tone = "primary", loading, disabled }) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm" footer={
      <>
        <Button variant="secondary" onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant={tone === "danger" ? "danger" : "primary"} onClick={onConfirm} loading={loading} disabled={disabled}>{confirmLabel}</Button>
      </>
    }>
      <div className="text-sm text-ink-2 leading-relaxed">{children}</div>
    </Modal>
  );
}

export function Tabs({ tabs, value, onChange, className }) {
  return (
    <div className={cx("flex gap-1 overflow-x-auto rounded-md bg-surface-2 p-1 scrollbar-thin", className)} role="tablist">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cx("whitespace-nowrap rounded-[7px] px-3 py-1.5 text-[13px] font-medium transition-colors",
            value === t.value ? "bg-canvas text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}>
          {t.label}
          {t.count ? <span className="ml-1.5 rounded-full bg-brand-600 px-1.5 text-[11px] text-white">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, icon: Icon }) {
  return (
    <Card className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[12.5px] font-medium text-muted">
        <span>{label}</span>
        {Icon && <Icon className="size-4 text-faint" aria-hidden />}
      </div>
      <div className="num text-2xl font-semibold text-ink">{value ?? "—"}</div>
      {hint && <div className="text-[12px] text-muted">{hint}</div>}
    </Card>
  );
}

export function Table({ columns, rows, empty, onRowClick, rowKey = "id" }) {
  if (!rows?.length) return empty || null;
  return (
    <div className="overflow-x-auto rounded-lg border border-line scrollbar-thin">
      <table className="w-full text-sm">
        <thead className="bg-surface text-left text-[12px] uppercase tracking-wide text-muted">
          <tr>{columns.map((c) => <th key={c.key} className={cx("px-4 py-2.5 font-semibold whitespace-nowrap", c.className)}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r[rowKey]} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx("bg-canvas", onRowClick && "cursor-pointer hover:bg-surface")}>
              {columns.map((c) => <td key={c.key} className={cx("px-4 py-3 align-middle", c.className)}>{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Funnel({ data }) {
  if (!data) return null;
  const total = data.recipients || data.published || 0;
  const steps = [
    ["Sent", data.recipients ?? data.published],
    ["Dispatched", data.dispatched],
    ["Delivered", data.delivered],
    ["Opened", data.opened],
    ["Acknowledged", data.acknowledged],
  ].filter(([, v]) => v !== undefined);
  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
      {steps.map(([label, v]) => (
        <div key={label} className="rounded-md bg-surface px-3 py-2.5">
          <div className="text-[11.5px] font-medium text-muted">{label}</div>
          <div className="num text-lg font-semibold">{v ?? 0}</div>
          <div className="mt-1.5 h-1 rounded-full bg-surface-2">
            <div className="h-1 rounded-full bg-brand-500" style={{ width: `${total ? Math.round(((v || 0) / total) * 100) : 0}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
