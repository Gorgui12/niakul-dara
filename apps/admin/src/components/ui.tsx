import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ApiError } from "@nakul/api-client";
import { Alert, Button, Card } from "@nakul/ui";
import { Deco, ICONS, iconForText, toneForText } from "./icons.js";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded-lg bg-mist-deep", className)} />;
}
export function PageSkeleton({ label = "Chargement…" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-4">
      <Skeleton className="h-8 w-48" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      <Skeleton className="h-56" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

export const isForbidden = (e: unknown) => e instanceof ApiError && e.status === 403;
export const isExpired = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.code === "UNAUTHENTICATED");

export function Forbidden({ title }: { title: string }) {
  return (
    <div role="alert">
      <h1 className="mb-3 flex items-center gap-2.5 text-2xl font-bold"><Deco icon={ICONS.ShieldX} size={24} className="shrink-0 text-red-600" />{title}</h1>
      <Card>
        <div className="flex items-center gap-2"><Deco icon={ICONS.ShieldX} size={20} className="shrink-0 text-red-600" /><p className="font-semibold">Accès non autorisé</p></div>
        <p className="mt-1 text-sm text-ink-soft">Votre rôle ne donne pas accès à ce module. Si c'est une erreur, demandez à un super administrateur d'ajuster votre rôle.</p>
      </Card>
    </div>
  );
}

export function SessionExpired() {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-6 text-center">
      <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-amber-100 text-amber-800"><Deco icon={ICONS.Clock} size={24} /></div>
      <p className="font-semibold text-amber-900">Votre session a expiré</p>
      <p className="mt-1 text-sm text-amber-900">Reconnectez-vous pour continuer. Rien n'a été perdu côté serveur.</p>
      <Link className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white" to="/connexion"><Deco icon={ICONS.LogIn} size={16} />Se reconnecter</Link>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : "Une erreur est survenue.";
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 p-6 text-center">
      <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-red-100 text-red-700"><Deco icon={ICONS.AlertTriangle} size={24} /></div>
      <p className="font-semibold text-red-800">Oups</p>
      <p className="mt-1 text-sm text-red-700">{msg}</p>
      {onRetry && <Button variant="secondary" className="mt-4" onClick={onRetry}><Deco icon={ICONS.RefreshCw} size={16} />Réessayer</Button>}
    </div>
  );
}

export function EmptyState({ title, icon, children }: { title: string; icon?: LucideIcon; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-dashed border-slate-300 p-10 text-center">
      <div className={cx("mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full", toneForText(title))}><Deco icon={icon ?? iconForText(title, ICONS.Inbox)} size={24} /></div>
      <p className="font-semibold text-slate-800">{title}</p>
      {children && <div className="mt-2 text-sm text-slate-600">{children}</div>}
    </div>
  );
}

/** États communs d'une requête : chargement, boutique non validée, session expirée, erreur avec relance. */
export function QueryBoundary<T>({ q, title, skeleton, children }: { q: UseQueryResult<T>; title: string; skeleton?: ReactNode; children: (data: T) => ReactNode }) {
  if (q.isLoading) return <>{skeleton ?? <PageSkeleton />}</>;
  if (isForbidden(q.error)) return <Forbidden title={title} />;
  if (isExpired(q.error)) return <SessionExpired />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <>{children(q.data as T)}</>;
}

export function Page({ title, icon, actions, children }: { title: string; icon?: LucideIcon; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="flex items-center gap-2.5 text-2xl font-bold"><Deco icon={icon ?? iconForText(title)} size={24} className="shrink-0 text-brand-600" />{title}</h1>{actions}</div>
      {children}
    </div>
  );
}

export function Section({ title, hint, children, actions }: { title: string; hint?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={iconForText(title)} size={19} className="shrink-0 text-brand-600" />{title}</h2>{hint && <p className="text-sm text-ink-mute">{hint}</p>}</div>{actions}</div>
      {children}
    </section>
  );
}

export function Kpi({ label, value, note, strong, icon }: { label: string; value: ReactNode; note?: ReactNode; strong?: boolean; icon?: LucideIcon }) {
  return (
    <Card className={cx("p-4", strong && "border-brand-200 bg-brand-50")}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-ink-mute">{label}</p>
        <span className={cx("shrink-0 rounded-lg p-1.5", toneForText(label))}><Deco icon={icon ?? iconForText(label)} size={18} /></span>
      </div>
      <p className="tabular mt-1 text-2xl font-bold">{value}</p>
      {note && <p className="mt-1 text-xs text-ink-mute">{note}</p>}
    </Card>
  );
}

