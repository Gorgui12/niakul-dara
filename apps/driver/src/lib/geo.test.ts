import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LogisticsLocation } from "@nakul/api-client";
import {
  addressQuery,
  clearGeocodeCache,
  escapeHtml,
  fetchRoadRoute,
  formatDistance,
  geocodeAddress,
  haversineKm,
  navigationLinks,
  telHref,
} from "./geo.js";

const loc = (over: Partial<LogisticsLocation> = {}): LogisticsLocation => ({
  label: "Boutique",
  city: "Dakar",
  line: "Rue 10",
  contactName: "Awa",
  phone: "+221 77 123 45 67",
  instructions: "",
  point: null,
  ...over,
});

describe("geo", () => {
  beforeEach(() => {
    clearGeocodeCache();
  });

  it("calcule distances et formats", () => {
    const d = haversineKm({ lat: 14.6928, lng: -17.4467 }, { lat: 14.742, lng: -17.46 });
    expect(d).toBeGreaterThan(4);
    expect(d).toBeLessThan(7);
    expect(formatDistance(0.25)).toBe("250 m");
    expect(formatDistance(0.01)).toBe("< 50 m");
    expect(formatDistance(3.42)).toContain("km");
    expect(formatDistance(25.3)).toBe("25 km");
  });

  it("construit les requêtes adresse, téléphone et liens de navigation", () => {
    expect(addressQuery(loc())).toBe("Rue 10, Dakar, Sénégal");
    expect(addressQuery(loc({ city: " ", line: "Almadies" }))).toBe("Almadies, Sénégal");
    expect(telHref("+221 77 123 45 67")).toBe("tel:+221771234567");

    const withPoint = navigationLinks(loc({ point: { lat: 14.7, lng: -17.4 } }), "VELO");
    expect(withPoint.google).toContain("destination=14.7%2C-17.4");
    expect(withPoint.google).toContain("travelmode=bicycling");
    expect(withPoint.waze).toContain("ll=14.7,-17.4");

    const withoutPoint = navigationLinks(loc(), "PIETON");
    expect(withoutPoint.google).toContain("travelmode=walking");
    expect(withoutPoint.google).toContain(encodeURIComponent("Rue 10, Dakar, Sénégal"));
    expect(withoutPoint.waze).toContain("q=");
  });

  it("échappe le HTML injecté dans les popups", () => {
    expect(escapeHtml(`<b>"Salut" & 'toi'</b>`)).toBe("&lt;b&gt;&quot;Salut&quot; &amp; &#39;toi&#39;&lt;/b&gt;");
  });

  it("géocode à la demande via Nominatim, marque comme approximatif et met en cache", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([{ lat: "14.72", lon: "-17.45", display_name: "Sandaga, Dakar" }]), { status: 200 })) as unknown as typeof fetch;

    const p1 = await geocodeAddress("  Marché   Sandaga ", { fetchFn });
    expect(p1).toEqual({ lat: 14.72, lng: -17.45, label: "Sandaga, Dakar", approximate: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const calledUrl = String((fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "");
    expect(calledUrl).toContain("https://nominatim.openstreetmap.org/search");
    expect(calledUrl).toContain(encodeURIComponent("Marché Sandaga"));

    const p2 = await geocodeAddress("marché sandaga", { fetchFn });
    expect(p2?.lat).toBe(14.72);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("renvoie null si aucun lieu trouvé et propage l'erreur HTTP en libérant le cache", async () => {
    const fetchEmpty = vi.fn(async () => new Response("[]", { status: 200 })) as unknown as typeof fetch;
    expect(await geocodeAddress("adresse totalement inconnue xyz", { fetchFn: fetchEmpty })).toBeNull();

    clearGeocodeCache();
    const fetchErr = vi.fn(async () => new Response("err", { status: 503 })) as unknown as typeof fetch;
    await expect(geocodeAddress("rue 12 dakar", { fetchFn: fetchErr })).rejects.toThrow();
    await expect(geocodeAddress("rue 12 dakar", { fetchFn: fetchErr })).rejects.toThrow();
    expect(fetchErr).toHaveBeenCalledTimes(2);
  });

  it("récupère un itinéraire routier OSRM et convertit [lng,lat] en {lat,lng}", async () => {
    const payload = {
      code: "Ok",
      routes: [{ distance: 6_500, duration: 1_200, geometry: { coordinates: [[-17.46, 14.69], [-17.45, 14.7]] } }],
    };
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;
    const r = await fetchRoadRoute([{ lat: 14.69, lng: -17.46 }, { lat: 14.7, lng: -17.45 }], { fetchFn });
    expect(r).not.toBeNull();
    expect(r?.distanceKm).toBeCloseTo(6.5);
    expect(r?.durationMin).toBe(20);
    expect(r?.points).toEqual([{ lat: 14.69, lng: -17.46 }, { lat: 14.7, lng: -17.45 }]);

    const bad = vi.fn(async () => new Response(JSON.stringify({ code: "NoRoute" }), { status: 200 })) as unknown as typeof fetch;
    expect(await fetchRoadRoute([{ lat: 14.69, lng: -17.46 }, { lat: 14.7, lng: -17.45 }], { fetchFn: bad })).toBeNull();
  });
});
