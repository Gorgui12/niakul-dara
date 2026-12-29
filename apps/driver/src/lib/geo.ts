import type { LogisticsGeoPoint, LogisticsLocation, VehicleType } from "@nakul/api-client";

/** Centre cartographique par défaut (viewport uniquement, jamais présenté comme une position). */
export const DAKAR_CENTER: LogisticsGeoPoint = { lat: 14.6928, lng: -17.4467 };

export interface DriverPosition extends LogisticsGeoPoint {
  accuracy: number;
  heading: number | null;
  speed: number | null;
  at: number;
}

export interface GeocodedPlace extends LogisticsGeoPoint {
  label: string;
  approximate: true;
}

export interface RoadRoute {
  points: LogisticsGeoPoint[];
  distanceKm: number;
  durationMin: number;
}

const R = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Distance orthodromique (à vol d'oiseau) en kilomètres. */
export function haversineKm(a: LogisticsGeoPoint, b: LogisticsGeoPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km < 0) return "—";
  if (km < 1) {
    const m = Math.round(km * 1000);
    return `${m < 50 ? "< 50" : Math.round(m / 10) * 10} m`;
  }
  if (km < 10) return `${km.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km`;
  return `${Math.round(km).toLocaleString("fr-FR")} km`;
}

export function addressQuery(loc: LogisticsLocation): string {
  return [loc.line, loc.city, "Sénégal"].map((x) => x.trim()).filter(Boolean).join(", ");
}

export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function travelMode(vehicle: VehicleType): string {
  if (vehicle === "PIETON") return "walking";
  if (vehicle === "VELO") return "bicycling";
  return "driving";
}

export function navigationLinks(loc: LogisticsLocation, vehicle: VehicleType) {
  const dest = loc.point ? `${loc.point.lat},${loc.point.lng}` : addressQuery(loc);
  const google = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=${travelMode(vehicle)}`;
  const waze = loc.point
    ? `https://waze.com/ul?ll=${loc.point.lat},${loc.point.lng}&navigate=yes`
    : `https://waze.com/ul?q=${encodeURIComponent(addressQuery(loc))}&navigate=yes`;
  return { google, waze };
}

export function googleMapsPointUrl(point: LogisticsGeoPoint, label?: string): string {
  const base = `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lng}`;
  return label ? `${base}&destination_name=${encodeURIComponent(label)}` : base;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface GeoRequestOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

const geocodeCache = new Map<string, Promise<GeocodedPlace | null>>();
let geocodeChain: Promise<unknown> = Promise.resolve();
let lastGeocodeAt = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchWithTimeout(url: string, signal: AbortSignal | undefined, fetchFn: typeof fetch, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetchFn(url, { signal: controller.signal, headers: { Accept: "application/json" } });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Recherche d'adresse à la demande (Nominatim / OpenStreetMap), limitée à 1 requête / seconde et mise en cache. */
export function geocodeAddress(query: string, options: GeoRequestOptions = {}): Promise<GeocodedPlace | null> {
  const normalized = query.trim().replace(/\s+/g, " ");
  if (normalized.length < 3) return Promise.resolve(null);
  const key = normalized.toLowerCase();
  const cached = geocodeCache.get(key);
  if (cached) return cached;

  const job = geocodeChain.then(async () => {
    const wait = lastGeocodeAt > 0 ? Math.max(0, 1100 - (Date.now() - lastGeocodeAt)) : 0;
    if (wait > 0) await sleep(wait);
    if (options.signal?.aborted) return null;
    lastGeocodeAt = Date.now();
    const fetchFn = options.fetchFn ?? fetch;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(normalized)}`;
    const res = await fetchWithTimeout(url, options.signal, fetchFn);
    if (!res.ok) throw new Error("Le service de localisation des adresses est momentanément indisponible.");
    const data = (await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
    const first = data[0];
    if (!first) return null;
    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, label: first.display_name || normalized, approximate: true as const };
  });

  geocodeChain = job.catch(() => undefined);
  geocodeCache.set(key, job);
  job.catch(() => { geocodeCache.delete(key); });
  return job;
}

/** Vidage du cache de géocodage (utile pour les tests). */
export function clearGeocodeCache(): void {
  geocodeCache.clear();
  geocodeChain = Promise.resolve();
  lastGeocodeAt = 0;
}

/** Calcule un itinéraire routier indicatif via OSRM (serveur public de démonstration). */
export async function fetchRoadRoute(points: LogisticsGeoPoint[], options: GeoRequestOptions = {}): Promise<RoadRoute | null> {
  if (points.length < 2) return null;
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(";");
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
  const fetchFn = options.fetchFn ?? fetch;
  const res = await fetchWithTimeout(url, options.signal, fetchFn, 9000);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    code?: string;
    routes?: Array<{ distance?: number; duration?: number; geometry?: { coordinates?: Array<[number, number]> } }>;
  };
  const r = data.code === "Ok" ? data.routes?.[0] : undefined;
  const raw = r?.geometry?.coordinates;
  if (!r || !raw || raw.length < 2 || !r.distance || !r.duration) return null;
  return {
    points: raw.map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)),
    distanceKm: r.distance / 1000,
    durationMin: Math.max(1, Math.round(r.duration / 60)),
  };
}