/** Pagination par décalage ; la page courante vit dans l'URL. */
export function Pager({ total, limit, offset, onOffset }: { total: number; limit: number; offset: number; onOffset: (n: number) => void }) {
  if (total <= limit) return null;
  const page = Math.floor(offset / limit) + 1, pages = Math.ceil(total / limit);
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 text-sm">
      <Button variant="secondary" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - limit))}><Deco icon={ICONS.ChevronLeft} size={16} />Précédent</Button>
      <span aria-live="polite">Page {page} sur {pages} · {total} résultats</span>
      <Button variant="secondary" disabled={offset + limit >= total} onClick={() => onOffset(offset + limit)}>Suivant<Deco icon={ICONS.ChevronRight} size={16} /></Button>
    </nav>
  );
}

/** Confirmation accessible (balise <dialog> : focus piégé, Échap pour fermer). */
export function ConfirmDialog({ open, title, children, confirmLabel, danger, busy, onConfirm, onCancel }: { open: boolean; title: string; children: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); }
    if (!open && d.open) { if (typeof d.close === "function") d.close(); else d.removeAttribute("open"); }
  }, [open]);
  return (
    <dialog ref={ref} className="modal" aria-labelledby="confirm-title" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      {open && (
        <div className="space-y-4 p-6">
          <h2 id="confirm-title" className="flex items-center gap-2 text-lg font-semibold"><Deco icon={danger ? ICONS.ShieldAlert : iconForText(title, ICONS.HelpCircle)} size={20} className={cx("shrink-0", danger ? "text-red-600" : "text-brand-600")} />{title}</h2>
          <div className="text-sm text-ink-soft">{children}</div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onCancel} disabled={busy}><Deco icon={ICONS.X} size={16} />Annuler</Button>
            <Button variant={danger ? "danger" : "primary"} loading={!!busy} onClick={onConfirm}><Deco icon={iconForText(confirmLabel, danger ? ICONS.AlertTriangle : ICONS.Check)} size={16} />{confirmLabel}</Button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Confirmation affichée seulement après réponse du serveur. */
export function Confirmed({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex-1"><Alert tone="success"><div className="flex items-center gap-2"><Deco icon={ICONS.CheckCircle2} size={16} className="shrink-0" />{children}</div></Alert></div>
      {onClose && <button className="inline-flex shrink-0 items-center gap-1 text-sm underline" onClick={onClose}><Deco icon={ICONS.X} size={14} />Fermer</button>}
    </div>
  );
}

/** État de liste dans l'URL (filtres, tri, page) : un retour arrière retrouve la liste telle qu'elle était. */
export function useUrlState<K extends string>(keys: readonly K[]) {
  const [sp, setSp] = useSearchParams();
  const get = (k: K) => sp.get(k) ?? "";
  const set = (patch: Partial<Record<K, string>>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch) as Array<[K, string]>) { if (v) n.set(k, v); else n.delete(k); }
    if (!("offset" in patch)) n.delete("offset");
    setSp(n, { replace: true });
  };
  return { get, set, keys };
}

/** Décision motivée : le motif est obligatoire (longueur minimale), le serveur reste juge de la validité. */
export function ReasonDialog({ open, title, intro, label = "Motif", minLength = 3, confirmLabel, danger, busy, error, onConfirm, onCancel }: { open: boolean; title: string; intro?: ReactNode; label?: string; minLength?: number; confirmLabel: string; danger?: boolean; busy?: boolean; error?: string | null; onConfirm: (reason: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (!open) setReason(""); }, [open]);
  const ok = reason.trim().length >= minLength;
  return (
    <ConfirmDialog open={open} title={title} confirmLabel={confirmLabel} danger={danger === true} busy={busy === true} onCancel={onCancel} onConfirm={() => { if (ok) onConfirm(reason.trim()); }}>
      {intro && <p className="mb-3">{intro}</p>}
      <div className="flex items-center gap-1.5"><Deco icon={ICONS.MessageSquareWarning} size={15} className="text-ink-mute" /><label className="block text-sm font-medium text-ink" htmlFor="reason-input">{label}</label></div>
      <textarea id="reason-input" className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!ok} aria-describedby="reason-help" />
      <p id="reason-help" className="mt-1 text-xs text-ink-mute">{ok ? "Ce motif sera conservé dans l'historique et le journal d'audit." : `Motif obligatoire (${minLength} caractères minimum).`}</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </ConfirmDialog>
  );
}

export const errMsg = (e: unknown): string => (e instanceof ApiError ? e.message : "Opération impossible pour le moment. Réessayez.");
