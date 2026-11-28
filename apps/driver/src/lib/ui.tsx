import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError } from "@nakul/api-client";
import { Alert, Button, Card, ErrorState, Loading } from "@nakul/ui";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
export const errMsg = (e: unknown): string => (e instanceof ApiError ? e.message : "Opération impossible pour le moment. Réessayez.");
export const isForbidden = (e: unknown): boolean => e instanceof ApiError && e.status === 403;
export const isExpired = (e: unknown): boolean => e instanceof ApiError && (e.status === 401 || e.code === "UNAUTHENTICATED");

interface QueryLike<T> { data: T | undefined; error: unknown; isLoading: boolean; isError: boolean; refetch: () => unknown }

/** États d'une requête : chargement, accès refusé (compte non relié), session expirée, erreur relançable. */
export function QueryBoundary<T>({ q, title, children, forbidden, skeleton }: { q: QueryLike<T>; title: string; forbidden?: ReactNode; skeleton?: ReactNode; children: (data: T) => ReactNode }) {
  if (q.isLoading) return <>{skeleton ?? <Loading />}</>;
  if (isForbidden(q.error)) return <>{forbidden ?? <Alert tone="warning">{title} : accès refusé.</Alert>}</>;
  if (isExpired(q.error)) return <Card className="space-y-2 text-center"><p className="font-semibold">Votre session a expiré</p><p className="text-sm text-ink-soft">Reconnectez-vous pour continuer.</p></Card>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <>{children(q.data as T)}</>;
}

/** Boîte de dialogue modale accessible (<dialog> : focus piégé, Échap pour fermer). */
export function Modal({ open, title, children, onClose, footer }: { open: boolean; title: string; children: ReactNode; onClose: () => void; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); }
    if (!open && d.open) { if (typeof d.close === "function") d.close(); else d.removeAttribute("open"); }
  }, [open]);
  return (
    <dialog ref={ref} className="modal" aria-labelledby="modal-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {open && (
        <div className="space-y-4 p-6">
          <h2 id="modal-title" className="text-lg font-semibold">{title}</h2>
          <div className="space-y-3 text-sm text-ink-soft">{children}</div>
          <div className="flex justify-end gap-2">{footer}</div>
        </div>
      )}
    </dialog>
  );
}

/** Décision motivée (rejet d'une mission, échec de livraison…) : le motif est obligatoire, le serveur reste juge. */
export function ReasonModal({ open, title, intro, label = "Motif", minLength = 3, confirmLabel, busy, error, onConfirm, onClose }: { open: boolean; title: string; intro?: ReactNode; label?: string; minLength?: number; confirmLabel: string; busy?: boolean; error?: string | null; onConfirm: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) setReason(""); }, [open]);
  const ok = reason.trim().length >= minLength;
  return (
    <Modal open={open} title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose} disabled={busy === true}>Annuler</Button><Button loading={busy === true} disabled={!ok} onClick={() => onConfirm(reason.trim())}>{confirmLabel}</Button></>}>
      {intro && <p>{intro}</p>}
      <label htmlFor="reason-input" className="block font-medium text-ink">{label}</label>
      <textarea id="reason-input" rows={3} maxLength={500} aria-invalid={!ok} className="w-full rounded-lg border border-slate-300 p-2 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="text-xs text-ink-mute">{ok ? "Ce motif sera conservé dans l'historique." : `Motif obligatoire (${minLength} caractères minimum).`}</p>
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </Modal>
  );
}
