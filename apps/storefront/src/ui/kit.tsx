import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import Link from "next/link";
import { ApiError } from "@nakul/api-client";
import { IconAlert, IconCheck } from "./icons";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/* ───────── Boutons ───────── */
type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANT: Record<Variant, string> = {
  primary: "bg-ocean-600 text-white hover:bg-ocean-700 active:bg-ocean-800 disabled:bg-ocean-200 disabled:text-white",
  secondary: "bg-white text-ocean-800 border border-line-strong hover:border-ocean-500 hover:bg-ocean-50 disabled:text-ink-mute disabled:border-line",
  ghost: "text-ink-soft hover:bg-mist-deep disabled:text-ink-mute",
  danger: "bg-bad text-white hover:opacity-90 disabled:opacity-50",
};
const SIZE = { md: "min-h-11 px-4 text-sm", lg: "min-h-12 px-6 text-base", sm: "min-h-9 px-3 text-sm" };
const base = "inline-flex items-center justify-center gap-2 rounded-ctl font-semibold transition-colors duration-fast disabled:cursor-not-allowed";

export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZE; loading?: boolean }) {
  return (
    <button {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={cx(base, SIZE[size], VARIANT[variant], className)}>
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function ButtonLink({ href, variant = "primary", size = "md", className, children, ...rest }: { href: string; variant?: Variant; size?: keyof typeof SIZE; className?: string; children: ReactNode; rel?: string }) {
  return <Link href={href} {...rest} className={cx(base, SIZE[size], VARIANT[variant], "no-underline", className)}>{children}</Link>;
}

export function Spinner({ small }: { small?: boolean }) {
  return <span role="status" aria-label="Chargement" className={cx("inline-block animate-spin rounded-full border-2 border-current border-t-transparent", small ? "h-4 w-4" : "h-8 w-8 text-ocean-600")} />;
}

/* ───────── États ───────── */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("skeleton", className)} />;
}

export function Loading({ label = "Chargement…" }: { label?: string }) {
  return <div role="status" className="flex items-center justify-center gap-3 py-16 text-ink-mute"><Spinner /><span>{label}</span></div>;
}

export function ErrorState({ error, onRetry, title = "Une erreur est survenue" }: { error: unknown; onRetry?: () => void; title?: string }) {
  const msg = error instanceof ApiError ? error.message : "Vérifiez votre connexion puis réessayez.";
  return (
    <div role="alert" className="mx-auto max-w-md rounded-panel border border-bad/30 bg-bad-bg p-6 text-center">
      <p className="font-display text-step-1 text-bad">{title}</p>
      <p className="mt-1 text-sm text-ink-soft">{msg}</p>
      {onRetry && <Button variant="secondary" className="mt-4" onClick={onRetry}>Réessayer</Button>}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-panel border border-dashed border-line-strong bg-white p-8 text-center">
      <p className="font-display text-step-1">{title}</p>
      {children && <div className="mt-2 text-sm text-ink-soft">{children}</div>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

const TONE: Record<Tone, string> = {
  neutral: "bg-mist-deep text-ink-soft", info: "bg-ocean-50 text-ocean-800", success: "bg-ok-bg text-ok", warning: "bg-warn-bg text-warn", danger: "bg-bad-bg text-bad",
};
/** Les badges portent toujours un texte : la couleur n'est jamais le seul signal. */
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", TONE[tone])}>{children}</span>;
}

export function Alert({ tone = "info", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  const Icon = tone === "success" ? IconCheck : tone === "danger" || tone === "warning" ? IconAlert : null;
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex gap-3 rounded-ctl px-4 py-3 text-sm", TONE[tone])}>
      {Icon && <Icon className="mt-0.5 shrink-0" />}
      <div>{title && <p className="font-semibold">{title}</p>}<div>{children}</div></div>
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-panel border border-line bg-white p-5", className)}>{children}</div>;
}

export function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="font-display text-step-2 font-bold">{children}</h1>{actions}</div>;
}

/* ───────── Formulaires ───────── */
interface FieldProps { label: string; error?: string | undefined; hint?: ReactNode }
const inputCls = "block min-h-11 w-full rounded-ctl border border-line-strong bg-white px-3 py-2 text-base text-ink placeholder:text-ink-mute focus:border-ocean-600 focus:outline-none focus:ring-2 focus:ring-ocean-200 disabled:bg-mist sm:text-sm";
const labelCls = "mb-1 block text-sm font-semibold text-ink-soft";

export const TextField = forwardRef<HTMLInputElement, FieldProps & InputHTMLAttributes<HTMLInputElement>>(function TextField({ label, error, hint, ...rest }, ref) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <input ref={ref} id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cx(inputCls, error && "border-bad")} {...rest} />
      {hint && !error && <p id={`${id}-h`} className="mt-1 text-xs text-ink-mute">{hint}</p>}
      {error && <p id={`${id}-e`} role="alert" className="mt-1 text-xs font-medium text-bad">{error}</p>}
    </div>
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ label, error, hint, ...rest }, ref) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <textarea ref={ref} id={id} rows={4} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cx(inputCls, error && "border-bad")} {...rest} />
      {hint && !error && <p id={`${id}-h`} className="mt-1 text-xs text-ink-mute">{hint}</p>}
      {error && <p id={`${id}-e`} role="alert" className="mt-1 text-xs font-medium text-bad">{error}</p>}
    </div>
  );
});

export const SelectField = forwardRef<HTMLSelectElement, FieldProps & SelectHTMLAttributes<HTMLSelectElement>>(function SelectField({ label, error, children, ...rest }, ref) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <select ref={ref} id={id} className={cx(inputCls, error && "border-bad")} {...rest}>{children}</select>
      {error && <p role="alert" className="mt-1 text-xs font-medium text-bad">{error}</p>}
    </div>
  );
});
