import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CatalogItem, SellerOrder, SellerSummary } from "@nakul/api-client";
import { Orders } from "./pages/Orders.js";
import { Products } from "./pages/Products.js";
import { ProductForm } from "./pages/ProductForm.js";
import { Import } from "./pages/Import.js";
import { JvcImport } from "./pages/JvcImport.js";
import { Stock } from "./pages/Stock.js";
import { Finance, Transactions } from "./pages/Finance.js";
import { Profile } from "./pages/Profile.js";
import { Dashboard } from "./pages/Dashboard.js";
import { Claims } from "./pages/Claims.js";
import { BarChart } from "./components/charts.js";
import { fakeServer, renderApp } from "./testutil.js";

const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });
const forbidden = err(403, "STORE_NOT_APPROVED", "Boutique en attente de validation");
const earn = { basis: "ESTIMATE", commissionMinor: 5000, netMinor: 45000, commissionBps: 1000 } as const;
const order = (state: string, actions: SellerOrder["actions"] = []): SellerOrder => ({
  id: `so_${state}`, orderId: "ord_1", state: state as never, lines: [{ productId: "p", title: "Table", quantity: 1, unitMinor: 50000 }], subtotalMinor: 50000, deliveryMinor: 2000, createdAt: 0, paymentStatus: "SUCCEEDED",
  history: [], earnings: earn, actions, ship: { fullName: "Awa", phone: "77", city: "Dakar", line: "Rue 1" },
});
const prod = (o: Partial<CatalogItem> = {}): CatalogItem => ({
  id: "p1", slug: "lit", storeId: "s", title: "Lit double", description: "x".repeat(30), category: "Chambre", priceMinor: 195000, currency: "XOF", updatedAt: 1, published: true, moderation: "APPROVED", moderationNote: null,
  categoryId: "chambre", categoryPath: [], brand: "", attributes: {}, missingAttributes: [], dimensionsMm: null, onHand: 4, available: 4, sku: "LIT-1", lowStockAt: 3, visibility: { live: true, reasons: [] }, sold: 2, images: [], ...o,
});
const page = (items: CatalogItem[]) => ({ total: items.length, items, counts: { all: items.length, published: items.length, draft: 0, pending: 0, rejected: 0, out: 0, low: 0 } });
const metrics = { orders: 0, retainedOrders: 0, grossMinor: 0, avgBasketMinor: null, settledNetMinor: 0, acceptanceRate: null, refusalRate: null, cancelledOrders: 0, returnRate: null, medianDecisionMs: null };
const summary = (o: Partial<SellerSummary> = {}): SellerSummary => ({
  currency: "XOF", period: { from: 0, to: 1, timezone: "Africa/Dakar" }, current: metrics, previous: metrics, series: [], statusBreakdown: {}, topProducts: [],
  catalog: { active: 0, total: 0, pendingModeration: 0, rejected: 0, drafts: 0, outOfStock: 0, lowStock: 0 }, todo: [], ...o,
});
const store = { id: "s", slug: "m", ownerId: "u", name: "Maison", city: "Dakar", status: "APPROVED", phone: "", description: "", address: "", pickupNote: "" } as const;
const profile = { store, onboarding: { done: 1, total: 6, steps: [{ id: "contact", label: "Téléphone de contact", done: false, hint: "h" }] } };

describe("états communs", () => {
  it("boutique non validée : message explicite et lien vers le profil, pas d'erreur brute", async () => {
    const s = fakeServer({ "GET /api/v1/seller/catalog": () => forbidden, "GET /api/v1/seller/summary": () => forbidden, "GET /api/v1/seller/me": () => ({ body: { ...profile, store: { ...store, status: "PENDING" } } }) });
    renderApp(<Products />, s.fetchFn);
    expect(await screen.findByText(/après validation de votre boutique/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /compléter mon profil/i })).toHaveAttribute("href", "/profil");
  });
  it("session expirée : message dédié avec reconnexion", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => err(401, "UNAUTHENTICATED", "Connexion requise") });
    renderApp(<Orders />, s.fetchFn);
    expect(await screen.findByText(/votre session a expiré/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /se reconnecter/i })).toHaveAttribute("href", "/connexion");
  });
  it("erreur serveur : message et relance", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => err(500, "INTERNAL", "Erreur interne") });
    renderApp(<Orders />, s.fetchFn);
    expect(await screen.findByRole("alert")).toHaveTextContent("Erreur interne");
    expect(screen.getByRole("button", { name: /réessayer/i })).toBeInTheDocument();
  });
  it("erreur réseau : message compréhensible", async () => {
    const fetchFn = (async () => { throw new TypeError("fail"); }) as typeof fetch;
    renderApp(<Orders />, fetchFn);
    expect(await screen.findByText(/impossible de joindre le serveur/i)).toBeInTheDocument();
  });
});

