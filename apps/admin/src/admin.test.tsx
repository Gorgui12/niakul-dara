import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { App } from "./App.js";
import { Cases } from "./pages/Cases.js";
import { fakeServer, renderApp } from "./testutil.js";

describe("administration", () => {
  it("un compte non admin n'accède pas à la console", async () => {
    const s = fakeServer({ "GET /api/v1/auth/me": () => ({ body: { user: { id: "u", email: "a@b.c", name: "Awa", role: "BUYER" } } }) });
    renderApp(<App />, s.fetchFn, "/");
    expect(await screen.findByText(/réservé aux administrateurs/i)).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
  it("anonyme : redirigé vers la connexion", async () => {
    const s = fakeServer({ "GET /api/v1/auth/me": () => ({ status: 401, body: { error: { code: "UNAUTHENTICATED", message: "x" } } }) });
    renderApp(<App />, s.fetchFn, "/boutiques");
    expect(await screen.findByRole("button", { name: /se connecter/i })).toBeInTheDocument();
  });
  it("cas : seul le second administrateur peut approuver une résolution proposée", async () => {
    const c = { id: "PAYMENT:x", source: "PAYMENT", kind: "REFUND_DUE", detail: "Rembourser", orderId: "o", amountAtStakeMinor: 200000, severity: "P1", status: "PENDING_APPROVAL", assignee: "adm1", createdAt: 0, dueAt: 0, escalationLevel: 0, resolution: { code: "R", note: "n", by: "adm1", at: 0, approvedBy: null } };
    const me = (id: string) => ({ "GET /api/v1/auth/me": () => ({ body: { user: { id, email: "a@b.c", name: "A", role: "ADMIN" } } }), "GET /ops/queue": () => ({ body: [c] }) });
    renderApp(<Routes><Route path="/" element={<Cases />} /></Routes>, fakeServer(me("adm1")).fetchFn);
    expect(await screen.findByText(/second administrateur/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approuver/i })).not.toBeInTheDocument();
    renderApp(<Routes><Route path="/" element={<Cases />} /></Routes>, fakeServer(me("adm2")).fetchFn);
    expect(await screen.findByRole("button", { name: /approuver/i })).toBeInTheDocument();
  });
});
