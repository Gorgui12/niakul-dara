import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { App } from "./App.js";
import { Dashboard } from "./pages/Dashboard.js";
import { Stores } from "./pages/Stores.js";
import { Moderation } from "./pages/Moderation.js";
import { Audit } from "./pages/Audit.js";
import { Categories } from "./pages/Categories.js";
import { fakeServer, renderApp } from "./testutil.js";

const staff = (staffRole: string, permissions: string[]) => ({ "GET /api/v1/auth/me": () => ({ body: { user: { id: "u1", email: "a@b.c", name: "Awa", role: "ADMIN", staffRole, permissions } } }) });
const emptySummary = { currency: "XOF", period: { from: 0, to: 86_400_000, timezone: "Africa/Dakar" }, generatedAt: 1_000_000, orders: { received: 0, confirmed: 0, pendingPayment: 0, failedPayments: 0 }, operations: { delayedParcels: 0, deliveryIncidents: 0, openClaims: 0, paymentAnomalies: 0 }, sellers: { byStatus: { PENDING: 0, APPROVED: 0, SUSPENDED: 0, REJECTED: 0 }, active: 0 }, catalog: { pendingModeration: 0 }, finance: null, paymentBreakdown: {}, statusBreakdown: {}, series: [{ day: "1970-01-01", orders: 0, confirmedOrders: 0, confirmedVolumeMinor: null, newSellers: 0 }], claimsByStore: [], priorities: [], cases: null };
const sellerRow = { id: "sto_1", name: "Boutique Nouvelle", slug: "b", city: "Saint-Louis", status: "PENDING", reviewNote: null, createdAt: 1_000, ownerName: "Vendeur", ownerEmail: "v@x.sn", phone: "", products: 0, pendingProducts: 0, orders: 0, acceptanceRate: null, refusalRate: null, claims: 0, claimRate: null, deliveryIncidents: 0, lastActivityAt: null };
const counts = { PENDING: 1, APPROVED: 0, SUSPENDED: 0, REJECTED: 0 };