describe("commandes", () => {
  it("n'offre que les actions que le serveur déclare autorisées", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => ({ body: [order("PAID", ["accept", "reject"]), order("ACCEPTED", ["prepare"]), order("PREPARING", ["ready"]), order("DELIVERED", [])] }) });
    renderApp(<Orders />, s.fetchFn);
    expect(await screen.findByRole("button", { name: "Accepter" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refuser" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /commencer la préparation/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /marquer prête/i })).toBeInTheDocument();
    expect(screen.getAllByRole("button").filter((b) => /accepter|refuser|préparation|prête/i.test(b.textContent ?? ""))).toHaveLength(4);
  });
  it("un refus exige un motif, demande confirmation et envoie le motif", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => ({ body: [order("PAID", ["accept", "reject"])] }), "POST /api/v1/seller/orders/so_PAID/reject": () => ({ body: order("REFUND_PENDING") }) });
    renderApp(<Orders />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Refuser" }));
    const confirm = screen.getByRole("button", { name: /confirmer le refus/i });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/motif du refus/i), "Rupture");
    await userEvent.click(confirm);
    await waitFor(() => expect(s.calls.some((c) => c.key === "POST /api/v1/seller/orders/so_PAID/reject")).toBe(true));
    expect(JSON.parse(String(s.calls.find((c) => c.key.endsWith("/reject"))!.init!.body))).toEqual({ reason: "Rupture" });
  });
  it("conflit d'état : message explicite, rien n'est présenté comme réussi", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => ({ body: [order("PAID", ["accept"])] }), "POST /api/v1/seller/orders/so_PAID/accept": () => err(409, "INVALID_STATE", "Transition interdite") });
    renderApp(<Orders />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Accepter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/déjà changé d'état.*Transition interdite/);
  });
  it("une commande clôturée masque les coordonnées du client", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => ({ body: [{ ...order("REJECTED"), ship: null }] }) });
    renderApp(<Orders />, s.fetchFn);
    expect(await screen.findByText(/coordonnées du client masquées/i)).toBeInTheDocument();
    expect(screen.queryByText(/Awa/)).toBeNull();
  });
  it("gains : estimation signalée comme provisoire", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => ({ body: [order("ACCEPTED", ["prepare"])] }) });
    renderApp(<Orders />, s.fetchFn);
    expect(await screen.findByText(/estimation provisoire, commission 10 %/i)).toBeInTheDocument();
  });
  it("états vides : aucune commande, puis aucun résultat pour un filtre", async () => {
    const s = fakeServer({ "GET /api/v1/seller/orders": () => ({ body: [] }) });
    renderApp(<Orders />, s.fetchFn);
    expect(await screen.findByText(/aucune commande payée/i)).toBeInTheDocument();
    renderApp(<Orders />, s.fetchFn, "/?etat=PAID");
    expect(await screen.findByText(/aucune commande pour ces critères/i)).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.includes("state=PAID"))).toBe(true);
  });
});

describe("tableau de bord", () => {
  it("liste « À traiter » issue du serveur, taux absents affichés « — », aucune évolution inventée", async () => {
    const s = fakeServer({
      "GET /api/v1/seller/me": () => ({ body: profile }),
      "GET /api/v1/seller/summary": () => ({ body: summary({ todo: [{ id: "new-orders", priority: 1, count: 3, title: "Commandes à accepter ou refuser", detail: "d", href: "/commandes?etat=PAID" }], current: { ...metrics, orders: 2, retainedOrders: 2, grossMinor: 100000, avgBasketMinor: 50000 } }) }),
    });
    renderApp(<Dashboard />, s.fetchFn);
    const link = await screen.findByRole("link", { name: /commandes à accepter ou refuser/i });
    expect(link).toHaveAttribute("href", "/commandes?etat=PAID");
    expect(within(link).getByText("Urgent")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3); // taux nuls
    expect(screen.getAllByText(/pas de période comparable/).length).toBeGreaterThan(0);
    expect(screen.getByText(/profil boutique : 1 étape sur 6/i)).toBeInTheDocument();
  });
  it("changer de période relance la requête avec une plage différente", async () => {
    const s = fakeServer({ "GET /api/v1/seller/me": () => ({ body: profile }), "GET /api/v1/seller/summary": () => ({ body: summary() }) });
    renderApp(<Dashboard />, s.fetchFn);
    await screen.findByText(/rien à traiter/i);
    await userEvent.click(screen.getByRole("button", { name: "7 jours" }));
    await waitFor(() => expect(s.calls.filter((c) => c.key === "GET /api/v1/seller/summary").length).toBe(2));
    const span = (u: string) => { const p = new URL(u, "http://x").searchParams; return Number(p.get("to")) - Number(p.get("from")); };
    const urls = s.calls.filter((c) => c.key === "GET /api/v1/seller/summary").map((c) => c.url);
    expect(span(urls[0]!)).toBe(30 * 86_400_000);
    expect(span(urls[1]!)).toBe(7 * 86_400_000);
  });
  it("boutique non validée : message de validation", async () => {
    const s = fakeServer({ "GET /api/v1/seller/me": () => ({ body: { ...profile, store: { ...store, status: "PENDING" } } }), "GET /api/v1/seller/summary": () => forbidden });
    renderApp(<Dashboard />, s.fetchFn);
    expect(await screen.findByText(/après validation de votre boutique/i)).toBeInTheDocument();
  });
});

