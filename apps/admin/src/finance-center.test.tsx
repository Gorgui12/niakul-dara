import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { Settlements } from "./pages/Settlements.js";
import { Reconciliation } from "./pages/Reconciliation.js";
import { fakeServer, renderApp } from "./testutil.js";

const staff = (staffRole: string, permissions: string[]) => ({ "GET /api/v1/auth/me": () => ({ body: { user: { id: "u1", email: "a@b.c", name: "Awa", role: "ADMIN", staffRole, permissions } } }) });
const counts = { DRAFT: 0, PENDING_APPROVAL: 1, APPROVED: 0, TRANSMITTED: 0, PAID: 0, FAILED: 0, CANCELLED: 0 };
const batch = (over: Record<string, unknown> = {}) => ({
  id: "sbt_1", sellerId: "sto_1", sellerName: "Atelier Teranga", currency: "XOF", status: "PENDING_APPROVAL", itemIds: ["so_1"], itemCount: 1,
  settlementTotalMinor: 90000, deductionsMinor: 0, netMinor: 90000, createdAt: 1_000, createdBy: "autre", createdByName: "Autre Agent",
  attempts: 0, failures: [], requiresApproval: true, allowedActions: ["approve", "cancel"], ...over,
});

describe("versements vendeurs (console)", () => {
  it("valide un lot après confirmation et envoie l'action attendue", async () => {
    const s = fakeServer({
      ...staff("FINANCE", ["finance.view", "finance.manage"]),
      "GET /api/v1/admin/settlements": () => ({ body: { currency: "XOF", approvalThresholdMinor: 50000, counts, totalPendingMinor: 90000, batches: [batch()], generatedAt: 1 } }),
      "POST /api/v1/admin/settlements/sbt_1/approve": () => ({ body: batch({ status: "APPROVED", approvedBy: "u1", allowedActions: ["transmit", "cancel"] }) }),
    });
    renderApp(<Routes><Route path="/" element={<Settlements />} /></Routes>, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Valider" }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(s.calls.some((c) => c.key === "POST /api/v1/admin/settlements/sbt_1/approve")).toBe(true));
  });

  it("n'offre jamais l'approbation à l'auteur du lot (le serveur décide)", async () => {
    const s = fakeServer({
      ...staff("FINANCE", ["finance.view", "finance.manage"]),
      "GET /api/v1/admin/settlements": () => ({ body: { currency: "XOF", approvalThresholdMinor: null, counts, totalPendingMinor: 90000, batches: [batch({ allowedActions: ["cancel"] })], generatedAt: 1 } }),
    });
    renderApp(<Routes><Route path="/" element={<Settlements />} /></Routes>, s.fetchFn);
    await screen.findByText("Atelier Teranga");
    expect(screen.queryByRole("button", { name: "Valider" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Annuler" })).toBeInTheDocument();
  });

  it("« Marquer versé » exige une référence de prestataire", async () => {
    const s = fakeServer({
      ...staff("FINANCE", ["finance.view", "finance.manage"]),
      "GET /api/v1/admin/settlements": () => ({ body: { currency: "XOF", approvalThresholdMinor: null, counts, totalPendingMinor: 90000, batches: [batch({ status: "TRANSMITTED", allowedActions: ["markPaid", "markFailed"] })], generatedAt: 1 } }),
      "POST /api/v1/admin/settlements/sbt_1/markPaid": () => ({ body: batch({ status: "PAID" }) }),
    });
    renderApp(<Routes><Route path="/" element={<Settlements />} /></Routes>, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: "Marquer versé" }));
    const confirm = screen.getByRole("button", { name: /confirmer le versement/i });
    await userEvent.type(screen.getByLabelText(/référence du prestataire/i), "PD-2026-77");
    await userEvent.click(confirm);
    const call = await waitFor(() => { const c = s.calls.find((x) => x.key === "POST /api/v1/admin/settlements/sbt_1/markPaid"); if (!c) throw new Error("non envoyé"); return c; });
    expect(JSON.parse(String(call.init!.body))).toEqual({ providerReference: "PD-2026-77" });
  });
});

describe("rapprochement prestataire (console)", () => {
  it("importe un relevé en convertissant les dates, puis affiche les écarts", async () => {
    const s = fakeServer({
      ...staff("FINANCE", ["finance.view", "finance.manage"]),
      "GET /api/v1/admin/reconciliation": () => ({ body: { items: [], total: 0, limit: 10, offset: 0, generatedAt: 1 } }),
      "POST /api/v1/admin/reconciliation": () => ({ status: 201, body: { id: "rec_1", provider: "fake", periodStart: 0, periodEnd: 86_400_000, createdAt: 1, items: [], summary: { total: 0, matched: 0, discrepancies: 0, byStatus: {}, internalTotalMinor: 0, providerTotalMinor: 0, differenceMinor: 0, intact: true }, canResolve: true } }),
    });
    renderApp(<Routes><Route path="/" element={<Reconciliation />} /></Routes>, s.fetchFn);
    fireEvent.change(await screen.findByLabelText(/début/i), { target: { value: "2026-10-01T00:00" } });
    fireEvent.change(screen.getByLabelText(/^fin$/i), { target: { value: "2026-10-02T00:00" } });
    fireEvent.change(screen.getByLabelText(/lignes du relevé/i), { target: { value: '{"providerReference":"PD-1","kind":"CAPTURE","amountMinor":15000,"currency":"XOF","occurredAt":"2026-10-01T10:00:00Z"}' } });
    await userEvent.click(screen.getByRole("button", { name: /analyser le relevé/i }));
    const call = await waitFor(() => { const c = s.calls.find((x) => x.key === "POST /api/v1/admin/reconciliation"); if (!c) throw new Error("non envoyé"); return c; });
    const body = JSON.parse(String(call.init!.body));
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0].providerReference).toBe("PD-1");
    expect(typeof body.lines[0].occurredAt).toBe("number");
    expect(body.periodEnd).toBeGreaterThan(body.periodStart);
  });

  it("résout un écart avec un motif obligatoire", async () => {
    const item = { providerReference: "PD-1", kind: "CAPTURE", currency: "XOF", status: "AMOUNT_MISMATCH", internalAmountMinor: 15000, providerAmountMinor: 14000, differenceMinor: 1000, notes: [], resolution: undefined };
    const run = { id: "rec_1", provider: "fake", periodStart: 0, periodEnd: 86_400_000, createdAt: 1, items: [item], summary: { total: 1, matched: 0, discrepancies: 1, byStatus: { AMOUNT_MISMATCH: 1 }, internalTotalMinor: 15000, providerTotalMinor: 14000, differenceMinor: 1000, intact: false }, canResolve: true };
    const s = fakeServer({
      ...staff("FINANCE", ["finance.view", "finance.manage"]),
      "GET /api/v1/admin/reconciliation": () => ({ body: { items: [run], total: 1, limit: 10, offset: 0, generatedAt: 1 } }),
      "POST /api/v1/admin/reconciliation/rec_1/resolve": () => ({ body: { ...run, summary: { ...run.summary, intact: true } } }),
    });
    renderApp(<Routes><Route path="/" element={<Reconciliation />} /></Routes>, s.fetchFn);
    await userEvent.click(await screen.findByRole("button", { name: /résoudre l'écart/i }));
    const save = screen.getByRole("button", { name: /enregistrer la résolution/i });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/motif/i), "Écart de frais confirmé au relevé");
    await userEvent.click(save);
    const call = await waitFor(() => { const c = s.calls.find((x) => x.key === "POST /api/v1/admin/reconciliation/rec_1/resolve"); if (!c) throw new Error("non envoyé"); return c; });
    expect(JSON.parse(String(call.init!.body))).toMatchObject({ providerReference: "PD-1", kind: "CAPTURE", action: "ACCEPT_INTERNAL" });
  });
});
