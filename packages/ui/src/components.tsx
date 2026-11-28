import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ApiError } from "@nakul/api-client";
import type { Tone } from "./format.js";

const cx = (...c: Array<string | false | undefined>) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANT: Record<Variant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-300",
  secondary: "bg-white text-brand-700 border border-brand-200 hover:bg-brand-50 disabled:text-slate-400",
  ghost: "text-slate-700 hover:bg-slate-100 disabled:text-slate-400",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300",
};

export function Button({ variant = "primary", loading, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx("inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed", VARIANT[variant], className)}
    >
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <span role="status" aria-label="Chargement" className={cx("inline-block animate-spin rounded-full border-2 border-current border-t-transparent", small ? "h-4 w-4" : "h-8 w-8 text-brand-600")} />;
}

export function Loading({ label = "Chargement…" }: { label?: string }) {
  return <div className="flex items-center justify-center gap-3 py-16 text-slate-600"><Spinner /><span>{label}</span></div>;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : "Une erreur est survenue.";
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 p-6 text-center">
      <p className="font-semibold text-red-800">Oups</p>
      <p className="mt-1 text-sm text-red-700">{msg}</p>
      {onRetry && <Button variant="secondary" className="mt-4" onClick={onRetry}>Réessayer</Button>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-dashed border-slate-300 p-10 text-center">
      <p className="font-semibold text-slate-800">{title}</p>
      {children && <div className="mt-2 text-sm text-slate-600">{children}</div>}
    </div>
  );
}

const TONE: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-700", info: "bg-brand-50 text-brand-700", success: "bg-emerald-50 text-emerald-700",
  warning: "bg-amber-50 text-amber-800", danger: "bg-red-50 text-red-700",
};
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", TONE[tone])}>{children}</span>;
}

export function Alert({ tone = "info", children }: { tone?: Tone; children: ReactNode }) {
  return <div role={tone === "danger" ? "alert" : "status"} className={cx("rounded-lg px-4 py-3 text-sm", TONE[tone])}>{children}</div>;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-xl border border-slate-200 bg-white p-5 shadow-sm", className)}>{children}</div>;
}

export function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight">{children}</h1>{actions}</div>;
}

interface FieldProps { label: string; error?: string | undefined; hint?: string }
const inputCls = "block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 focus:border-brand-600 focus:ring-1 focus:ring-brand-600 disabled:bg-slate-50";

export const TextField = forwardRef<HTMLInputElement, FieldProps & InputHTMLAttributes<HTMLInputElement>>(function TextField({ label, error, hint, ...rest }, ref) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <input ref={ref} id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cx(inputCls, error && "border-red-500")} {...rest} />
      {hint && !error && <p id={`${id}-h`} className="mt-1 text-xs text-slate-600">{hint}</p>}
      {error && <p id={`${id}-e`} role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ label, error, hint, ...rest }, ref) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <textarea ref={ref} id={id} rows={4} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined} className={cx(inputCls, error && "border-red-500")} {...rest} />
      {hint && !error && <p className="mt-1 text-xs text-slate-600">{hint}</p>}
      {error && <p id={`${id}-e`} role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
});

export const SelectField = forwardRef<HTMLSelectElement, FieldProps & SelectHTMLAttributes<HTMLSelectElement>>(function SelectField({ label, error, children, ...rest }, ref) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <select ref={ref} id={id} className={cx(inputCls, error && "border-red-500")} {...rest}>{children}</select>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
});

/** Visuel de remplacement (aucune image distante) : dégradé bleu + initiale. */
export function ProductPlaceholder({ title, className }: { title: string; className?: string }) {
  return (
    <div role="img" aria-label={`Visuel indisponible : ${title}`} className={cx("flex aspect-[4/3] items-center justify-center rounded-lg bg-gradient-to-br from-brand-50 to-brand-200 text-4xl font-bold text-brand-600", className)}>
      {title.trim().charAt(0).toUpperCase()}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Card>
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-600">{hint}</p>}
    </Card>
  );
}