describe("graphiques accessibles", () => {
  it("résumé textuel, tableau de repli et état vide", () => {
    const { container } = renderApp(<BarChart title="Ventes" points={[{ label: "01 oct.", value: 0 }, { label: "02 oct.", value: 50000 }]} money />, (async () => new Response("{}")) as typeof fetch);
    expect(screen.getByRole("img")).toHaveAttribute("aria-label", expect.stringMatching(/Ventes : total 50 000 FCFA, maximum 50 000 FCFA le 02 oct\./));
    expect(container.querySelector("table")).not.toBeNull();
    renderApp(<BarChart title="Vide" points={[{ label: "a", value: 0 }]} />, (async () => new Response("{}")) as typeof fetch);
    expect(screen.getByText(/aucune donnée sur cette période/i)).toBeInTheDocument();
  });
});

describe("produits", () => {
  it("liste : statut, raison de non-visibilité et filtres envoyés au serveur", async () => {
    const rejected = prod({ id: "p2", title: "Bureau", moderation: "REJECTED", visibility: { live: false, reasons: ["Rejeté par la modération : photo manquante."] } });
    const s = fakeServer({ "GET /api/v1/seller/catalog": () => ({ body: page([prod(), rejected]) }) });
    renderApp(<Products />, s.fetchFn, "/?statut=rejected&tri=price_asc");
    expect(await screen.findByText("Visible en boutique")).toBeInTheDocument();
    expect(screen.getByText("Rejeté")).toBeInTheDocument();
    expect(screen.getByText(/photo manquante/)).toBeInTheDocument();
    const u = new URL(s.calls[0]!.url, "http://x").searchParams;
    expect(u.get("status")).toBe("rejected"); expect(u.get("sort")).toBe("price_asc"); expect(u.get("limit")).toBe("25");
  });
  it("actions groupées : confirmation avant d'envoyer, puis résultat confirmé par le serveur", async () => {
    const s = fakeServer({ "GET /api/v1/seller/catalog": () => ({ body: page([prod()]) }), "POST /api/v1/seller/products/bulk": () => ({ body: { changed: 1, unchanged: 0, notFound: 0 } }) });
    renderApp(<Products />, s.fetchFn);
    await userEvent.click(await screen.findByRole("checkbox", { name: /sélectionner lit double/i }));
    await userEvent.click(screen.getByRole("button", { name: "Mettre en brouillon" }));
    expect(s.calls.some((c) => c.key === "POST /api/v1/seller/products/bulk")).toBe(false); // rien avant confirmation
    const dlg = await screen.findByRole("dialog", { hidden: true });
    await userEvent.click(within(dlg).getByRole("button", { name: "Mettre en brouillon", hidden: true }));
    expect(await screen.findByText(/1 produit dépublié/)).toBeInTheDocument();
    expect(JSON.parse(String(s.calls.find((c) => c.key.endsWith("/bulk"))!.init!.body))).toEqual({ ids: ["p1"], action: "unpublish" });
  });
  it("catalogue vide : invite à créer ou importer", async () => {
    const s = fakeServer({ "GET /api/v1/seller/catalog": () => ({ body: page([]) }) });
    renderApp(<Products />, s.fetchFn);
    expect(await screen.findByText("Aucun produit")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /importer/i }).length).toBeGreaterThan(0);
  });
  const taxonomy = [
    { id: "salon", name: "Salon", parentId: "maison-ameublement", path: ["Maison et ameublement", "Salon"], capabilities: ["spatial_placement"], attributes: [{ key: "material", label: "Matière", type: "text" }] },
    { id: "smartphones", name: "Smartphones", parentId: "telephones-electronique", path: ["Téléphones et électronique", "Smartphones"], capabilities: [], attributes: [{ key: "storage", label: "Stockage", type: "enum", options: ["64 Go", "128 Go"], recommended: true }] },
  ];
  it("formulaire : validations par champ, aucun appel serveur tant que invalide", async () => {
    const s = fakeServer({ "POST /api/v1/seller/products": () => ({ status: 201, body: prod() }), "GET /api/v1/taxonomy": () => ({ body: taxonomy }) });
    renderApp(<ProductForm />, s.fetchFn);
    await userEvent.type(screen.getByLabelText("Titre"), "Table");
    await userEvent.selectOptions(await screen.findByLabelText("Catégorie"), "salon");
    await userEvent.type(screen.getByLabelText("Prix (FCFA)"), "0");
    await userEvent.type(screen.getByLabelText("Longueur"), "100");
    await userEvent.click(screen.getByRole("button", { name: "Créer le produit" }));
    expect(await screen.findByText("Le prix doit être supérieur à 0")).toBeInTheDocument();
    expect(screen.getByText("Renseignez les trois dimensions ou aucune")).toBeInTheDocument();
    expect(s.calls.filter((c) => c.key.startsWith("POST"))).toHaveLength(0);
  });
  it("formulaire : les champs dépendent de la catégorie choisie (dimensions seulement si elle s'y prête, caractéristiques facultatives)", async () => {
    const s = fakeServer({ "GET /api/v1/taxonomy": () => ({ body: taxonomy }) });
    renderApp(<ProductForm />, s.fetchFn);
    const cat = await screen.findByLabelText("Catégorie");
    await screen.findByRole("option", { name: /Smartphones/ });
    expect(screen.queryByLabelText("Longueur")).not.toBeInTheDocument();
    await userEvent.selectOptions(cat, "smartphones");
    expect(await screen.findByLabelText(/Stockage/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Longueur")).not.toBeInTheDocument(); // un téléphone n'a pas de dimensions de placement
    await userEvent.selectOptions(cat, "salon");
    expect(await screen.findByLabelText("Longueur")).toBeInTheDocument();
    expect(screen.getByLabelText(/Matière/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Stockage/)).not.toBeInTheDocument();
  });
  it("formulaire : création envoie un corps complet ; l'aperçu reflète la saisie", async () => {
    const s = fakeServer({ "POST /api/v1/seller/products": () => ({ status: 201, body: prod() }), "GET /api/v1/seller/product": () => ({ body: prod() }), "GET /api/v1/taxonomy": () => ({ body: taxonomy }) });
    renderApp(<ProductForm />, s.fetchFn);
    await userEvent.type(screen.getByLabelText("Titre"), "Table");
    await userEvent.selectOptions(await screen.findByLabelText("Catégorie"), "smartphones");
    await userEvent.selectOptions(await screen.findByLabelText(/Stockage/), "128 Go");
    await userEvent.type(screen.getByLabelText("Prix (FCFA)"), "65000");
    expect(screen.getByText("65 000 FCFA", { selector: "p.text-lg" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Créer le produit" }));
    await waitFor(() => expect(s.calls.some((c) => c.key === "POST /api/v1/seller/products")).toBe(true));
    const post = s.calls.find((c) => c.key === "POST /api/v1/seller/products")!;
    expect(JSON.parse(String(post.init!.body))).toMatchObject({ title: "Table", category: "smartphones", attributes: { storage: "128 Go" }, priceMinor: 65000, stock: 1, lowStockAt: 3, published: true, dimensionsMm: null });
  });
});

describe("import CSV", () => {
  const csv = "titre;categorie;prix_fcfa;stock\nFauteuil;Salon;45 000;3\n;Salon;100;1\n";
  const upload = async (s: ReturnType<typeof fakeServer>, content = csv, name = "p.csv") => {
    renderApp(<Import />, s.fetchFn);
    await userEvent.upload(screen.getByLabelText("Fichier CSV"), new File([content], name, { type: "text/csv" }));
  };
  it("associe automatiquement les colonnes, vérifie à blanc, puis importe seulement les lignes valides et signale l'import partiel", async () => {
    const results = [{ line: 1, ok: true }, { line: 2, ok: false, error: "Titre obligatoire (120 caractères max)" }];
    const s = fakeServer({ "POST /api/v1/seller/products/import": (init) => { const b = JSON.parse(String(init!.body)); return { body: { dryRun: b.dryRun, total: 2, valid: 1, invalid: 1, created: b.dryRun ? 0 : 1, results } }; } });
    await upload(s);
    expect(await screen.findByText(/2 lignes de produits détectées/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /vérifier le fichier/i }));
    expect(await screen.findByText(/1 ligne valide, 1 à corriger/)).toBeInTheDocument();
    const body = JSON.parse(String(s.calls[0]!.init!.body));
    expect(body.dryRun).toBe(true);
    expect(body.rows[0]).toMatchObject({ title: "Fauteuil", priceMinor: 45000, stock: 3 });
    expect(screen.getByText("Titre obligatoire (120 caractères max)")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /importer les 1 ligne valide/i }));
    expect(await screen.findByText(/import partiel/i)).toBeInTheDocument();
    expect(JSON.parse(String(s.calls[1]!.init!.body)).dryRun).toBe(false);
  });
  it("refuse un format non CSV et un fichier sans données", async () => {
    const s = fakeServer({});
    await upload(s, "x", "p.xlsx");
    expect(await screen.findByText(/enregistrez votre tableur au format CSV/i)).toBeInTheDocument();
    await upload(s, "titre;categorie\n", "p.csv");
    expect(await screen.findByText(/ligne d'en-tête et au moins une ligne/i)).toBeInTheDocument();
    expect(s.calls).toHaveLength(0);
  });
  it("bloque la vérification si une colonne obligatoire n'est pas associée", async () => {
    const s = fakeServer({});
    await upload(s, "titre;categorie;prix_fcfa\nA;B;100\n");
    expect(await screen.findByText(/colonnes obligatoires non associées : Stock/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /vérifier le fichier/i })).toBeDisabled();
  });
});

describe("assistant Jumia", () => {
  const taxo = [
    { id: "informatique", name: "Informatique et accessoires", parentId: null, path: ["Informatique et accessoires"], capabilities: [], attributes: [
      { key: "storage", label: "Stockage", type: "enum", options: ["256 Go", "512 Go"] },
      { key: "condition", label: "État", type: "enum", options: ["Neuf", "Reconditionné"] },
    ] },
    { id: "smartphones", name: "Smartphones", parentId: "telephones-electronique", path: ["Téléphones et électronique", "Smartphones"], capabilities: [], attributes: [] },
  ];
  const jvcCsv = [
    "Name_FR;SellerSKU;Brand;PrimaryCategory;storage_capacity;variation",
    "HP Pavilion 14;HP-14;1054091 - Hp;1003803 - 2 in 1 Laptops;256GB;Reconditionné",
    "Dell XPS 13;DELL-13;Dell;1003803 - 2 in 1 Laptops;256GB;Neuf",
  ].join("\n");
  const importRoute = (init: RequestInit | undefined) => {
    const b = JSON.parse(String(init!.body));
    return { body: { dryRun: b.dryRun, total: b.rows.length, valid: b.rows.length, invalid: 0, created: b.dryRun ? 0 : b.rows.length, results: b.rows.map((_: unknown, i: number) => ({ line: i, ok: true })) } };
  };
  const open = (s: ReturnType<typeof fakeServer>) => renderApp(<JvcImport />, s.fetchFn);
  const upload = (content: string | Uint8Array, name: string, type: string) =>
    userEvent.upload(screen.getByLabelText(/Fichier Jumia/i), new File([content as BlobPart], name, { type }));
  const zip = (entries: Array<[string, string]>): Uint8Array => {
    const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
    const local: number[] = [], central: number[] = [];
    let offset = 0;
    const u16 = (a: number[], n: number) => { a.push(n & 0xff, (n >>> 8) & 0xff); };
    const u32 = (a: number[], n: number) => { a.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff); };
    for (const [name, body] of entries) {
      const nb = enc(name), db = enc(body);
      u32(local, 0x04034b50); u16(local, 20); u16(local, 0); u16(local, 0); u16(local, 0); u16(local, 0); u32(local, 0);
      u32(local, db.length); u32(local, db.length); u16(local, nb.length); u16(local, 0);
      local.push(...nb, ...db);
      u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0); u32(central, 0);
      u32(central, db.length); u32(central, db.length); u16(central, nb.length); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0); u32(central, 0); u32(central, offset);
      central.push(...nb);
      offset += 30 + nb.length + db.length;
    }
    const eocd: number[] = [];
    u32(eocd, 0x06054b50); u16(eocd, 0); u16(eocd, 0); u16(eocd, entries.length); u16(eocd, entries.length);
    u32(eocd, central.length); u32(eocd, offset); u16(eocd, 0);
    return new Uint8Array([...local, ...central, ...eocd]);
  };
  const xlsx = zip([
    ["xl/workbook.xml", '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Upload Template" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ["xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ["xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name_FR</t></is></c><c r="B1" t="inlineStr"><is><t>SellerSKU</t></is></c><c r="C1" t="inlineStr"><is><t>PrimaryCategory</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>HP Pavilion 14</t></is></c><c r="B2" t="inlineStr"><is><t>HP-14</t></is></c><c r="C2" t="inlineStr"><is><t>1003803 - 2 in 1 Laptops</t></is></c></row></sheetData></worksheet>'],
  ]);

  it("détecte un export Jumia, associe les catégories, exige puis applique prix/stock et importe", async () => {
    const s = fakeServer({ "GET /api/v1/taxonomy": () => ({ body: taxo }), "POST /api/v1/seller/products/import": importRoute });
    open(s);
    await upload(jvcCsv, "catalog.csv", "text/csv");
    expect(await screen.findByText(/2 produits détectés/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/Catégorie ÑAKUL DARA pour « 1003803 - 2 in 1 Laptops »/)).toHaveValue("informatique");
    expect(await screen.findByText(/storage : 256 Go · condition : Reconditionné/)).toBeInTheDocument();
    const verify = screen.getByRole("button", { name: /vérifier le fichier/i });
    expect(verify).toBeDisabled();
    expect(screen.getByText(/2 produits sans prix, stock ou catégorie/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Prix par défaut (FCFA)"), "150000");
    await userEvent.type(screen.getByLabelText("Stock par défaut"), "4");
    await userEvent.clear(screen.getByLabelText("Prix (FCFA) — ligne 3"));
    await userEvent.type(screen.getByLabelText("Prix (FCFA) — ligne 3"), "99000");
    expect(verify).toBeEnabled();
    await userEvent.click(verify);
    const post = () => s.calls.filter((c) => c.key === "POST /api/v1/seller/products/import");
    const body = JSON.parse(String(post()[0]!.init!.body));
    expect(body.dryRun).toBe(true);
    expect(body.rows[0]).toMatchObject({ title: "HP Pavilion 14", category: "informatique", brand: "Hp", sku: "HP-14", priceMinor: 150000, stock: 4, attributes: { storage: "256 Go", condition: "Reconditionné" } });
    expect(body.rows[1]).toMatchObject({ title: "Dell XPS 13", priceMinor: 99000, stock: 4 });
    expect(await screen.findByText(/les 2 lignes sont valides/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /importer les 2 lignes valides/i }));
    expect(await screen.findByText(/2 produits créés/i)).toBeInTheDocument();
    expect(JSON.parse(String(post()[1]!.init!.body)).dryRun).toBe(false);
  });

  it("lit un prix et une quantité déjà présents dans l'export personnalisé", async () => {
    const s = fakeServer({ "GET /api/v1/taxonomy": () => ({ body: taxo }), "POST /api/v1/seller/products/import": importRoute });
    open(s);
    await upload("Name_FR;SellerSKU;PrimaryCategory;price;quantity\nTéléphone X;TEL-1;Smartphones;120000;7\n", "export.csv", "text/csv");
    expect(await screen.findByText(/1 produit détecté/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/Catégorie ÑAKUL DARA pour « Smartphones »/)).toHaveValue("smartphones");
    await userEvent.click(screen.getByRole("button", { name: /vérifier le fichier/i }));
    const body = JSON.parse(String(s.calls.find((c) => c.key === "POST /api/v1/seller/products/import")!.init!.body));
    expect(body.rows[0]).toMatchObject({ title: "Téléphone X", category: "smartphones", priceMinor: 120000, stock: 7 });
  });

  it("accepte le modèle Excel .xlsx du Vendor Center", async () => {
    const s = fakeServer({ "GET /api/v1/taxonomy": () => ({ body: taxo }) });
    open(s);
    await upload(xlsx, "catalog.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(await screen.findByText(/1 produit détecté/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/Catégorie ÑAKUL DARA pour « 1003803 - 2 in 1 Laptops »/)).toHaveValue("informatique");
  });

  it("refuse un fichier qui n'est pas un export Jumia", async () => {
    const s = fakeServer({ "GET /api/v1/taxonomy": () => ({ body: taxo }) });
    open(s);
    await upload("produit;desc\nChaise;belle chaise\n", "liste.csv", "text/csv");
    expect(await screen.findByText(/ne ressemble pas à un export Jumia/i)).toBeInTheDocument();
  });
});

