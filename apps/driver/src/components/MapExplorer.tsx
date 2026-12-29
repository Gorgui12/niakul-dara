import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button } from "@nakul/ui";
import type { LogisticsDriver, LogisticsGeoPoint, LogisticsMission } from "@nakul/api-client";
import {
  Compass,
  Crosshair,
  LocateFixed,
  Lock,
  MapPin,
  Navigation,
  Package,
  Route as RouteIcon,
  Search,
  Share2,
  Square,
  Target,
} from "lucide-react";
import { MISSION_STATE } from "../lib/labels.js";
import { useGeolocation } from "../lib/hooks.js";
import {
  addressQuery,
  fetchRoadRoute,
  formatDistance,
  geocodeAddress,
  googleMapsPointUrl,
  haversineKm,
  navigationLinks,
  telHref,
} from "../lib/geo.js";
import { nextTargetKey, sortMissionsForDriver } from "../lib/mission-utils.js";
import { cx } from "../lib/ui.js";
import { CopyButton, MapSkeleton } from "./common.js";
import type { MapMarker } from "./DeliveryMap.js";

const LazyDeliveryMap = lazy(() => import("./DeliveryMap.js").then((mod) => ({ default: mod.DeliveryMap })));

interface ResolvedPoint {
  pos: LogisticsGeoPoint;
  exact: boolean;
}

interface RouteView {
  points: LogisticsGeoPoint[];
  distanceKm: number;
  durationMin: number | null;
  kind: "road" | "direct";
  destinationKey: "pickup" | "destination" | "axis";
}

