import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App.js";
import { fakeServer, renderApp } from "./testutil.js";

const loc = (over: Record<string, string> = {}) => ({ label: "Point", city: "Dakar", line: "Rue 1", contactName: "Awa", phone: "770000000", instructions: "", point: null, ...over });
const driver = { id: "drv_1", accountId: "acc_1", name: "Moussa Diop", phone: "771111111", status: "AVAILABLE", active: true, vehicle: "MOTO", capacity: 2, zoneIds: ["Dakar-Plateau"], verification: "VERIFIED", documents: [], createdAt: 0, updatedAt: 0 };
const mission = (over: Record<string, unknown> = {}) => ({ id: "m1", reference: "MIS-1", type: "DELIVERY", state: "ASSIGNED", driverId: "drv_1", parcelIds: ["p1"], pickup: loc({ label: "Boutique" }), destination: loc({ label: "Chez Fatou" }), zone: "Dakar-Plateau", priority: 0, createdAt: 1_000, dueAt: null, assignedAt: 1_000, acceptedAt: null, collectedAt: null, completedAt: null, attempts: 0, deliveryCodeHash: "x", history: [], ...over });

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
