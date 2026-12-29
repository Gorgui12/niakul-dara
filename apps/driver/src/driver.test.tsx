import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LogisticsIncident, MissionState } from "@nakul/api-client";
import { App } from "./App.js";
import { clearGeocodeCache } from "./lib/geo.js";
import { fakeServer, renderApp } from "./testutil.js";

vi.mock("./components/DeliveryMap.js", () => ({
  DeliveryMap: (props: { markers?: unknown[] }) => <div data-testid="mock-map" data-markers={props.markers?.length ?? 0} />,
}));

const loc = (over: Record<string, unknown> = {}) => ({ label: "Point", city: "Dakar", line: "Rue 1", contactName: "Awa", phone: "770000000", instructions: "", point: null, ...over });
const driver = { id: "drv_1", accountId: "acc_1", name: "Moussa Diop", phone: "771111111", status: "AVAILABLE", active: true, vehicle: "MOTO", capacity: 2, zoneIds: ["Dakar-Plateau"], verification: "VERIFIED", documents: [], createdAt: 0, updatedAt: 0 };
const mission = (over: Record<string, unknown> = {}) => ({ id: "m1", reference: "MIS-1", type: "DELIVERY", state: "ASSIGNED", driverId: "drv_1", parcelIds: ["p1"], pickup: loc({ label: "Boutique" }), destination: loc({ label: "Chez Fatou" }), zone: "Dakar-Plateau", priority: 0, createdAt: 1_000, dueAt: null, assignedAt: 1_000, acceptedAt: null, collectedAt: null, completedAt: null, attempts: 0, deliveryCodeHash: "x", history: [], ...over });

const parcel = {
  id: "p1",
  reference: "COL-1",
  orderId: "ord_1",
  sellerOrderId: "so_1",
  storeId: "st_1",
  storeName: "Boutique Test",
  pickup: loc({ label: "Boutique" }),
  destination: loc({ label: "Chez Fatou" }),
  state: "ASSIGNED",
  missionId: "m1",
  description: "Carton chaussures",
  weightGrams: 1200,
  instructions: "",
  createdAt: 500,
  updatedAt: 1_000,
};

const authOk = () => ({ body: { user: { id: "acc_1", email: "l@x.sn", name: "Moussa", role: "DRIVER" } } });
const bodyOf = (init: RequestInit | undefined) => JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
const mobileNav = () => within(screen.getByRole("navigation", { name: "Navigation mobile" }));

afterEach(() => {
  vi.unstubAllGlobals();
  clearGeocodeCache();
});