describe("stock", () => {
  const row = { id: "p1", title: "Lit double", sku: "LIT-1", onHand: 5, reserved: 1, available: 4, lowStockAt: 3, level: "ok", published: true, moderation: "APPROVED" };
  const base = { "GET /api/v1/seller/stock": () => ({ body: { counts: { all: 1, out: 0, low: 0 }, items: [row] } }), "GET /api/v1/seller/stock/moves": () => ({ body: { total: 1, items: [{ id: "m", productId: "p1", title: "Lit double", at: 0, kind: "INITIAL", delta: 5, onHandAfter: 5, reason: "Stock initial à la création" }] } }) };
  it("distingue physique, réservé et disponible ; affiche l'historique", async () => {
    const s = fakeServer(base);
    renderApp(<Stock />, s.fetchFn);
    expect(await screen.findByText("Lit double", { selector: "a" })).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === "P" && /Disponible = physique − réservé/.test(el.textContent ?? ""))).toBeInTheDocument();
    expect(await screen.findByText("Stock initial à la création")).toBeInTheDocument();
  });
  it("un ajustement exige une quantité différente et un motif, puis le serveur confirme", async () => {
    const s = fakeServer({ ...base, "POST /api/v1/seller/products/p1/stock": () => ({ body: { ...row, onHand: 9 } }) });
    renderApp(<Stock />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Ajuster" }));
    const save = screen.getByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nouveau stock physique"), { target: { value: "9" } });
    expect(save).toBeDisabled(); // pas de motif
    await userEvent.type(screen.getByLabelText(/motif/i), "Réception");
    await userEvent.click(save);
    expect(await screen.findByText(/stock physique 5 → 9/)).toBeInTheDocument();
    expect(JSON.parse(String(s.calls.find((c) => c.key.endsWith("/stock") && c.key.startsWith("POST"))!.init!.body))).toEqual({ onHand: 9, reason: "Réception" });
  });
  it("conflit avec le stock réservé : erreur explicite", async () => {
    const s = fakeServer({ ...base, "POST /api/v1/seller/products/p1/stock": () => err(409, "CONFLICT", "Impossible de descendre sous la quantité déjà réservée") });
    renderApp(<Stock />, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Ajuster" }));
    fireEvent.change(screen.getByLabelText("Nouveau stock physique"), { target: { value: "0" } });
    await userEvent.type(screen.getByLabelText(/motif/i), "Inventaire");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/sous la quantité déjà réservée/);
  });
});

