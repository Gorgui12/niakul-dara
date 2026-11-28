import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { ApiError } from "@nakul/api-client";
import { Alert, Button, Card, ErrorState } from "@nakul/ui";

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
      <h1 className="mb-3 text-2xl font-bold">{title}</h1>
      <Card><p className="font-semibold">Accès non autorisé</p><p className="mt-1 text-sm text-ink-soft">Votre rôle ne donne pas accès à ce module. Si c'est une erreur, demandez à un super administrateur d'ajuster votre rôle.</p></Card>
    </div>
  );
}

export function SessionExpired() {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-6 text-center">
      <p className="font-semibold text-amber-900">Votre session a expiré</p>
      <p className="mt-1 text-sm text-amber-900">Reconnectez-vous pour continuer. Rien n'a été perdu côté serveur.</p>
      <Link className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white" to="/connexion">Se reconnecter</Link>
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

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{title}</h1>{actions}</div>
      {children}
    </div>
  );
}

export function Section({ title, hint, children, actions }: { title: string; hint?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-semibold">{title}</h2>{hint && <p className="text-sm text-ink-mute">{hint}</p>}</div>{actions}</div>
      {children}
    </section>
  );
}

export function Kpi({ label, value, note, strong }: { label: string; value: ReactNode; note?: ReactNode; strong?: boolean }) {
  return (
    <Card className={cx("p-4", strong && "border-brand-200 bg-brand-50")}>
      <p className="text-sm text-ink-mute">{label}</p>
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
      <Button variant="secondary" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - limit))}>Précédent</Button>
      <span aria-live="polite">Page {page} sur {pages} · {total} résultats</span>
      <Button variant="secondary" disabled={offset + limit >= total} onClick={() => onOffset(offset + limit)}>Suivant</Button>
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
          <h2 id="confirm-title" className="text-lg font-semibold">{title}</h2>
          <div className="text-sm text-ink-soft">{children}</div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onCancel} disabled={busy}>Annuler</Button>
            <Button variant={danger ? "danger" : "primary"} loading={!!busy} onClick={onConfirm}>{confirmLabel}</Button>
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
      <div className="flex-1"><Alert tone="success">{children}</Alert></div>
      {onClose && <button className="text-sm underline" onClick={onClose}>Fermer</button>}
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
      <label className="block text-sm font-medium text-ink" htmlFor="reason-input">{label}</label>
      <textarea id="reason-input" className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!ok} aria-describedby="reason-help" />
      <p id="reason-help" className="mt-1 text-xs text-ink-mute">{ok ? "Ce motif sera conservé dans l'historique et le journal d'audit." : `Motif obligatoire (${minLength} caractères minimum).`}</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </ConfirmDialog>
  );
}

export const errMsg = (e: unknown): string => (e instanceof ApiError ? e.message : "Opération impossible pour le moment. Réessayez.");