export function MapExplorer({
  missions,
  initialMissionId,
  driver,
  online,
}: {
  missions: LogisticsMission[];
  initialMissionId: string | null;
  driver: LogisticsDriver;
  online: boolean;
}) {
  const sorted = useMemo(() => sortMissionsForDriver(missions), [missions]);
  const [selectedId, setSelectedId] = useState<string | null>(initialMissionId);
  const [geocoded, setGeocoded] = useState<Partial<Record<"pickup" | "destination", ResolvedPoint>>>({});
  const [locatingKey, setLocatingKey] = useState<string | null>(null);
  const [routeView, setRouteView] = useState<RouteView | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [mapMessage, setMapMessage] = useState<{ tone: "info" | "warning" | "danger"; text: string } | null>(null);
  const [fitNonce, setFitNonce] = useState(0);
  const [focusReq, setFocusReq] = useState<{ point: LogisticsGeoPoint; nonce: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<{ pos: LogisticsGeoPoint; label: string } | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (initialMissionId) setSelectedId(initialMissionId);
  }, [initialMissionId]);

  useEffect(() => {
    if (!selectedId || !sorted.some((m) => m.id === selectedId)) {
      setSelectedId(sorted[0]?.id ?? null);
    }
  }, [sorted, selectedId]);

  useEffect(() => {
    setGeocoded({});
    setRouteView(null);
    setMapMessage(null);
    setSearchResult(null);
    setSearchQuery("");
  }, [selectedId]);

  const gps = useGeolocation();
  const selected = sorted.find((m) => m.id === selectedId) ?? null;

  const pointFor = (key: "pickup" | "destination"): ResolvedPoint | null => {
    if (!selected) return null;
    const loc = key === "pickup" ? selected.pickup : selected.destination;
    if (loc.point) return { pos: loc.point, exact: true };
    return geocoded[key] ?? null;
  };

  const markers = useMemo(() => {
    const list: MapMarker[] = [];
    if (selected) {
      const pk = selected.pickup.point ? { pos: selected.pickup.point, exact: true } : geocoded.pickup ?? null;
      const dst = selected.destination.point ? { pos: selected.destination.point, exact: true } : geocoded.destination ?? null;
      if (pk) {
        list.push({
          id: "pickup",
          position: pk.pos,
          kind: "pickup",
          title: `Collecte · ${selected.pickup.label}`,
          subtitle: `${selected.pickup.line}${pk.exact ? " (position serveur)" : " (position approximative)"}`,
          popupUrl: navigationLinks(selected.pickup, driver.vehicle).google,
        });
      }
      if (dst) {
        list.push({
          id: "destination",
          position: dst.pos,
          kind: "destination",
          title: `${selected.type === "RETURN_PICKUP" ? "Retour vendeur" : "Destination"} · ${selected.destination.label}`,
          subtitle: `${selected.destination.line}${dst.exact ? " (position serveur)" : " (position approximative)"}`,
          popupUrl: navigationLinks(selected.destination, driver.vehicle).google,
        });
      }
    }
    if (gps.position) {
      list.push({
        id: "driver",
        position: { lat: gps.position.lat, lng: gps.position.lng },
        kind: "driver",
        title: "Ma position GPS actuelle",
        subtitle: `Précision estimée ±${Math.round(gps.position.accuracy)} m (locale, non transmise)`,
      });
    }
    if (searchResult) {
      list.push({
        id: "search",
        position: searchResult.pos,
        kind: "search",
        title: "Repère recherché",
        subtitle: searchResult.label,
      });
    }
    return list;
  }, [selected, geocoded, gps.position, searchResult, driver.vehicle]);

  const ensurePoints = async (keys: Array<"pickup" | "destination">) => {
    const resolved: Partial<Record<"pickup" | "destination", ResolvedPoint>> = {};
    const missing: Array<"pickup" | "destination"> = [];
    let networkFailed = false;
    for (const key of keys) {
      const existing = pointFor(key);
      if (existing) { resolved[key] = existing; continue; }
      if (!selected) { missing.push(key); continue; }
      const loc = key === "pickup" ? selected.pickup : selected.destination;
      try {
        const g = await geocodeAddress(addressQuery(loc));
        if (g) {
          const rp: ResolvedPoint = { pos: { lat: g.lat, lng: g.lng }, exact: false };
          resolved[key] = rp;
          setGeocoded((prev) => ({ ...prev, [key]: rp }));
        } else {
          missing.push(key);
        }
      } catch {
        networkFailed = true;
        missing.push(key);
      }
    }
    return { resolved, missing, networkFailed };
  };

  const handleLocate = async (keys: Array<"pickup" | "destination">) => {
    const label = keys.length === 2 ? "all" : keys[0]!;
    if (!online) {
      setMapMessage({ tone: "warning", text: "Connexion internet requise pour rechercher les adresses par leur texte. Les boutons Itinéraire (Google Maps / Waze) restent utilisables sans passer par cette carte." });
      return;
    }
    setLocatingKey(label);
    setMapMessage(null);
    try {
      const { missing, networkFailed } = await ensurePoints(keys);
      setFitNonce((n) => n + 1);
      if (missing.length > 0) {
        const names = missing.map((k) => (k === "pickup" ? "collecte" : "livraison")).join(" et ");
        setMapMessage({
          tone: "warning",
          text: networkFailed
            ? "Le service OpenStreetMap n'a pas répondu. Réessayez dans un instant ou ouvrez directement l'itinéraire dans Google Maps / Waze."
            : `Adresse introuvable ou trop imprécise (${names}). Utilisez « Itinéraire » (Google Maps / Waze) ou la recherche ci-dessous avec un point de repère connu.`,
        });
      } else {
        setMapMessage({ tone: "info", text: "Adresses localisées sur la carte. Attention : un point indiqué « approximatif » est calculé à partir de l'adresse texte et peut différer de l'entrée exacte du bâtiment." });
      }
    } finally {
      setLocatingKey(null);
    }
  };

  const drawRoute = async (from: LogisticsGeoPoint, to: LogisticsGeoPoint, destinationKey: "pickup" | "destination" | "axis") => {
    let r: Awaited<ReturnType<typeof fetchRoadRoute>> = null;
    try {
      if (online) r = await fetchRoadRoute([from, to]);
    } catch {
      r = null;
    }
    if (r && r.points.length >= 2) {
      setRouteView({ points: r.points, distanceKm: r.distanceKm, durationMin: r.durationMin, kind: "road", destinationKey });
      setMapMessage({ tone: "info", text: "Trace routier indicatif calculé sur le réseau routier (OSRM). Le trafic en temps réel n'est pas pris en compte : fiez-vous à votre connaissance du terrain ou à Waze." });
    } else {
      setRouteView({ points: [from, to], distanceKm: haversineKm(from, to), durationMin: null, kind: "direct", destinationKey });
      setMapMessage({ tone: "warning", text: "Itinéraire routier non disponible : affichage d'une ligne directe à vol d'oiseau (pointillés). Ouvrez Google Maps ou Waze pour l'itinéraire routier précis." });
    }
    setFitNonce((n) => n + 1);
  };

  const traceFromMyPosition = async (target: "pickup" | "destination") => {
    if (!online) {
      setMapMessage({ tone: "warning", text: "Connexion internet requise pour calculer l'itinéraire et localiser l'adresse. Utilisez les boutons Itinéraire externes." });
      return;
    }
    setRouteLoading(true);
    setMapMessage(null);
    try {
      const start = gps.position ?? (await gps.enable());
      if (!start) {
        setMapMessage({ tone: "warning", text: gps.error ?? "Position GPS indisponible. Autorisez la localisation de votre téléphone pour tracer une route depuis votre position, ou ouvrez Google Maps / Waze directement." });
        return;
      }
      const { resolved } = await ensurePoints([target]);
      const dest = resolved[target];
      if (!dest) {
        setMapMessage({ tone: "warning", text: "Impossible de placer précisément l'adresse cible sur la carte. Ouvrez l'itinéraire dans Google Maps ou Waze qui utilisera directement l'adresse texte." });
        return;
      }
      await drawRoute({ lat: start.lat, lng: start.lng }, dest.pos, target);
      setFocusReq({ point: { lat: start.lat, lng: start.lng }, nonce: Date.now() });
    } finally {
      setRouteLoading(false);
    }
  };

  const traceAxis = async () => {
    if (!online) {
      setMapMessage({ tone: "warning", text: "Connexion internet requise pour localiser les deux adresses." });
      return;
    }
    setRouteLoading(true);
    setMapMessage(null);
    try {
      const { resolved, missing } = await ensurePoints(["pickup", "destination"]);
      if (!resolved.pickup || !resolved.destination || missing.length > 0) {
        setMapMessage({ tone: "warning", text: "Impossible de localiser les deux adresses pour afficher l'axe de la mission." });
        return;
      }
      await drawRoute(resolved.pickup.pos, resolved.destination.pos, "axis");
    } finally {
      setRouteLoading(false);
    }
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 3) return;
    if (!online) {
      setMapMessage({ tone: "warning", text: "Connexion internet requise pour effectuer une recherche d'adresse." });
      return;
    }
    setSearching(true);
    setMapMessage(null);
    try {
      const g = await geocodeAddress(q.includes("Dakar") || q.includes("Sénégal") ? q : `${q}, Dakar, Sénégal`);
      if (!g) {
        setMapMessage({ tone: "warning", text: "Aucun lieu trouvé pour cette recherche. Essayez un quartier, une avenue ou un point de repère connu." });
        return;
      }
      const pos = { lat: g.lat, lng: g.lng };
      setSearchResult({ pos, label: g.label });
      setFocusReq({ point: pos, nonce: Date.now() });
    } catch {
      setMapMessage({ tone: "warning", text: "Le service de recherche d'adresses ne répond pas. Réessayez dans un instant." });
    } finally {
      setSearching(false);
    }
  };

  const shareMyPosition = async () => {
    if (!gps.position) return;
    const point = { lat: gps.position.lat, lng: gps.position.lng };
    const url = googleMapsPointUrl(point);
    const text = `Position GPS du livreur (${point.lat.toFixed(5)}, ${point.lng.toFixed(5)})`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Ma position — livreur ÑAKUL DARA", text, url });
        return;
      } catch {
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} — ${url}`);
      setMapMessage({ tone: "info", text: "Lien de position copié. Vous pouvez le coller dans un appel ou un message au centre logistique." });
    } catch {
      setMapMessage({ tone: "info", text: `Coordonnées à communiquer : ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` });
    }
  };

  const renderStopInfo = (key: "pickup" | "destination") => {
    if (!selected) return null;
    const loc = key === "pickup" ? selected.pickup : selected.destination;
    const resolved = pointFor(key);
    const nav = navigationLinks(loc, driver.vehicle);
    const title = key === "pickup" ? "Point de collecte" : selected.type === "RETURN_PICKUP" ? "Retour au vendeur" : "Point de livraison";
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={cx("inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide", key === "pickup" ? "text-brand-700" : "text-emerald-800")}>
            {key === "pickup" ? <Package size={15} aria-hidden="true" /> : <Target size={15} aria-hidden="true" />}
            {title}
          </span>
          {resolved ? (
            <span className={cx("rounded-full px-2.5 py-0.5 text-[11px] font-bold", resolved.exact ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")}>
              {resolved.exact ? "Coordonnées exactes" : "Position approximative"}
            </span>
          ) : (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">Adresse texte</span>
          )}
        </div>
        <p className="mt-2.5 font-bold text-ink">{loc.label}</p>
        <p className="text-sm text-ink-soft">{loc.line} · {loc.city}</p>
        <p className="mt-1 text-xs text-ink-mute">{loc.contactName} · <a href={telHref(loc.phone)} className="font-semibold text-brand-700 hover:underline tabular">{loc.phone}</a></p>

        <div className="mt-4 flex flex-wrap gap-2">
          <a href={nav.google} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700">
            <Navigation size={14} aria-hidden="true" />
            Google Maps
          </a>
          <a href={nav.waze} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-brand-200 bg-white px-3 text-xs font-bold text-brand-700 hover:bg-brand-50">
            Waze
          </a>
          <CopyButton value={addressQuery(loc)} label={`Copier l'adresse : ${loc.line}`} compact={false} />
        </div>
        {!loc.point && (
          <button
            type="button"
            onClick={() => void handleLocate([key])}
            disabled={locatingKey !== null}
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:underline disabled:opacity-50"
          >
            <MapPin size={14} aria-hidden="true" />
            {locatingKey === key ? "Recherche de l'adresse…" : "Localiser cette adresse sur la carte"}
          </button>
        )}
      </div>
    );
  };

  const nextTarget = selected ? nextTargetKey(selected.state) : "pickup";
  const targetLoc = selected ? (nextTarget === "pickup" ? selected.pickup : selected.destination) : null;
  const targetNav = targetLoc ? navigationLinks(targetLoc, driver.vehicle) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-brand-700">Repérage & navigation</p>
          <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">Carte de la course</h1>
          <p className="mt-1 text-sm text-ink-mute">Positions GPS du serveur, géocodage à la demande et navigation externe.</p>
        </div>
        {sorted.length > 0 && (
          <div className="w-full sm:w-80">
            <label htmlFor="map-mission-select" className="mb-1 block text-xs font-semibold text-ink-soft">Mission affichée</label>
            <select
              id="map-mission-select"
              value={selected?.id ?? ""}
              onChange={(e) => setSelectedId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
            >
              {sorted.map((m) => <option key={m.id} value={m.id}>{m.reference} — {MISSION_STATE[m.state].label}</option>)}
            </select>
          </div>
        )}
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Compass size={36} className="mx-auto text-brand-600" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-bold text-ink">Aucune mission à afficher sur la carte</h2>
          <p className="mt-1 text-sm text-ink-mute">Vos affectations apparaîtront ici avec leurs points de collecte et de livraison.</p>
        </div>
      ) : (
        <>
          <div className="relative h-[54dvh] min-h-[340px] w-full overflow-hidden rounded-3xl border border-slate-200 shadow-sm lg:h-[calc(100dvh-250px)] lg:min-h-[440px]">
            <Suspense fallback={<MapSkeleton />}>
              <LazyDeliveryMap
                markers={markers}
                routePoints={routeView?.points ?? null}
                dashedRoute={routeView?.kind === "direct"}
                emptyHint="Utilisez « Localiser les deux adresses » ou « Activer le GPS local » pour afficher des repères sur cette carte. Aucune position fictive n'est affichée."
                fitRequestNonce={fitNonce}
                focusRequest={focusReq}
              />
            </Suspense>
            <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
              <button
                type="button"
                aria-label="Me localiser et centrer la carte sur ma position GPS"
                title="Centrer sur ma position"
                onClick={() => void (async () => {
                  const p = gps.position ?? (await gps.enable());
                  if (p) setFocusReq({ point: { lat: p.lat, lng: p.lng }, nonce: Date.now() });
                })()}
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-brand-700 shadow-lg ring-1 ring-slate-200 transition hover:bg-brand-50"
              >
                <LocateFixed size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Cadrer la carte sur tous les repères affichés"
                title="Cadrer sur les repères"
                disabled={markers.length === 0}
                onClick={() => setFitNonce((n) => n + 1)}
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-brand-700 shadow-lg ring-1 ring-slate-200 transition hover:bg-brand-50 disabled:opacity-50"
              >
                <Crosshair size={20} aria-hidden="true" />
              </button>
            </div>
          </div>

          {mapMessage && <Alert tone={mapMessage.tone}>{mapMessage.text}</Alert>}

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-ink">Ma position GPS (sur cet appareil)</h2>
                  <p className="text-xs text-ink-mute">Localisation satellite du téléphone, mise à jour en temps réel.</p>
                </div>
                <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold", gps.position ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700")}>
                  <span className={cx("h-2 w-2 rounded-full", gps.position ? "bg-emerald-600" : "bg-slate-400")} />
                  {gps.status === "loading" ? "Recherche…" : gps.position ? "Active" : "Inactive"}
                </span>
              </div>

              {gps.position && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
                  <span className="font-semibold tabular">{gps.position.lat.toFixed(5)}, {gps.position.lng.toFixed(5)}</span>
                  <span className="font-medium">Précision ±{Math.round(gps.position.accuracy)} m</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {gps.position ? (
                  <>
                    <Button type="button" variant="secondary" className="min-h-[44px] rounded-xl text-xs" onClick={gps.disable}>
                      <Square size={14} aria-hidden="true" />
                      Arrêter le GPS
                    </Button>
                    <Button type="button" variant="ghost" className="min-h-[44px] rounded-xl text-xs" onClick={() => void shareMyPosition()}>
                      <Share2 size={14} aria-hidden="true" />
                      Partager ma position
                    </Button>
                  </>
                ) : (
                  <Button type="button" className="min-h-[44px] rounded-xl text-xs" loading={gps.status === "loading"} onClick={() => void gps.enable()}>
                    <LocateFixed size={15} aria-hidden="true" />
                    Activer le GPS local
                  </Button>
                )}
              </div>

              {gps.error && <Alert tone="warning">{gps.error}</Alert>}
              <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-ink-soft">
                <Lock size={14} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
                <span>Confidentialité : votre position GPS reste sur cet appareil et <strong>n'est pas transmise au serveur</strong>. Seul « Partager ma position » copie le lien à votre initiative.</span>
              </p>
            </section>

            <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-base font-bold text-ink">Itinéraires et localisation des adresses</h2>
                <p className="text-xs text-ink-mute">Aucune adresse n'est envoyée à un service de géocodage sans votre action.</p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[46px] rounded-xl text-xs"
                  loading={locatingKey === "all"}
                  disabled={!online || locatingKey !== null}
                  onClick={() => void handleLocate(["pickup", "destination"])}
                >
                  <MapPin size={15} aria-hidden="true" />
                  Localiser les 2 adresses
                </Button>
                <Button
                  type="button"
                  className="min-h-[46px] rounded-xl text-xs"
                  loading={routeLoading}
                  disabled={!online || routeLoading || locatingKey !== null}
                  onClick={() => void traceFromMyPosition(nextTarget)}
                >
                  <RouteIcon size={15} aria-hidden="true" />
                  Route depuis ma position
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-ink-soft">Route depuis ma position vers :</span>
                <button
                  type="button"
                  onClick={() => void traceFromMyPosition("pickup")}
                  disabled={!online || routeLoading}
                  className="rounded-full bg-slate-100 px-3 py-1.5 font-bold text-slate-700 transition hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
                >
                  La collecte
                </button>
                <button
                  type="button"
                  onClick={() => void traceFromMyPosition("destination")}
                  disabled={!online || routeLoading}
                  className="rounded-full bg-slate-100 px-3 py-1.5 font-bold text-slate-700 transition hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
                >
                  La destination
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => void traceAxis()}
                  disabled={!online || routeLoading}
                  className="min-h-[38px] text-xs font-bold text-brand-700 hover:underline disabled:opacity-50"
                >
                  Tracer l'axe collecte → livraison
                </button>
                {targetNav && (
                  <a href={targetNav.google} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline">
                    Ouvrir la prochaine étape dans Google Maps
                    <Navigation size={13} aria-hidden="true" />
                  </a>
                )}
              </div>

              {routeView && (
                <div className="rounded-2xl border border-brand-100 bg-brand-50/70 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-brand-900">
                        Distance : {formatDistance(routeView.distanceKm)}
                        {routeView.durationMin !== null && ` · ~${routeView.durationMin} min`}
                      </p>
                      <p className="text-[11px] font-medium text-brand-800">
                        {routeView.kind === "road" ? "Itinéraire routier indicatif (OSRM)" : "Ligne directe à vol d'oiseau (pointillés)"}
                      </p>
                    </div>
                    <button type="button" onClick={() => { setRouteView(null); setMapMessage(null); }} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-brand-700 hover:bg-white">Effacer la trace</button>
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <form onSubmit={(e) => void handleSearch(e)} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="map-place-search" className="mb-1.5 block text-xs font-bold text-ink">Rechercher un quartier, une avenue ou un point de repère</label>
                <input
                  id="map-place-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ex. : Place du Souvenir Africain, Dakar"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <Button type="submit" variant="secondary" className="min-h-[44px] rounded-xl" loading={searching} disabled={!online || searchQuery.trim().length < 3}>
                <Search size={16} aria-hidden="true" />
                Rechercher
              </Button>
            </form>
            {searchResult && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-purple-50 px-3.5 py-2.5 text-xs text-purple-950">
                <span className="font-medium">Repère violet sur la carte : {searchResult.label}</span>
                <button type="button" onClick={() => setSearchResult(null)} className="font-bold text-purple-900 hover:underline">Retirer le repère</button>
              </div>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            {renderStopInfo("pickup")}
            {renderStopInfo("destination")}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-ink-soft">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-semibold">
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-brand-600" />Collecte</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-emerald-700" />Destination</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-brand-500 ring-2 ring-brand-200" />Ma position</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-purple-700" />Recherche</span>
            </div>
            <span className="text-ink-mute">Cartes © contributeurs OpenStreetMap · Routage indicatif OSRM</span>
          </div>
        </>
      )}
    </div>
  );
}
