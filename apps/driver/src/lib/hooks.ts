import { useCallback, useEffect, useRef, useState } from "react";
import type { DriverPosition } from "./geo.js";

export interface GeolocationState {
  status: "idle" | "loading" | "active" | "error";
  position: DriverPosition | null;
  error: string | null;
  enable: () => Promise<DriverPosition | null>;
  disable: () => void;
  refresh: () => Promise<DriverPosition | null>;
}

function geolocationErrorMessage(err: GeolocationPositionError): string {
  switch (err.code) {
    case 1:
      return "Accès à la position refusé. Autorisez la localisation dans les réglages de votre navigateur, ou ouvrez directement l'itinéraire dans Google Maps.";
    case 2:
      return "Position GPS introuvable pour le moment. Vérifiez que la localisation du téléphone est activée.";
    default:
      return "Le téléphone met trop de temps à trouver votre position. Réessayez à l'extérieur ou passez par « Itinéraire ».";
  }
}

export function useGeolocation(): GeolocationState {
  const [status, setStatus] = useState<GeolocationState["status"]>("idle");
  const [position, setPosition] = useState<DriverPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watchRef = useRef<number | null>(null);

  const stopWatch = useCallback(() => {
    if (watchRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
    }
    watchRef.current = null;
  }, []);

  const toDriverPosition = useCallback((p: GeolocationPosition): DriverPosition => ({
    lat: p.coords.latitude,
    lng: p.coords.longitude,
    accuracy: p.coords.accuracy,
    heading: Number.isFinite(p.coords.heading) ? p.coords.heading : null,
    speed: Number.isFinite(p.coords.speed) ? p.coords.speed : null,
    at: p.timestamp || Date.now(),
  }), []);

  useEffect(() => () => stopWatch(), [stopWatch]);

  const enable = useCallback((): Promise<DriverPosition | null> => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("error");
      setError("La géolocalisation n'est pas disponible sur cet appareil ou ce navigateur.");
      return Promise.resolve(null);
    }
    setStatus("loading");
    setError(null);
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const dp = toDriverPosition(pos);
          setPosition(dp);
          setStatus("active");
          setError(null);
          stopWatch();
          watchRef.current = navigator.geolocation.watchPosition(
            (p) => { setPosition(toDriverPosition(p)); setStatus("active"); },
            (err) => { setError(geolocationErrorMessage(err)); },
            { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
          );
          resolve(dp);
        },
        (err) => {
          setStatus("error");
          setError(geolocationErrorMessage(err));
          resolve(null);
        },
        { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
      );
    });
  }, [stopWatch, toDriverPosition]);

  const refresh = useCallback((): Promise<DriverPosition | null> => {
    if (watchRef.current !== null) return Promise.resolve(position);
    return enable();
  }, [enable, position]);

  const disable = useCallback(() => {
    stopWatch();
    setStatus("idle");
    setPosition(null);
    setError(null);
  }, [stopWatch]);

  return { status, position, error, enable, disable, refresh };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "L";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
}
