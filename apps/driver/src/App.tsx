import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Alert, Button, ErrorState, Loading, LoginForm, useApi, useLogout, useMe } from "@nakul/ui";
import type { User } from "@nakul/api-client";
import {
  BarChart3,
  CheckCircle2,
  Compass,
  KeyRound,
  Link2Off,
  Map as MapIcon,
  Package,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import { DRIVER_STATUS, VEHICLE_LABEL } from "./lib/labels.js";
import { initialsOf, useOnlineStatus } from "./lib/hooks.js";
import { isClosedMission } from "./lib/mission-utils.js";
import { errMsg, isExpired, isForbidden } from "./lib/ui.js";
import { cx } from "./lib/ui.js";
import { AvailabilityControl } from "./components/common.js";
import { MissionWorkspace } from "./components/MissionWorkspace.js";
import { MapExplorer } from "./components/MapExplorer.js";
import { ActivityView } from "./components/ActivityView.js";
import { ProfileView } from "./components/ProfileView.js";

type TabKey = "course" | "carte" | "activite" | "profil";

const TABS: Array<{ key: TabKey; label: string; icon: LucideIcon }> = [
  { key: "course", label: "Course", icon: Package },
  { key: "carte", label: "Carte", icon: MapIcon },
  { key: "activite", label: "Activité", icon: BarChart3 },
  { key: "profil", label: "Profil", icon: UserIcon },
];

function BrandMark({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "flex shrink-0 items-center justify-center rounded-2xl bg-millet font-extrabold text-ink shadow-sm",
        size === "lg" ? "h-12 w-12 text-xl" : "h-9 w-9 text-base",
      )}
    >
      Ñ
    </span>
  );
}

function LoginScreen({ loggedInUser }: { loggedInUser: User | null }) {
  const logout = useLogout();

  return (
    <div className="min-h-dvh bg-mist lg:grid lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#0d1b3e] via-[#122d68] to-brand-700 p-12 text-white lg:flex">
        <div className="pointer-events-none absolute -bottom-28 -right-24 h-96 w-96 rounded-full bg-white/5" aria-hidden="true" />
        <div className="relative flex items-center gap-3">
          <BrandMark size="lg" />
          <div>
            <p className="text-lg font-extrabold tracking-tight text-white">ÑAKUL DARA</p>
            <p className="text-xs font-medium text-blue-100">Logistique du dernier kilomètre</p>
          </div>
        </div>

        <div className="relative max-w-lg space-y-6">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-bold text-white ring-1 ring-white/20">
            <Compass size={14} aria-hidden="true" />
            Application terrain du livreur
          </span>
          <p className="text-4xl font-extrabold leading-tight text-white xl:text-5xl">Chaque colis compte.<br />Chaque course aussi.</p>
          <p className="text-base leading-relaxed text-blue-100">
            Toutes vos courses guidées étape par étape, vos itinéraires, la preuve de remise par code et le suivi de vos signalements, réunis au même endroit.
          </p>
          <ul className="space-y-4 pt-2 text-sm text-white">
            <li className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/15"><MapIcon size={19} aria-hidden="true" /></span>
              <span><strong>Carte interactive et navigation</strong> · GPS local, repères et ouverture directe Google Maps / Waze.</span>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/15"><KeyRound size={19} aria-hidden="true" /></span>
              <span><strong>Remise sécurisée par code à 6 chiffres</strong> · vérifié instantanément par le serveur.</span>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/15"><ShieldCheck size={19} aria-hidden="true" /></span>
              <span><strong>Incidents et historique tracés</strong> · le centre logistique suit chaque événement horodaté.</span>
            </li>
          </ul>
        </div>

        <p className="relative text-xs text-blue-200">Accès réservé aux livreurs partenaires rattachés au centre logistique.</p>
      </aside>

      <main className="flex items-center justify-center px-4 py-8 sm:px-8 lg:py-12">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <BrandMark />
            <div>
              <p className="text-base font-extrabold text-ink">ÑAKUL DARA</p>
              <p className="text-xs text-ink-mute">Portail terrain livreur</p>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
            <p className="text-sm font-bold text-brand-700">Espace livreur</p>
            <h1 className="mt-1 text-2xl font-extrabold text-ink">Connexion à votre compte</h1>
            <p className="mb-6 mt-2 text-sm leading-relaxed text-ink-mute">Utilisez l'adresse e-mail et le mot de passe associés à votre fiche de livreur.</p>

            {loggedInUser && (
              <div className="mb-5 space-y-3 rounded-2xl bg-slate-50 p-4">
                <Alert tone="warning">Un compte sans rôle livreur est actuellement connecté ({loggedInUser.email}). Utilisez vos identifiants de livreur ci-dessous.</Alert>
                <Button type="button" variant="secondary" className="w-full rounded-xl" loading={logout.isPending} onClick={() => logout.mutate()}>
                  Se déconnecter du compte actuel
                </Button>
              </div>
            )}

            <div className="[&_button[type=submit]]:mt-2 [&_button[type=submit]]:min-h-[48px] [&_button[type=submit]]:rounded-xl [&_button[type=submit]]:text-base [&_input]:rounded-xl [&_input]:px-3.5 [&_input]:py-2.5 [&_label]:font-semibold">
              <LoginForm allowedRoles={["DRIVER"]} />
            </div>
          </div>

          <p className="mt-5 text-center text-xs leading-relaxed text-ink-mute">
            En cas d'oubli de mot de passe ou de changement de téléphone, contactez le centre logistique qui gère votre fiche partenaire.
          </p>
        </div>
      </main>
    </div>
  );
}

