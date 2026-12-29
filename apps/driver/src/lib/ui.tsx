import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiError } from "@nakul/api-client";
import { Alert, Button, Card, ErrorState, Loading } from "@nakul/ui";
import { X } from "lucide-react";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
export const errMsg = (e: unknown): string => {
  if (e instanceof ApiError) return e.message;
  if (typeof navigator !== "undefined" && !navigator.onLine) return "Vous êtes hors ligne. Vérifiez votre connexion internet puis réessayez.";
  return "Opération impossible pour le moment. Vérifiez votre connexion et réessayez.";
};
export const isForbidden = (e: unknown): boolean => e instanceof ApiError && e.status === 403;
export const isExpired = (e: unknown): boolean => e instanceof ApiError && (e.status === 401 || e.code === "UNAUTHENTICATED");

interface QueryLike<T> { data: T | undefined; error: unknown; isLoading: boolean; isError: boolean; refetch: () => unknown }

export function QueryBoundary<T>({ q, title, children, forbidden, skeleton }: { q: QueryLike<T>; title: string; forbidden?: ReactNode; skeleton?: ReactNode; children: (data: T) => ReactNode }) {
  if (q.isLoading) return <>{skeleton ?? <Loading label="Chargement de vos courses…" />}</>;
  if (isForbidden(q.error)) return <>{forbidden ?? <Alert tone="warning">{title} : accès refusé.</Alert>}</>;
  if (isExpired(q.error)) return <Card className="space-y-2 text-center"><p className="font-semibold">Votre session a expiré</p><p className="text-sm text-ink-soft">Reconnectez-vous pour continuer à utiliser l'application.</p></Card>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <>{children(q.data as T)}</>;
}

interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}

export function Modal({ open, title, subtitle, children, onClose, footer, size = "sm" }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const subtitleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
    }
    if (!open && d.open) {
      if (typeof d.close === "function") d.close();
      else d.removeAttribute("open");
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={cx(
        "modal max-h-[92dvh] overflow-y-auto bg-transparent",
        size === "lg" ? "w-[min(44rem,calc(100vw-1.5rem))]" : size === "md" ? "w-[min(36rem,calc(100vw-1.5rem))]" : "w-[min(30rem,calc(100vw-1.5rem))]",
      )}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {open && (
        <div className="rounded-3xl bg-white shadow-2xl">
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 pb-4 pt-5 sm:px-6">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-bold text-ink sm:text-xl">{title}</h2>
              {subtitle && <div id={subtitleId} className="mt-1 text-sm text-ink-mute">{subtitle}</div>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la fenêtre"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="space-y-4 px-5 py-5 text-sm text-ink-soft sm:px-6">{children}</div>
          {footer && (
            <div className="flex flex-col-reverse gap-2 rounded-b-3xl border-t border-slate-100 bg-slate-50/80 px-5 py-4 sm:flex-row sm:justify-end sm:px-6 [&>button]:min-h-[46px] [&>button]:rounded-xl">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}

export function ReasonModal({ open, title, intro, label = "Motif", minLength = 3, confirmLabel, busy, error, onConfirm, onClose }: { open: boolean; title: string; intro?: ReactNode; label?: string; minLength?: number; confirmLabel: string; busy?: boolean; error?: string | null; onConfirm: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const id = useId();
  useEffect(() => { if (open) setReason(""); }, [open]);
  const ok = reason.trim().length >= minLength;
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy === true}>Annuler</Button>
        <Button variant="danger" loading={busy === true} disabled={!ok} onClick={() => onConfirm(reason.trim())}>{confirmLabel}</Button>
      </>}
    >
      {intro && <p>{intro}</p>}
      <div>
        <label htmlFor={id} className="mb-1.5 block font-semibold text-ink">{label}</label>
        <textarea
          id={id}
          rows={3}
          maxLength={500}
          aria-invalid={!ok}
          aria-describedby={`${id}-hint`}
          placeholder="Précisez le motif pour le centre logistique…"
          className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-mute">{ok ? "Motif enregistré dans l'historique de la mission." : `Motif obligatoire (${minLength} caractères minimum).`}</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-medium text-red-700">{error}</p>}
    </Modal>
  );
}
