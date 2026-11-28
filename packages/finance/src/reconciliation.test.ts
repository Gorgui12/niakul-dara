import { describe, expect, it } from "vitest";
import {
  providerFeesMinor,
  providerNetMinor,
  resolveReconciliationItem,
  runReconciliation,
  type InternalTxn,
  type ProviderStatementLine,
} from "./index.js";

function internal(providerReference: string, amountMinor: number): InternalTxn {
  return { providerReference, kind: "CAPTURE", amountMinor, currency: "XOF", occurredAt: 1, status: "SUCCEEDED" };
}
function statement(providerReference: string, amountMinor: number): ProviderStatementLine {
  return { providerReference, kind: "CAPTURE", amountMinor, currency: "XOF", occurredAt: 1, status: "SUCCEEDED" };
}

function run(internalRows: InternalTxn[], statementRows: ProviderStatementLine[]) {
  return runReconciliation({ id: "run1", provider: "fake", periodStart: 0, periodEnd: 10, createdAt: 5, internal: internalRows, statement: statementRows });
}

describe("rapprochement — classement", () => {
  it("apparie une ligne identique", () => {
    const result = run([internal("a", 1000)], [statement("a", 1000)]);
    expect(result.items[0]!.status).toBe("MATCHED");
    expect(result.summary.intact).toBe(true);
  });

  it("signale une ligne interne absente du relevé", () => {
    expect(run([internal("a", 1000)], []).items[0]!.status).toBe("INTERNAL_ONLY");
  });

  it("signale une ligne du relevé absente en interne", () => {
    expect(run([], [statement("a", 1000)]).items[0]!.status).toBe("PROVIDER_ONLY");
  });

  it("signale un écart de montant", () => {
    const result = run([internal("a", 1000)], [statement("a", 900)]);
    expect(result.items[0]!.status).toBe("AMOUNT_MISMATCH");
    expect(result.items[0]!.differenceMinor).toBe(-100);
  });

  it("signale une divergence de devise", () => {
    const result = run([internal("a", 1000)], [{ ...statement("a", 1000), currency: "EUR" }]);
    expect(result.items[0]!.status).toBe("CURRENCY_MISMATCH");
  });

  it("détecte une référence présente deux fois en interne", () => {
    const result = run([internal("a", 1000), internal("a", 1000)], [statement("a", 1000)]);
    expect(result.items[0]!.status).toBe("DUPLICATE_SUSPECTED");
  });

  it("un écart rend le rapprochement non intact", () => {
    const result = run([internal("a", 1000)], [statement("a", 900)]);
    expect(result.summary.intact).toBe(false);
    expect(result.summary.discrepancies).toBe(1);
  });
});

describe("rapprochement — résolution", () => {
  it("passe une ligne en RESOLVED et restaure l'intégrité", () => {
    const initial = run([internal("a", 1000)], [statement("a", 900)]);
    const resolved = resolveReconciliationItem(initial, "a", "CAPTURE", { by: "u1", at: 6, note: "frais confirmés", action: "ACCEPT_PROVIDER" });
    expect(resolved.items[0]!.status).toBe("RESOLVED");
    expect(resolved.summary.intact).toBe(true);
    expect(initial.summary.intact).toBe(false);
  });

  it("refuse de résoudre une ligne inexistante", () => {
    const initial = run([internal("a", 1000)], [statement("a", 900)]);
    expect(() => resolveReconciliationItem(initial, "zzz", "CAPTURE", { by: "u1", at: 6, note: "", action: "ESCALATED" })).toThrow();
  });
});

describe("rapprochement — frais et net", () => {
  it("calcule frais et net du relevé", () => {
    const lines: ProviderStatementLine[] = [
      { providerReference: "a", kind: "CAPTURE", amountMinor: 1000, currency: "XOF", occurredAt: 1, feeMinor: 20 },
      { providerReference: "b", kind: "CAPTURE", amountMinor: 500, currency: "XOF", occurredAt: 1, feeMinor: 10 },
    ];
    expect(providerFeesMinor(lines)).toBe(30);
    expect(providerNetMinor(lines)).toBe(1470);
  });
});
