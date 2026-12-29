import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Alert } from "@nakul/ui";
import type { LogisticsGeoPoint } from "@nakul/api-client";
import { DAKAR_CENTER, escapeHtml } from "../lib/geo.js";
import { cx } from "../lib/ui.js";

export interface MapMarker {
  id: string;
  position: LogisticsGeoPoint;
  kind: "pickup" | "destination" | "driver" | "search";
  title: string;
  subtitle?: string | undefined;
  accuracy?: number | undefined;
  popupUrl?: string | undefined;
}

export interface DeliveryMapProps {
  markers: MapMarker[];
  routePoints?: LogisticsGeoPoint[] | null;
  dashedRoute?: boolean;
  center?: LogisticsGeoPoint;
  zoom?: number;
  fitRequestNonce?: number;
  focusRequest?: { point: LogisticsGeoPoint; nonce: number } | null;
  emptyHint?: string | null;
  className?: string;
}

function iconHtml(kind: MapMarker["kind"]): { html: string; iconSize: [number, number]; iconAnchor: [number, number]; popupAnchor: [number, number] } {
  if (kind === "driver") {
    return {
      html: `<div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
        <span class="nd-gps-pulse" style="position:absolute;inset:0;border-radius:9999px;background:rgba(29,82,201,0.28);"></span>
        <span style="position:relative;width:20px;height:20px;border-radius:9999px;background:#1d52c9;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(13,27,62,.4);display:block;"></span>
      </div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      popupAnchor: [0, -16],
    };
  }
  if (kind === "pickup") {
    return {
      html: `<div style="width:36px;height:36px;border-radius:12px;background:#1d52c9;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(13,27,62,.32);display:flex;align-items:center;justify-content:center;color:#ffffff;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>
      </div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 36],
      popupAnchor: [0, -34],
    };
  }
  if (kind === "destination") {
    return {
      html: `<div style="width:38px;height:38px;border-radius:9999px;background:#047857;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(4,120,87,.35);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:800;font-size:16px;line-height:1;">L</div>`,
      iconSize: [38, 38],
      iconAnchor: [19, 38],
      popupAnchor: [0, -36],
    };
  }
  return {
    html: `<div style="width:34px;height:34px;border-radius:9999px;background:#6d28d9;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(109,40,217,.32);display:flex;align-items:center;justify-content:center;color:#ffffff;">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
    </div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 34],
    popupAnchor: [0, -32],
  };
}

export function DeliveryMap({
  markers,
  routePoints,
  dashedRoute = false,
  center,
  zoom = 13,
  fitRequestNonce = 0,
  focusRequest = null,
  emptyHint = null,
  className,
}: DeliveryMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastFocusNonce = useRef(0);
  const lastFitNonce = useRef(fitRequestNonce);
  const initialFitDone = useRef(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let map: L.Map | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let observer: ResizeObserver | null = null;
    try {
      map = L.map(el, { zoomControl: false, attributionControl: true });
      map.setView([center?.lat ?? DAKAR_CENTER.lat, center?.lng ?? DAKAR_CENTER.lng], zoom);
      L.control.zoom({ position: "bottomleft", zoomInTitle: "Zoomer", zoomOutTitle: "Dézoomer" }).addTo(map);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      }).addTo(map);
      layersRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
      setReady(true);
      timer = setTimeout(() => map?.invalidateSize(), 80);
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => map?.invalidateSize());
        observer.observe(el);
      }
    } catch {
      setError("La carte n'a pas pu être initialisée sur cet appareil. Utilisez les boutons d'itinéraire externe.");
    }
    return () => {
      if (timer) clearTimeout(timer);
      observer?.disconnect();
      map?.remove();
      mapRef.current = null;
      layersRef.current = null;
      setReady(false);
    };
    // Carte initialisée une seule fois au montage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layersRef.current;
    if (!ready || !map || !group) return;
    group.clearLayers();

    if (routePoints && routePoints.length >= 2) {
      const latlngs = routePoints.map((p) => [p.lat, p.lng] as [number, number]);
      L.polyline(latlngs, { color: "#ffffff", weight: 10, opacity: 0.85, lineCap: "round" }).addTo(group);
      L.polyline(latlngs, {
        color: dashedRoute ? "#3b4a6b" : "#1d52c9",
        weight: 5,
        opacity: 0.95,
        lineCap: "round",
        lineJoin: "round",
        ...(dashedRoute ? { dashArray: "8 10" } : {}),
      }).addTo(group);
    }

    for (const m of markers) {
      if (m.kind === "driver" && m.accuracy && m.accuracy > 0 && Number.isFinite(m.accuracy)) {
        L.circle([m.position.lat, m.position.lng], {
          radius: m.accuracy,
          color: "#1d52c9",
          weight: 1,
          opacity: 0.35,
          fillColor: "#1d52c9",
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(group);
      }
      const spec = iconHtml(m.kind);
      const marker = L.marker([m.position.lat, m.position.lng], {
        icon: L.divIcon({ className: "", ...spec }),
        title: m.title,
        alt: m.title,
        keyboard: true,
      });
      const subtitleHtml = m.subtitle ? `<div style="color:#5b6985;font-size:12px;margin-top:3px;">${escapeHtml(m.subtitle)}</div>` : "";
      const linkHtml = m.popupUrl
        ? `<a href="${escapeHtml(m.popupUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;font-weight:700;color:#1d52c9;text-decoration:underline;">Ouvrir l'itinéraire</a>`
        : "";
      marker.bindPopup(`<div style="min-width:170px;max-width:240px;font-family:inherit;"><div style="font-weight:700;color:#0d1b3e;">${escapeHtml(m.title)}</div>${subtitleHtml}${linkHtml}</div>`);
      marker.on("add", (e) => {
        e.target.getElement()?.setAttribute("aria-label", m.title);
      });
      marker.addTo(group);
    }

    const realFitNeeded = fitRequestNonce !== lastFitNonce.current || (!initialFitDone.current && markers.length > 0);
    if (realFitNeeded) {
      lastFitNonce.current = fitRequestNonce;
      initialFitDone.current = true;
      if (markers.length === 1 && routePoints && routePoints.length >= 2) {
        const bounds = L.latLngBounds(routePoints.map((p) => [p.lat, p.lng] as [number, number]));
        map.fitBounds(bounds.pad(0.18), { maxZoom: 16, animate: false });
      } else if (markers.length === 1) {
        map.setView([markers[0]!.position.lat, markers[0]!.position.lng], 15, { animate: false });
      } else if (markers.length > 1) {
        const all = routePoints && routePoints.length >= 2 ? [...markers.map((m) => m.position), ...routePoints] : markers.map((m) => m.position);
        map.fitBounds(L.latLngBounds(all.map((p) => [p.lat, p.lng] as [number, number])).pad(0.16), { maxZoom: 16, animate: false });
      }
    }
  }, [ready, markers, routePoints, dashedRoute, fitRequestNonce]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !focusRequest) return;
    if (focusRequest.nonce === lastFocusNonce.current) return;
    lastFocusNonce.current = focusRequest.nonce;
    map.setView([focusRequest.point.lat, focusRequest.point.lng], 16, { animate: false });
  }, [ready, focusRequest]);

  return (
    <div className={cx("relative h-full w-full overflow-hidden bg-slate-100", className)}>
      <div ref={containerRef} className="h-full w-full" role="region" aria-label="Carte interactive OpenStreetMap" />
      {emptyHint && markers.length === 0 && !error && (
        <div className="pointer-events-none absolute inset-x-4 top-4 z-[500] flex justify-center">
          <p className="max-w-md rounded-2xl border border-white/80 bg-white/95 px-4 py-2.5 text-center text-xs font-medium text-ink shadow-lg backdrop-blur">{emptyHint}</p>
        </div>
      )}
      {error && (
        <div className="absolute inset-4 z-[500] flex items-center justify-center">
          <Alert tone="warning">{error}</Alert>
        </div>
      )}
    </div>
  );
}