describe("finances", () => {
  const fin = { currency: "XOF", pendingMinor: 90000, availableMinor: 0, settledOrders: 1, grossSettledMinor: 100000, commissionSettledMinor: 10000, inProgressEstimateMinor: 45000, commissionBps: 1000, payoutsSupported: true, pendingHoldReasons: [], minPayoutMinor: 0, returnWindowDays: 7 };
  const eligible = { sellerOrderId: "so_elig", orderId: "ord_1", deliveredAt: 1000, currency: "XOF", netMinor: 90000, eligible: true, reasons: [], holds: [] };
  it("sépare en attente / disponible / provisoire, cite le registre et permet de demander un reversement des colis éligibles", async () => {
    const s = fakeServer({
      "GET /api/v1/seller/finance": () => ({ body: fin }),
      "GET /api/v1/seller/payouts": () => ({ body: { currency: "XOF", minPayoutMinor: 0, returnWindowDays: 7, eligible: [eligible], blocked: [], batches: [] } }),
      "POST /api/v1/seller/payouts": () => ({ status: 201, body: { id: "sbt_1", status: "PENDING_APPROVAL", createdAt: 1, itemIds: ["so_elig"], itemCount: 1, netMinor: 90000, currency: "XOF", requiresApproval: false, failures: [] } }),
    });
    renderApp(<Finance />, s.fetchFn);
    expect((await screen.findAllByText("90 000 FCFA")).length).toBeGreaterThan(0);
    expect(screen.getByText("Provisoire")).toBeInTheDocument();
    expect(screen.getByText(/registre comptable/i)).toBeInTheDocument();
    expect(screen.getByText(/10 %/)).toBeInTheDocument();
    // Versements : tant qu'aucun colis n'est sélectionné, la demande est impossible.
    const ask = await screen.findByRole("button", { name: /demander un versement/i });
    expect(ask).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: /inclure le colis so_elig/i }));
    expect(ask).toBeEnabled();
    await userEvent.click(ask);
    const call = await waitFor(() => { const c = s.calls.find((x) => x.key === "POST /api/v1/seller/payouts"); if (!c) throw new Error("demande non envoyée"); return c; });
    expect(JSON.parse(String(call.init!.body))).toEqual({ itemIds: ["so_elig"] });
  });
  it("transactions : lignes du registre, dates absentes signalées par « — »", async () => {
    const tx = { id: "t1", at: null, kind: "RELEASE", orderId: "ord_1", parcelId: null, description: "d", grossMinor: null, commissionMinor: null, amountMinor: 5000, currency: "XOF", status: "AVAILABLE", ledgerTransactionId: "tx_9" };
    const s = fakeServer({ "GET /api/v1/seller/finance/transactions": () => ({ body: { total: 1, currency: "XOF", items: [tx] } }) });
    renderApp(<Transactions />, s.fetchFn);
    expect(await screen.findByText("tx_9")).toBeInTheDocument();
    const row = screen.getByText("tx_9").closest("tr")!;
    expect(within(row).getByText("Libération de fonds")).toBeInTheDocument();
    expect(within(row).getByText("Disponible")).toBeInTheDocument();
    expect(within(row).getAllByText("—").length).toBeGreaterThanOrEqual(3); // date, brut, commission absents du registre
  });
  it("transactions vides : état vide explicite", async () => {
    const s = fakeServer({ "GET /api/v1/seller/finance/transactions": () => ({ body: { total: 0, currency: "XOF", items: [] } }) });
    renderApp(<Transactions />, s.fetchFn);
    expect(await screen.findByText("Aucune transaction")).toBeInTheDocument();
  });
});

