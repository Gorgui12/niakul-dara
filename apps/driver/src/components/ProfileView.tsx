import { useLogout } from "@nakul/ui";
import { Alert, Badge, Button } from "@nakul/ui";
import type { LogisticsDriver } from "@nakul/api-client";
import {
  BadgeCheck,
  Bike,
  Car,
  FileCheck2,
  Footprints,
  KeyRound,
  LogOut,
  MapPinned,
  Phone,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { VERIFICATION_LABEL, VEHICLE_LABEL } from "../lib/labels.js";
import { initialsOf } from "../lib/hooks.js";
import { telHref } from "../lib/geo.js";
import { cx } from "../lib/ui.js";
import { AvailabilityControl } from "./common.js";

function vehicleIcon(vehicle: LogisticsDriver["vehicle"]) {
  switch (vehicle) {
    case "PIETON": return Footprints;
    case "VELO":
    case "MOTO": return Bike;
    case "VOITURE": return Car;
    default: return Truck;
  }
}

export function ProfileView({
  driver,
  online,
  busyCourse,
  accountEmail,
  onNotice,
}: {
  driver: LogisticsDriver;
  online: boolean;
  busyCourse: boolean;
  accountEmail?: string;
  onNotice: (message: string) => void;
}) {
  const logout = useLogout();
  const Icon = vehicleIcon(driver.vehicle);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-brand-700">Compte & équipement</p>
        <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">Profil livreur</h1>
        <p className="mt-1 text-sm text-ink-mute">Informations synchronisées depuis votre fiche au centre logistique.</p>
      </div>

      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-[#0d1b3e] via-[#16377a] to-brand-700 p-6 text-white shadow-lg">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-xl font-extrabold text-white ring-2 ring-white/30">
            {initialsOf(driver.name)}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">Fiche partenaire vérifiée</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-white">ID · {driver.id}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-white">
                <BadgeCheck size={13} aria-hidden="true" />
                {VERIFICATION_LABEL[driver.verification]}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                <Icon size={13} aria-hidden="true" />
                {VEHICLE_LABEL[driver.vehicle]}
              </span>
            </div>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-4 text-xs text-blue-100">
          <a href={telHref(driver.phone)} className="inline-flex items-center gap-2 font-bold text-white hover:underline">
            <Phone size={15} aria-hidden="true" />
            <span className="tabular">{driver.phone}</span>
          </a>
          {accountEmail && <span className="truncate font-medium">{accountEmail}</span>}
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <AvailabilityControl driver={driver} online={online} busyCourse={busyCourse} layout="buttons" onNotice={onNotice} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink">
            <MapPinned size={19} className="text-brand-700" aria-hidden="true" />
            Véhicule, capacité et zones
          </h2>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-2xl bg-slate-50 p-3.5">
              <dt className="text-xs text-ink-mute">Mode de transport</dt>
              <dd className="mt-1 font-bold text-ink">{VEHICLE_LABEL[driver.vehicle]}</dd>
            </div>
            <div className="rounded-2xl bg-slate-50 p-3.5">
              <dt className="text-xs text-ink-mute">Capacité maximale</dt>
              <dd className="mt-1 font-bold tabular text-ink">{driver.capacity} colis / mission</dd>
            </div>
          </dl>
          <div className="mt-4">
            <p className="text-xs font-semibold text-ink-soft">Zones d'intervention renseignées</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {driver.zoneIds.length > 0 ? (
                driver.zoneIds.map((z) => <span key={z} className="rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-800">{z}</span>)
              ) : (
                <span className="text-xs text-ink-mute">Aucune zone restreinte précisée — le centre logistique oriente les affectations.</span>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink">
            <FileCheck2 size={19} className="text-brand-700" aria-hidden="true" />
            Vérification et dossier
          </h2>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-ink-soft">Statut de vérification</span>
            <Badge tone={driver.verification === "VERIFIED" ? "success" : driver.verification === "REJECTED" ? "danger" : "warning"}>{VERIFICATION_LABEL[driver.verification]}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-ink-soft">Activation du compte livreur</span>
            <Badge tone={driver.active ? "success" : "danger"}>{driver.active ? "Actif" : "Désactivé"}</Badge>
          </div>
          {!driver.active && <div className="mt-3"><Alert tone="warning">Votre fiche livreur est désactivée. Le centre logistique ne peut plus vous affecter de mission.</Alert></div>}

          <div className="mt-4 border-t border-slate-100 pt-3">
            <p className="text-xs font-semibold text-ink-soft">Justificatifs enregistrés</p>
            {driver.documents.length === 0 ? (
              <p className="mt-1.5 text-xs text-ink-mute">Aucun justificatif n'est listé dans votre dossier numérique. L'ajout ou la mise à jour se fait auprès du centre logistique.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {driver.documents.map((doc, i) => (
                  <li key={`${doc.kind}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                    <span className="font-bold text-ink">{doc.kind}</span>
                    <span className="font-mono text-ink-mute">{doc.reference}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-bold text-ink">
          <ShieldCheck size={19} className="text-brand-700" aria-hidden="true" />
          Règles terrain & protection des données
        </h2>
        <ul className="mt-4 space-y-3.5 text-sm text-ink-soft">
          <li className="flex items-start gap-3">
            <KeyRound size={19} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
            <p><strong className="text-ink">Code de remise confidentiel :</strong> le serveur conserve uniquement une empreinte chiffrée du code et le vérifie lui-même. Ne saisissez le code qu'au moment de remettre physiquement le colis.</p>
          </li>
          <li className="flex items-start gap-3">
            <ShieldCheck size={19} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
            <p><strong className="text-ink">Position GPS locale :</strong> votre position n'est calculée sur votre téléphone que lorsque vous l'activez dans l'onglet Carte. Aucune trace GPS en continu n'est enregistrée par le serveur.</p>
          </li>
          <li className="flex items-start gap-3">
            <FileCheck2 size={19} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
            <p><strong className="text-ink">Historique opposable :</strong> acceptation, arrivée, collecte des colis, départ, remise et incidents sont horodatés côté serveur et conservés de façon inaltérable dans le journal de chaque mission.</p>
          </li>
        </ul>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-ink">Session de connexion</h2>
            <p className="text-xs text-ink-mute">Déconnectez-vous en fin de journée ou si vous partagez votre appareil.</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            className="min-h-[48px] rounded-2xl px-5"
            loading={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogOut size={17} aria-hidden="true" />
            Se déconnecter
          </Button>
        </div>
        {logout.isError && (
          <div className={cx("mt-3")}>
            <Alert tone="danger">La déconnexion n'a pas abouti. Vérifiez votre connexion internet.</Alert>
          </div>
        )}
      </section>
    </div>
  );
}