describe("navigation et permissions (affichage)", () => {
  it("un modérateur ne voit que ses modules ; un compte sans rôle est averti", async () => {
    renderApp(<App />, fakeServer({ ...staff("CATALOG_MODERATOR", ["dashboard.view", "sellers.view", "catalog.view", "catalog.moderate"]), "GET /api/v1/admin/summary": () => ({ body: emptySummary }) }).fetchFn, "/");
    const nav = await screen.findByRole("navigation", { name: /administration/i });
    expect(within(nav).getByRole("link", { name: "Modération" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Boutiques" })).toBeInTheDocument();
    for (const hidden of ["Finances", "Journal d'audit", "Accès du personnel", "Commandes"]) expect(within(nav).queryByRole("link", { name: hidden })).not.toBeInTheDocument();
    expect(screen.getByText("Modérateur catalogue")).toBeInTheDocument();
  });
  it("sans aucune permission : message explicite, aucun module", async () => {
    renderApp(<App />, fakeServer({ ...staff("", []), "GET /api/v1/admin/summary": () => ({ status: 403, body: { error: { code: "FORBIDDEN", message: "non" } } }) }).fetchFn, "/");
    expect(await screen.findByText(/aucune permission/i)).toBeInTheDocument();
    expect(await screen.findByText(/accès non autorisé/i)).toBeInTheDocument();
  });
});

describe("tableau de bord", () => {
  it("affiche les priorités avec lien et explication ; la finance absente n'est pas inventée", async () => {
    const s = { ...emptySummary, priorities: [{ id: "claims", priority: 1, count: 2, title: "Réclamations clients", explanation: "Des clients ont signalé un problème.", action: "Examiner.", href: "/litiges" }] };
    renderApp(<Routes><Route path="/" element={<Dashboard />} /></Routes>, fakeServer({ ...staff("SUPPORT", ["dashboard.view"]), "GET /api/v1/admin/summary": () => ({ body: s }) }).fetchFn);
    expect(await screen.findByText("Réclamations clients")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ouvrir" })).toHaveAttribute("href", "/litiges");
    expect(screen.queryByText(/Commission de la plateforme/)).not.toBeInTheDocument();
    expect(screen.getByText(/Données du/)).toBeInTheDocument();
  });
  it("sans priorité : le dit simplement, sans fabriquer d'alerte", async () => {
    renderApp(<Routes><Route path="/" element={<Dashboard />} /></Routes>, fakeServer({ ...staff("AUDITOR", ["dashboard.view"]), "GET /api/v1/admin/summary": () => ({ body: emptySummary }) }).fetchFn);
    expect(await screen.findByText(/rien à traiter pour le moment/i)).toBeInTheDocument();
  });
});

describe("décisions", () => {
  it("valider une boutique envoie le statut attendu ; le succès n'apparaît qu'après la réponse du serveur", async () => {
    let status = "PENDING";
    const s = fakeServer({
      ...staff("OPERATIONS", ["sellers.view", "sellers.decide"]),
      "GET /api/v1/admin/sellers": () => ({ body: { items: [{ ...sellerRow, status }], total: 1, limit: 20, offset: 0, counts } }),
      "POST /api/v1/admin/sellers/sto_1/decision": () => { status = "APPROVED"; return { body: {} }; },
    });
    renderApp(<Routes><Route path="/" element={<Stores />} /></Routes>, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Valider" }));
    await waitFor(() => expect(within(screen.getByRole("listitem")).getByText("Validée")).toBeInTheDocument());
    const call = s.calls.find((c) => c.key.includes("/decision"))!;
    expect(JSON.parse(String(call.init?.body))).toMatchObject({ decision: "APPROVE", expectedStatus: "PENDING" });
  });
  it("une erreur serveur (ex. conflit) est affichée, jamais un faux succès", async () => {
    const s = fakeServer({
      ...staff("OPERATIONS", ["sellers.view", "sellers.decide"]),
      "GET /api/v1/admin/sellers": () => ({ body: { items: [sellerRow], total: 1, limit: 20, offset: 0, counts } }),
      "POST /api/v1/admin/sellers/sto_1/decision": () => ({ status: 409, body: { error: { code: "CONFLICT", message: "Le statut a changé entre-temps" } } }),
    });
    renderApp(<Routes><Route path="/" element={<Stores />} /></Routes>, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Valider" }));
    expect(await screen.findByText(/statut a changé/i)).toBeInTheDocument();
    expect(screen.queryByText("Validée")).not.toBeInTheDocument();
  });
  it("sans permission de décision : pas de bouton Valider", async () => {
    renderApp(<Routes><Route path="/" element={<Stores />} /></Routes>, fakeServer({ ...staff("AUDITOR", ["sellers.view"]), "GET /api/v1/admin/sellers": () => ({ body: { items: [sellerRow], total: 1, limit: 20, offset: 0, counts } }) }).fetchFn);
    await screen.findByText("Boutique Nouvelle");
    expect(screen.queryByRole("button", { name: "Valider" })).not.toBeInTheDocument();
  });
});

describe("modération", () => {
  const item = { id: "prd_1", title: "Bureau", description: "Un bureau.", category: "Bureau", storeId: "sto_1", storeName: "Atelier", moderation: "PENDING", moderationNote: null, published: true, priceMinor: 85000, currency: "XOF", available: 3, updatedAt: 42, incomplete: true, live: false };
  it("le rejet exige un motif, qui est transmis avec la version vue de la fiche", async () => {
    const s = fakeServer({
      ...staff("CATALOG_MODERATOR", ["catalog.view", "catalog.moderate"]),
      "GET /api/v1/admin/catalog": () => ({ body: { items: [item], total: 1, limit: 100, offset: 0, counts: { PENDING: 1, APPROVED: 0, REJECTED: 0 }, categories: [] } }),
      "POST /api/v1/admin/products/prd_1/moderate": () => ({ body: {} }),
    });
    renderApp(<Routes><Route path="/" element={<Moderation />} /></Routes>, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Rejeter" }));
    const dlg = await screen.findByRole("dialog");
    await userEvent.click(within(dlg).getByRole("button", { name: /confirmer le rejet/i }));
    expect(s.calls.some((c) => c.key.includes("/moderate"))).toBe(false);
    await userEvent.type(within(dlg).getByLabelText("Motif du rejet"), "Photos manquantes");
    await userEvent.click(within(dlg).getByRole("button", { name: /confirmer le rejet/i }));
    await waitFor(() => expect(s.calls.some((c) => c.key.includes("/moderate"))).toBe(true));
    expect(JSON.parse(String(s.calls.find((c) => c.key.includes("/moderate"))!.init?.body))).toEqual({ decision: "REJECTED", note: "Photos manquantes", expectedUpdatedAt: 42 });
  });
  it("lecture seule : aucun bouton de décision", async () => {
    renderApp(<Routes><Route path="/" element={<Moderation />} /></Routes>, fakeServer({ ...staff("AUDITOR", ["catalog.view"]), "GET /api/v1/admin/catalog": () => ({ body: { items: [item], total: 1, limit: 100, offset: 0, counts: { PENDING: 1, APPROVED: 0, REJECTED: 0 }, categories: [] } }) }).fetchFn);
    await screen.findByText("Bureau");
    expect(screen.queryByRole("button", { name: "Approuver" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rejeter" })).not.toBeInTheDocument();
  });
});

describe("journal d'audit", () => {
  it("signale une chaîne rompue et affiche motif, avant et après", async () => {
    const page = (intact: boolean) => ({ items: [{ seq: 3, at: 1_000, actor: "u1", actorName: "Awa", action: "STORE_SUSPEND", subject: "store:sto_1", detail: { role: "OPERATIONS", reason: "Plaintes répétées", before: { status: "APPROVED" }, after: { status: "SUSPENDED" } }, hash: "abc" }], total: 1, limit: 30, offset: 0, intact, generatedAt: 2_000 });
    renderApp(<Routes><Route path="/" element={<Audit />} /></Routes>, fakeServer({ ...staff("AUDITOR", ["audit.view"]), "GET /api/v1/admin/audit": () => ({ body: page(false) }) }).fetchFn);
    expect(await screen.findByText(/intégrité compromise/i)).toBeInTheDocument();
    expect(screen.getByText("Boutique suspendue")).toBeInTheDocument();
    expect(screen.getByText(/Motif : Plaintes répétées/)).toBeInTheDocument();
    expect(screen.getByText(/"status":"SUSPENDED"/)).toBeInTheDocument();
  });
});

describe("catégories du catalogue", () => {
  const cat = (id: string, name: string, parentId: string | null, active = true) => ({ id, name, parentId, active, order: 10, icon: "box", attributeCount: 2, capabilities: [], productCount: 3 });
  const list = (canManage: boolean) => ({ canManage, items: [cat("mode", "Mode et vêtements", null), cat("mode-femme", "Mode femme", "mode")] });
  it("affiche l'arborescence du serveur ; la désactivation exige un motif et n'est proposée qu'avec le droit", async () => {
    const s = fakeServer({ ...staff("CATALOG_MODERATOR", ["catalog.view", "catalog.categories"]), "GET /api/v1/admin/categories": () => ({ body: list(true) }), "PATCH /api/v1/admin/categories/mode-femme": () => ({ body: cat("mode-femme", "Mode femme", "mode", false) }) });
    renderApp(<Categories />, s.fetchFn);
    expect(await screen.findByText("(mode-femme)")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Désactiver" })[1]!);
    const dlg = await screen.findByRole("dialog");
    await userEvent.click(within(dlg).getByRole("button", { name: "Confirmer" }));
    expect(s.calls.some((c) => c.key.startsWith("PATCH"))).toBe(false); // pas de motif : rien n'est envoyé
    await userEvent.type(within(dlg).getByLabelText("Motif"), "Aucun vendeur conforme");
    await userEvent.click(within(dlg).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(s.calls.some((c) => c.key === "PATCH /api/v1/admin/categories/mode-femme")).toBe(true));
    expect(JSON.parse(String(s.calls.find((c) => c.key.startsWith("PATCH"))!.init!.body))).toMatchObject({ active: false, reason: "Aucun vendeur conforme" });
    expect(await screen.findByText(/aucun produit n'a été supprimé/i)).toBeInTheDocument();
  });
  it("consultation seule : aucun bouton d'écriture", async () => {
    renderApp(<Categories />, fakeServer({ ...staff("AUDITOR", ["catalog.view"]), "GET /api/v1/admin/categories": () => ({ body: list(false) }) }).fetchFn);
    expect(await screen.findByText("Mode et vêtements")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Désactiver" })).not.toBeInTheDocument();
    expect(screen.getByText(/consultation seule/i)).toBeInTheDocument();
  });
});