function NotLinked({ email }: { email: string }) {
  const logout = useLogout();
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-xl sm:p-8">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-800">
        <Link2Off size={26} aria-hidden="true" />
      </span>
      <h1 className="mt-4 text-xl font-extrabold text-ink sm:text-2xl">Ce compte n'est pas relié à un livreur</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink-soft">
        Pour recevoir des missions, votre identifiant de connexion doit être associé à une fiche partenaire vérifiée par le centre logistique.
      </p>
      <p className="mt-2 text-xs text-ink-mute">Compte connecté : <span className="font-semibold text-ink">{email}</span></p>
      <div className="mt-5 rounded-2xl bg-slate-50 p-4 text-left text-xs leading-relaxed text-ink-soft">
        <p className="font-bold text-ink">Comment débloquer la situation ?</p>
        <p className="mt-1">Communiquez cette adresse e-mail et votre numéro de téléphone à l'équipe logistique afin qu'elle rattache votre compte et valide votre dossier.</p>
      </div>
      <Button type="button" variant="secondary" className="mt-6 min-h-[48px] w-full rounded-2xl" loading={logout.isPending} onClick={() => logout.mutate()}>
        Se déconnecter
      </Button>
    </div>
  );
}

function SimpleTopBar() {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3.5 sm:px-6">
        <BrandMark />
        <div>
          <p className="text-sm font-extrabold text-ink">ÑAKUL DARA</p>
          <p className="text-xs text-ink-mute">Portail livreur</p>
        </div>
      </div>
    </header>
  );
}

function DriverHome({ accountEmail }: { accountEmail: string }) {
  const api = useApi();
  const meQ = useQuery({
    queryKey: ["driver", "me"],
    queryFn: () => api.driver.me(),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });

  if (meQ.isLoading) {
    return (
      <div className="min-h-dvh bg-mist">
        <SimpleTopBar />
        <Loading label="Préparation de votre tableau de courses…" />
      </div>
    );
  }
  if (isForbidden(meQ.error)) {
    return (
      <div className="min-h-dvh bg-mist">
        <SimpleTopBar />
        <main className="mx-auto max-w-lg px-4 py-10 sm:py-16">
          <NotLinked email={accountEmail} />
        </main>
      </div>
    );
  }
  if (isExpired(meQ.error)) {
    return (
      <div className="min-h-dvh bg-mist">
        <SimpleTopBar />
        <main className="mx-auto max-w-md px-4 py-16">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow">
            <h1 className="text-lg font-bold text-ink">Votre session a expiré</h1>
            <p className="mt-2 text-sm text-ink-soft">Reconnectez-vous pour accéder à vos missions en cours.</p>
          </div>
        </main>
      </div>
    );
  }
  if (meQ.isError || !meQ.data) {
    return (
      <div className="min-h-dvh bg-mist">
        <SimpleTopBar />
        <main className="px-4 py-16"><ErrorState error={meQ.error ?? new Error("Données indisponibles")} onRetry={() => void meQ.refetch()} /></main>
      </div>
    );
  }

  return <DriverShell initialData={meQ.data} meQ={meQ} accountEmail={accountEmail} />;
}

