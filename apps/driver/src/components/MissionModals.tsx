import { useEffect, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, useApi } from "@nakul/ui";
import type { FailureReason, IncidentKind, LogisticsMission } from "@nakul/api-client";
import { KeyRound, ShieldAlert, TriangleAlert } from "lucide-react";
import { FAILURE_REASON, FAILURE_REASONS, INCIDENT_KIND, INCIDENT_KINDS } from "../lib/labels.js";
import { errMsg, Modal } from "../lib/ui.js";
import { applyMissionUpdate } from "./common.js";
import { useDriverMissionDetail } from "./MissionPanels.js";

const fieldCls = "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-ink shadow-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100";

export function CompleteModal({
  open,
  mission,
  online,
  onClose,
  onDone,
}: {
  open: boolean;
  mission: LogisticsMission;
  online: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const inputId = useId();
  const formId = useId();
  const hintId = useId();
  const [code, setCode] = useState("");

  const m = useMutation({
    mutationFn: (value: string) => api.driver.complete(mission.id, value),
    onSuccess: (updated) => {
      applyMissionUpdate(qc, updated);
      setCode("");
      onClose();
      onDone("Livraison confirmée. La preuve de remise a été enregistrée par le serveur.");
    },
  });

  useEffect(() => {
    if (open) {
      setCode("");
      m.reset();
    }
    // Réinitialisation uniquement à l'ouverture de la modale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = () => {
    if (code.length === 6 && online && !m.isPending) m.mutate(code);
  };

  return (
    <Modal
      open={open}
      title="Confirmer la remise"
      subtitle={`Mission ${mission.reference} · le code est vérifié par le serveur`}
      onClose={() => { if (!m.isPending) onClose(); }}
      footer={<>
        <Button type="button" variant="ghost" onClick={onClose} disabled={m.isPending}>Annuler</Button>
        <Button type="submit" form={formId} loading={m.isPending} disabled={code.length !== 6 || !online}>Valider</Button>
      </>}
    >
      <div className="flex items-start gap-3 rounded-2xl bg-brand-50 p-4 text-brand-900">
        <KeyRound size={22} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
        <p className="text-sm leading-relaxed text-brand-900">
          Demandez à <strong>{mission.destination.contactName || "la personne qui réceptionne"}</strong> le code à 6 chiffres reçu lors de la commande. Ne validez jamais sans remise physique du colis.
        </p>
      </div>

      <form
        id={formId}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        className="space-y-3"
      >
        <div className="text-center">
          <label htmlFor={inputId} className="mb-2 block text-sm font-bold text-ink">Code de remise</label>
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            value={code}
            placeholder="000000"
            aria-describedby={hintId}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className="block w-full rounded-2xl border-2 border-slate-300 bg-slate-50 px-4 py-4 text-center font-mono text-3xl font-extrabold tracking-[0.45em] text-ink tabular placeholder:text-slate-300 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-100"
          />
          <p id={hintId} className="mt-2 text-xs text-ink-mute">{code.length}/6 chiffres saisis</p>
        </div>
      </form>

      {!online && <p className="text-xs font-medium text-amber-900">Connexion internet requise pour vérifier le code auprès du serveur.</p>}
      {m.isError && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {errMsg(m.error)}
        </p>
      )}
    </Modal>
  );
}

export function FailModal({
  open,
  mission,
  online,
  onClose,
  onDone,
}: {
  open: boolean;
  mission: LogisticsMission;
  online: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const reasonId = useId();
  const noteId = useId();
  const [reason, setReason] = useState<FailureReason>("RECIPIENT_ABSENT");
  const [note, setNote] = useState("");

  const m = useMutation({
    mutationFn: () => api.driver.fail(mission.id, reason, note.trim()),
    onSuccess: (updated) => {
      applyMissionUpdate(qc, updated);
      onClose();
      onDone(
        updated.state === "OUT_FOR_DELIVERY"
          ? "Échec enregistré. La mission est relancée immédiatement pour une nouvelle tentative."
          : "Échec final enregistré. Le centre logistique est notifié et votre statut est mis à jour.",
      );
    },
  });

  useEffect(() => {
    if (open) {
      setReason("RECIPIENT_ABSENT");
      setNote("");
      m.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const nextAttempt = mission.attempts + 1;
  const willBeTerminal = nextAttempt >= 2;

  return (
    <Modal
      open={open}
      title="Signaler une livraison impossible"
      subtitle={`Mission ${mission.reference}`}
      onClose={() => { if (!m.isPending) onClose(); }}
      footer={<>
        <Button type="button" variant="ghost" onClick={onClose} disabled={m.isPending}>Annuler</Button>
        <Button type="button" variant="danger" loading={m.isPending} disabled={note.trim().length < 3 || !online} onClick={() => m.mutate()}>Signaler l'échec</Button>
      </>}
    >
      <Alert tone="warning">
        {willBeTerminal
          ? `Attention : cette tentative correspond au maximum autorisé (${nextAttempt}/2). La mission passera à « Échouée », le centre logistique prendra le relais et votre disponibilité sera libérée.`
          : `Tentative ${nextAttempt}/2 : après signalement, la mission repartira immédiatement « En livraison » pour retenter ou reprogrammer avec le centre.`}
      </Alert>

      <div className="space-y-4">
        <div>
          <label htmlFor={reasonId} className="mb-1.5 block font-semibold text-ink">Motif de l'échec</label>
          <select id={reasonId} value={reason} onChange={(e) => setReason(e.target.value as FailureReason)} className={fieldCls}>
            {FAILURE_REASONS.map((r) => <option key={r} value={r}>{FAILURE_REASON[r]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={noteId} className="mb-1.5 block font-semibold text-ink">Précisions terrain</label>
          <textarea
            id={noteId}
            rows={3}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex. : destinataire absent depuis 10 minutes, appel sans réponse…"
            className={fieldCls}
          />
          <p className="mt-1 text-xs text-ink-mute">Un incident « Échec de livraison » sera automatiquement créé avec ces informations.</p>
        </div>
      </div>

      {m.isError && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{errMsg(m.error)}</p>
      )}
    </Modal>
  );
}

export function IncidentModal({
  open,
  mission,
  online,
  onClose,
  onDone,
}: {
  open: boolean;
  mission: LogisticsMission;
  online: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const kindId = useId();
  const parcelId = useId();
  const noteId = useId();
  const [kind, setKind] = useState<IncidentKind>("PARCEL_DAMAGED");
  const [parcel, setParcel] = useState("");
  const [note, setNote] = useState("");
  const detail = useDriverMissionDetail(mission.id, open && mission.driverId !== null);

  const m = useMutation({
    mutationFn: () => api.driver.reportIncident(mission.id, kind, note.trim(), parcel || undefined),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["driver"] });
      onClose();
      onDone("Incident transmis au centre logistique. Suivez son traitement dans l'onglet Activité.");
    },
  });

  useEffect(() => {
    if (open) {
      setKind("PARCEL_DAMAGED");
      setParcel("");
      setNote("");
      m.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Modal
      open={open}
      title="Signaler un incident"
      subtitle={`Mission ${mission.reference} · alerte directe au centre logistique`}
      onClose={() => { if (!m.isPending) onClose(); }}
      footer={<>
        <Button type="button" variant="ghost" onClick={onClose} disabled={m.isPending}>Annuler</Button>
        <Button type="button" loading={m.isPending} disabled={note.trim().length < 3 || !online} onClick={() => m.mutate()}>Envoyer le signalement</Button>
      </>}
    >
      <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-800">
        {kind === "SAFETY" ? <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" /> : <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />}
        <p>{kind === "SAFETY" ? "En cas de danger immédiat, éloignez-vous et composez les services d'urgence avant de remplir ce formulaire." : "Décrivez factuellement la situation (lieu, colis concerné, état). L'équipe voit le signalement en temps réel dans sa console."}</p>
      </div>

      <div className="space-y-4">
        <div>
          <label htmlFor={kindId} className="mb-1.5 block font-semibold text-ink">Type d'incident</label>
          <select id={kindId} value={kind} onChange={(e) => setKind(e.target.value as IncidentKind)} className={fieldCls}>
            {INCIDENT_KINDS.map((k) => <option key={k} value={k}>{INCIDENT_KIND[k]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={parcelId} className="mb-1.5 block font-semibold text-ink">Colis concerné (facultatif)</label>
          <select id={parcelId} value={parcel} onChange={(e) => setParcel(e.target.value)} className={fieldCls}>
            <option value="">Toute la mission</option>
            {(detail.data?.parcels ?? []).map((p) => <option key={p.id} value={p.id}>{p.reference}{p.description ? ` — ${p.description}` : ""}</option>)}
          </select>
          {detail.isError && <p className="mt-1 text-xs text-ink-mute">Détail des colis indisponible : le signalement portera sur toute la mission.</p>}
        </div>
        <div>
          <label htmlFor={noteId} className="mb-1.5 block font-semibold text-ink">Description détaillée</label>
          <textarea
            id={noteId}
            rows={3}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex. : carton écrasé au coin inférieur droit constaté à la réception du colis…"
            className={fieldCls}
          />
          <p className="mt-1 text-xs text-ink-mute">{note.trim().length < 3 ? "Minimum 3 caractères pour envoyer le signalement." : "Prêt à être envoyé au centre logistique."}</p>
        </div>
      </div>

      {m.isError && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{errMsg(m.error)}</p>
      )}
    </Modal>
  );
}