describe("application livreur", () => {
  it("un visiteur anonyme voit l'écran de connexion", async () => {
    const s = fakeServer({ "GET /api/v1/auth/me": () => ({ status: 401, body: { error: { code: "UNAUTHENTICATED", message: "non" } } }) });
    renderApp(<App />, s.fetchFn);
    expect(await screen.findByText("Espace livreur")).toBeInTheDocument();
    expect(await screen.findByLabelText("Adresse e-mail")).toBeInTheDocument();
  });

  it("un compte BUYER n'a pas accès à l'espace livreur", async () => {
    const s = fakeServer({
      "GET /api/v1/auth/me": () => ({ body: { user: { id: "acc_9", email: "b@x.sn", name: "Binta", role: "BUYER" } } }),
    });
    renderApp(<App />, s.fetchFn);
    expect(await screen.findByText("Espace livreur")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accepter" })).not.toBeInTheDocument();
  });

  it("un compte DRIVER non relié à une fiche est redirigé vers une explication, sans mission", async () => {
    const s = fakeServer({
      "GET /api/v1/auth/me": () => ({ body: { user: { id: "acc_9", email: "b@x.sn", name: "Binta", role: "DRIVER" } } }),
      "GET /api/v1/driver/me": () => ({ status: 403, body: { error: { code: "FORBIDDEN", message: "Ce compte n'est pas associé à un livreur" } } }),
    });
    renderApp(<App />, s.fetchFn);
    expect(await screen.findByText(/n'est pas relié à un livreur/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accepter" })).not.toBeInTheDocument();
  });

  it("un livreur vérifié voit ses missions et peut accepter (appel serveur)", async () => {
    const s = fakeServer({
      "GET /api/v1/auth/me": () => ({ body: { user: { id: "acc_1", email: "l@x.sn", name: "Moussa", role: "DRIVER" } } }),
      "GET /api/v1/driver/me": () => ({ body: { driver, missions: [mission()] } }),
      "POST /api/v1/driver/missions/m1/accept": () => ({ body: mission({ state: "ACCEPTED", acceptedAt: 2_000 }) }),
    });
    renderApp(<App />, s.fetchFn);
    expect(await screen.findByText("Moussa Diop")).toBeInTheDocument();
    const accept = await screen.findByRole("button", { name: "Accepter" });
    await userEvent.click(accept);
    await waitFor(() => expect(s.calls.find((c) => c.key === "POST /api/v1/driver/missions/m1/accept")).toBeTruthy());
    expect(screen.getByText("Collecte")).toBeInTheDocument();
    expect(screen.getByText("Livraison")).toBeInTheDocument();
  });
});

describe("parcours terrain et nouveaux onglets", () => {
  it("conduit le livreur de l'assignation à la remise avec code (échec puis succès), sans appel externe automatique", async () => {
    const extFetch = vi.fn(() => Promise.reject(new Error("aucun réseau externe attendu")));
    vi.stubGlobal("fetch", extFetch);

    let state: MissionState = "ASSIGNED";
    const current = () => mission({
      state,
      acceptedAt: state === "ASSIGNED" ? null : 2_000,
      collectedAt: ["COLLECTED", "OUT_FOR_DELIVERY", "COMPLETED"].includes(state) ? 3_000 : null,
      completedAt: state === "COMPLETED" ? 4_000 : null,
    });
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver, missions: [current()] } }),
      "GET /api/v1/driver/missions/m1": () => ({ body: { mission: current(), parcels: [parcel] } }),
      "POST /api/v1/driver/missions/m1/accept": () => { state = "ACCEPTED"; return { body: current() }; },
      "POST /api/v1/driver/missions/m1/arrive": () => { state = "AT_PICKUP"; return { body: current() }; },
      "POST /api/v1/driver/missions/m1/pickup": () => { state = "COLLECTED"; return { body: current() }; },
      "POST /api/v1/driver/missions/m1/depart": () => { state = "OUT_FOR_DELIVERY"; return { body: current() }; },
      "POST /api/v1/driver/missions/m1/complete": (init) => {
        const b = bodyOf(init);
        if (b.code !== "482910") return { status: 400, body: { error: { code: "DELIVERY_CODE_INVALID", message: "Code de remise invalide. Vérifiez auprès du destinataire." } } };
        state = "COMPLETED";
        return { body: current() };
      },
    });

    renderApp(<App />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Accepter" }));
    await userEvent.click(await screen.findByRole("button", { name: /arrivé au point de collecte/i }));

    const confirmPickup = await screen.findByRole("button", { name: /confirmer la collecte/i });
    expect(confirmPickup).toBeDisabled();
    const cb = await screen.findByRole("checkbox");
    await userEvent.click(cb);
    expect(confirmPickup).toBeEnabled();
    await userEvent.click(confirmPickup);

    await userEvent.click(await screen.findByRole("button", { name: /démarrer la livraison/i }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirmer la livraison" }));

    const dlg = await screen.findByRole("dialog");
    const codeInput = within(dlg).getByLabelText("Code de remise");
    await userEvent.type(codeInput, "123456");
    await userEvent.click(within(dlg).getByRole("button", { name: "Valider" }));

    const alert = await within(dlg).findByRole("alert");
    expect(alert).toHaveTextContent(/invalide/i);
    expect(within(dlg).getAllByRole("alert")).toHaveLength(1);

    await userEvent.clear(codeInput);
    await userEvent.type(codeInput, "482910");
    await userEvent.click(within(dlg).getByRole("button", { name: "Valider" }));

    expect(await screen.findByText("Terminée")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Code de remise")).toBeNull());

    const pickupBody = s.calls.find((c) => c.key === "POST /api/v1/driver/missions/m1/pickup");
    expect(bodyOf(pickupBody?.init).scannedParcelIds).toEqual(["p1"]);
    expect(extFetch).not.toHaveBeenCalled();
  });

  it("refuse une mission avec motif et retire la mission de l'écran", async () => {
    let current = mission();
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver, missions: current.driverId === null ? [] : [current] } }),
      "POST /api/v1/driver/missions/m1/reject": (init) => {
        current = mission({ state: "UNASSIGNED", driverId: null });
        return { body: { ...current, history: [{ at: 5_000, actor: "DRIVER", event: "REJECT", from: "ASSIGNED", to: "UNASSIGNED", note: String(bodyOf(init).reason) }] } };
      },
    });
    renderApp(<App />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Refuser" }));
    const dlg = await screen.findByRole("dialog");
    await userEvent.type(within(dlg).getByLabelText("Motif du refus"), "Véhicule en panne");
    await userEvent.click(within(dlg).getByRole("button", { name: "Confirmer le refus" }));

    expect(await screen.findByText("Aucune mission sur votre tableau")).toBeInTheDocument();
    const call = s.calls.find((c) => c.key === "POST /api/v1/driver/missions/m1/reject");
    expect(bodyOf(call?.init)).toEqual({ reason: "Véhicule en panne" });
  });

  it("signale un échec non terminal puis retrouve la mission en livraison", async () => {
    let current = mission({ state: "OUT_FOR_DELIVERY", acceptedAt: 2_000, collectedAt: 3_000 });
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver: { ...driver, status: "ON_MISSION" }, missions: [current] } }),
      "POST /api/v1/driver/missions/m1/fail": () => {
        current = mission({ state: "OUT_FOR_DELIVERY", attempts: 1, acceptedAt: 2_000, collectedAt: 3_000 });
        return { body: current };
      },
    });
    renderApp(<App />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Signaler une livraison impossible" }));
    const dlg = await screen.findByRole("dialog");
    await userEvent.selectOptions(within(dlg).getByLabelText("Motif de l'échec"), "RECIPIENT_ABSENT");
    await userEvent.type(within(dlg).getByLabelText("Précisions terrain"), "Client injoignable après 3 appels");
    await userEvent.click(within(dlg).getByRole("button", { name: "Signaler l'échec" }));

    expect(await screen.findByText(/relancée immédiatement/i)).toBeInTheDocument();
    const call = s.calls.find((c) => c.key === "POST /api/v1/driver/missions/m1/fail");
    expect(bodyOf(call?.init)).toEqual({ reason: "RECIPIENT_ABSENT", note: "Client injoignable après 3 appels" });
  });

  it("signale un incident et consulte le suivi des incidents dans Activité", async () => {
    let incidents: LogisticsIncident[] = [
      { id: "inc_1", missionId: "m1", parcelId: null, kind: "PARCEL_DAMAGED", reason: null, note: "Carton mouillé", status: "OPEN", reportedBy: "drv_1", at: Date.now() - 3_600_000, resolution: null },
      { id: "inc_2", missionId: "m1", parcelId: null, kind: "ACCESS", reason: null, note: "Portail fermé", status: "RESOLVED", reportedBy: "drv_1", at: Date.now() - 86_400_000, resolution: { by: "ops", note: "Code d'accès transmis au livreur", at: Date.now() - 80_000_000 } },
    ];
    const m = mission({ state: "OUT_FOR_DELIVERY", acceptedAt: 2_000, collectedAt: 3_000 });
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver: { ...driver, status: "ON_MISSION" }, missions: [m] } }),
      "GET /api/v1/driver/missions/m1": () => ({ body: { mission: m, parcels: [parcel] } }),
      "GET /api/v1/driver/incidents": () => ({ body: incidents }),
      "POST /api/v1/driver/missions/m1/incidents": (init) => {
        const b = bodyOf(init);
        const created: LogisticsIncident = { id: "inc_new", missionId: "m1", parcelId: (b.parcelId as string | undefined) ?? null, kind: b.kind as LogisticsIncident["kind"], reason: null, note: String(b.note), status: "OPEN", reportedBy: "drv_1", at: Date.now(), resolution: null };
        incidents = [created, ...incidents];
        return { body: created };
      },
    });
    renderApp(<App />, s.fetchFn);

    await userEvent.click(await screen.findByRole("button", { name: "Signaler un incident" }));
    const dlg = await screen.findByRole("dialog");
    await userEvent.selectOptions(within(dlg).getByLabelText("Type d'incident"), "SAFETY");
    await within(dlg).findByRole("option", { name: /COL-1/ });
    await userEvent.selectOptions(within(dlg).getByLabelText("Colis concerné (facultatif)"), "p1");
    await userEvent.type(within(dlg).getByLabelText("Description détaillée"), "Zone inondée, accès impraticable en moto");
    await userEvent.click(within(dlg).getByRole("button", { name: "Envoyer le signalement" }));

    expect(await screen.findByText(/Incident transmis au centre logistique/i)).toBeInTheDocument();
    const sent = s.calls.find((c) => c.key === "POST /api/v1/driver/missions/m1/incidents");
    expect(bodyOf(sent?.init)).toMatchObject({ kind: "SAFETY", parcelId: "p1" });

    await userEvent.click(mobileNav().getByRole("button", { name: "Activité" }));
    expect(await screen.findByText("Mon activité")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Incidents" }));

    expect(await screen.findByText(/Zone inondée, accès impraticable en moto/)).toBeInTheDocument();
    expect(screen.getByText("Code d'accès transmis au livreur")).toBeInTheDocument();
    expect(screen.getAllByText("En traitement").length).toBeGreaterThan(0);
  });

  it("filtre l'historique de missions dans Activité et ouvre le détail complet", async () => {
    const now = Date.now();
    const done = mission({ id: "mdone", reference: "MIS-DONE", state: "COMPLETED", acceptedAt: now - 3_600_000, completedAt: now - 3_000_000 });
    const cancelled = mission({ id: "mcanc", reference: "MIS-CANC", state: "CANCELLED", createdAt: now - 50_000_000, history: [{ at: now - 50_000_000, actor: "OPERATOR", event: "CANCEL", from: "ASSIGNED", to: "CANCELLED", note: "Doublon" }] });
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver, missions: [done, cancelled] } }),
      "GET /api/v1/driver/missions/mdone": () => ({ body: { mission: done, parcels: [parcel] } }),
    });
    renderApp(<App />, s.fetchFn);
    await screen.findByText("Moussa Diop");

    await userEvent.click(mobileNav().getByRole("button", { name: "Activité" }));
    expect(await screen.findByText("Mon activité")).toBeInTheDocument();
    expect(screen.getByText("MIS-DONE")).toBeInTheDocument();
    expect(screen.getByText("MIS-CANC")).toBeInTheDocument();
    expect(screen.getByText(/Aucun gain financier n'est estimé/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Livrées" }));
    expect(screen.getByText("MIS-DONE")).toBeInTheDocument();
    expect(screen.queryByText("MIS-CANC")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Consulter le détail de MIS-DONE" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByRole("heading", { name: "Mission MIS-DONE" })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Mission MIS-DONE" })).toBeNull());
  });

  it("affiche la carte complète sans géocoder automatiquement, puis localise et trace sur demande", async () => {
    const m = mission({
      state: "ACCEPTED",
      acceptedAt: 2_000,
      pickup: loc({ label: "Boutique", point: { lat: 14.71, lng: -17.44 } }),
      destination: loc({ label: "Chez Fatou" }),
    });
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver, missions: [m] } }),
    });
    const externalCalls: string[] = [];
    const extFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      externalCalls.push(url);
      if (url.includes("nominatim.openstreetmap.org")) {
        return new Response(JSON.stringify([{ lat: "14.73", lon: "-17.46", display_name: "Chez Fatou, Dakar" }]), { status: 200 });
      }
      if (url.includes("router.project-osrm.org")) {
        return new Response(JSON.stringify({ code: "Ok", routes: [{ distance: 4_200, duration: 900, geometry: { coordinates: [[-17.44, 14.71], [-17.46, 14.73]] } }] }), { status: 200 });
      }
      throw new Error(`URL externe inattendue : ${url}`);
    });
    vi.stubGlobal("fetch", extFetch);

    renderApp(<App />, s.fetchFn);
    await screen.findByText("Moussa Diop");
    expect(extFetch).not.toHaveBeenCalled();
    expect(screen.queryByTestId("mock-map")).toBeNull();

    await userEvent.click(mobileNav().getByRole("button", { name: "Carte" }));
    expect(await screen.findByTestId("mock-map")).toBeInTheDocument();
    expect(extFetch).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Localiser les 2 adresses" }));
    expect(await screen.findByText(/Adresses localisées sur la carte/i)).toBeInTheDocument();
    expect(externalCalls.some((u) => u.includes("nominatim.openstreetmap.org"))).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Tracer l'axe collecte → livraison" }));
    expect(await screen.findByText(/Trace routier indicatif calculé/i)).toBeInTheDocument();
    expect(externalCalls.some((u) => u.includes("router.project-osrm.org"))).toBe(true);
    expect(screen.getAllByRole("link", { name: /Google Maps/i }).length).toBeGreaterThan(0);
  });

  it("modifie la disponibilité depuis le Profil", async () => {
    let status: "AVAILABLE" | "UNAVAILABLE" = "AVAILABLE";
    const s = fakeServer({
      "GET /api/v1/auth/me": authOk,
      "GET /api/v1/driver/me": () => ({ body: { driver: { ...driver, status }, missions: [] } }),
      "POST /api/v1/driver/availability": (init) => {
        status = bodyOf(init).status as "AVAILABLE" | "UNAVAILABLE";
        return { body: { ...driver, status } };
      },
    });
    renderApp(<App />, s.fetchFn);
    await screen.findByText("Moussa Diop");

    await userEvent.click(mobileNav().getByRole("button", { name: "Profil" }));
    await userEvent.click(await screen.findByRole("button", { name: "En pause" }));
    await waitFor(() => {
      const call = s.calls.find((c) => c.key === "POST /api/v1/driver/availability");
      expect(call && bodyOf(call.init).status).toBe("UNAVAILABLE");
    });
  });
});