describe("profil et réclamations", () => {
  it("profil : validation du téléphone, enregistrement confirmé par le serveur", async () => {
    const s = fakeServer({ "GET /api/v1/seller/me": () => ({ body: profile }), "PATCH /api/v1/seller/store": () => ({ body: { store: { ...store, phone: "77 123 45 67" } } }) });
    renderApp(<Profile />, s.fetchFn);
    const phone = await screen.findByLabelText(/téléphone de contact/i);
    await userEvent.type(phone, "abc");
    await userEvent.click(screen.getByRole("button", { name: /enregistrer le profil/i }));
    expect(await screen.findByText(/numéro invalide/i)).toBeInTheDocument();
    expect(s.calls.filter((c) => c.key.startsWith("PATCH"))).toHaveLength(0);
    await userEvent.clear(phone); await userEvent.type(phone, "77 123 45 67");
    await userEvent.click(screen.getByRole("button", { name: /enregistrer le profil/i }));
    expect(await screen.findByText(/profil enregistré par le serveur/i)).toBeInTheDocument();
  });
  it("profil : la checklist ne prétend jamais que la boutique est validée", async () => {
    const s = fakeServer({ "GET /api/v1/seller/me": () => ({ body: { ...profile, store: { ...store, status: "PENDING" } } }) });
    renderApp(<Profile />, s.fetchFn);
    expect(await screen.findByText(/cocher des étapes ne l'accélère pas/i)).toBeInTheDocument();
  });
  it("réclamations : lecture seule, décision attribuée à la plateforme ; état vide", async () => {
    const claim = { id: "c1", sellerOrderId: "so_1", orderId: "ord_1", reason: "Article abîmé", createdAt: 0, state: "DELIVERED", lines: [{ productId: "p", title: "Table", quantity: 1, unitMinor: 1 }], amountMinor: 50000 };
    const s = fakeServer({ "GET /api/v1/seller/claims": () => ({ body: [claim] }), "GET /api/v1/seller/support": () => ({ body: [] }) });
    renderApp(<Claims />, s.fetchFn);
    expect(await screen.findByText(/« Article abîmé »/)).toBeInTheDocument();
    expect(screen.getByText(/ÑAKUL DARA instruit et tranche/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /rembourser|accepter|clore/i })).not.toBeInTheDocument();
    const s2 = fakeServer({ "GET /api/v1/seller/claims": () => ({ body: [] }), "GET /api/v1/seller/support": () => ({ body: [] }) });
    renderApp(<Claims />, s2.fetchFn);
    expect(await screen.findByText("Aucune réclamation")).toBeInTheDocument();
  });
});