type MeData = { driver: import("@nakul/api-client").LogisticsDriver; missions: import("@nakul/api-client").LogisticsMission[] };

function DriverShell({
  initialData,
  meQ,
  accountEmail,
}: {
  initialData: MeData;
  meQ: { data?: MeData; isFetching: boolean; refetch: () => Promise<unknown> };
  accountEmail: string;
}) {
  const { driver, missions } = meQ.data ?? initialData;
  const online = useOnlineStatus();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: TabKey = (TABS.some((t) => t.key === tabParam) ? tabParam : "course") as TabKey;
  const [mapMissionId, setMapMissionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 7000);
    return () => clearTimeout(id);
  }, [notice]);

  const setTab = (next: TabKey) => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (next === "course") p.delete("tab");
      else p.set("tab", next);
      return p;
    }, { replace: true });
  };

  const actionable = missions.filter((m) => !isClosedMission(m));
  const busyCourse = driver.status === "ON_MISSION" || missions.some((m) => ["ACCEPTED", "AT_PICKUP", "COLLECTED", "OUT_FOR_DELIVERY"].includes(m.state));
  const dst = DRIVER_STATUS[driver.status];

  return (
    <div className="min-h-dvh bg-mist">
      <a
        href="#contenu-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-xl focus:bg-white focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-brand-700 focus:shadow-xl"
      >
        Aller au contenu principal
      </a>

      {/* Barre latérale desktop */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-72 flex-col bg-[#0d1b3e] text-white lg:flex">
        <div className="flex items-center gap-3 border-b border-white/10 px-6 py-6">
          <BrandMark />
          <div>
            <p className="text-base font-extrabold tracking-tight text-white">ÑAKUL DARA</p>
            <p className="text-xs font-medium text-blue-100">Portail terrain livreur</p>
          </div>
        </div>

        <nav aria-label="Navigation latérale" className="flex-1 space-y-1.5 px-4 py-6">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-[48px] w-full items-center gap-3 rounded-2xl px-4 text-sm font-bold transition",
                  active ? "bg-white text-brand-900 shadow-sm" : "text-blue-100 hover:bg-white/10 hover:text-white",
                )}
              >
                <Icon size={19} aria-hidden="true" />
                <span>{t.label}</span>
                {t.key === "course" && actionable.length > 0 && (
                  <span className={cx("ml-auto rounded-full px-2 py-0.5 text-[11px] font-extrabold tabular", active ? "bg-brand-100 text-brand-900" : "bg-millet text-ink")}>{actionable.length}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 p-5">
          <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/15">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-blue-100">Statut actuel</span>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-ink">{dst.label}</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-blue-100">Vos missions et statuts se synchronisent automatiquement toutes les 20 secondes.</p>
          </div>
        </div>
      </aside>

      {/* Colonne principale */}
      <div className="lg:pl-72">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-900 text-sm font-extrabold text-white ring-2 ring-brand-100 sm:h-11 sm:w-11" aria-hidden="true">
                {initialsOf(driver.name)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-ink sm:text-base">{driver.name}</p>
                <p className="flex items-center gap-1.5 truncate text-xs text-ink-mute">
                  <span className={cx("inline-block h-2 w-2 shrink-0 rounded-full", driver.status === "AVAILABLE" ? "bg-emerald-600" : driver.status === "ON_MISSION" ? "bg-brand-600" : driver.status === "SUSPENDED" ? "bg-red-600" : "bg-slate-400")} aria-hidden="true" />
                  <span>{dst.label}</span>
                  <span className="text-slate-300">·</span>
                  <span className="hidden sm:inline">{VEHICLE_LABEL[driver.vehicle]}</span>
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2.5 sm:gap-3.5">
              <AvailabilityControl driver={driver} online={online} busyCourse={busyCourse} layout="mini" onNotice={setNotice} />
              <button
                type="button"
                onClick={() => void meQ.refetch()}
                disabled={meQ.isFetching}
                aria-label="Actualiser mes courses et mon statut"
                title="Actualiser les données"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-brand-700 transition hover:bg-brand-50 disabled:opacity-60"
              >
                <RefreshCw size={18} className={cx(meQ.isFetching && "animate-spin")} aria-hidden="true" />
              </button>
            </div>
          </div>

          {!online && (
            <div role="status" className="flex items-center justify-center gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-semibold text-amber-900">
              <WifiOff size={14} aria-hidden="true" />
              <span>Hors ligne : appels et itinéraires externes disponibles ; validations serveur suspendues jusqu'au retour du réseau.</span>
            </div>
          )}
        </header>

        <main id="contenu-principal" tabIndex={-1} className="mx-auto max-w-5xl px-4 pb-32 pt-5 outline-none sm:px-6 lg:pb-14 lg:pt-7">
          {driver.status === "SUSPENDED" && (
            <div className="mb-5"><Alert tone="danger">Votre compte livreur est actuellement suspendu. Contactez le centre logistique pour connaître la marche à suivre.</Alert></div>
          )}
          {notice && (
            <div role="status" className="mb-5 flex items-start justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm font-medium text-emerald-950 shadow-sm">
              <span className="flex items-start gap-2.5">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
                <span>{notice}</span>
              </span>
              <button type="button" onClick={() => setNotice(null)} aria-label="Masquer la notification" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-emerald-900 hover:bg-emerald-100">
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          )}

          {tab === "course" && (
            <MissionWorkspace
              missions={missions}
              driver={driver}
              online={online}
              onOpenMap={(id) => { setMapMissionId(id); setTab("carte"); }}
              onNotice={setNotice}
            />
          )}
          {tab === "carte" && <MapExplorer missions={missions} initialMissionId={mapMissionId} driver={driver} online={online} />}
          {tab === "activite" && <ActivityView missions={missions} vehicle={driver.vehicle} online={online} />}
          {tab === "profil" && <ProfileView driver={driver} online={online} busyCourse={busyCourse} accountEmail={accountEmail} onNotice={setNotice} />}
        </main>
      </div>

      {/* Navigation basse mobile */}
      <nav
        aria-label="Navigation mobile"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_rgba(13,27,62,0.08)] backdrop-blur lg:hidden"
      >
        <div className="mx-auto grid h-16 max-w-lg grid-cols-4">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "relative flex flex-col items-center justify-center gap-1 transition",
                  active ? "text-brand-700" : "text-slate-600 hover:text-brand-700",
                )}
              >
                {active && <span className="absolute top-0 h-1 w-9 rounded-b-full bg-brand-600" aria-hidden="true" />}
                <Icon size={20} strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
                <span className="text-[11px] font-bold">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export function App() {
  const me = useMe();

  if (me.isLoading) {
    return (
      <div className="min-h-dvh bg-mist">
        <SimpleTopBar />
        <Loading label="Vérification de votre session…" />
      </div>
    );
  }
  if (me.isError) {
    return (
      <div className="min-h-dvh bg-mist">
        <SimpleTopBar />
        <main className="px-4 py-16">
          <ErrorState error={me.error} onRetry={() => void me.refetch()} />
          <p className="mt-3 text-center text-xs text-ink-mute">{errMsg(me.error)}</p>
        </main>
      </div>
    );
  }
  if (!me.data || me.data.role !== "DRIVER") {
    return <LoginScreen loggedInUser={me.data ?? null} />;
  }
  return <DriverHome accountEmail={me.data.email} />;
}
