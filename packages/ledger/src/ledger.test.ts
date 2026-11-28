import { describe, expect, it } from "vitest";
import { Ledger, LedgerError, splitCommission } from "./index.js";

const SELLER = "seller_1";

function encaisser(ledger: Ledger, key = "psp_evt_1", amount = 100_000) {
  return ledger.post({
    idempotencyKey: key,
    currency: "XOF",
    description: "Encaissement confirmé",
    reference: "order_1",
    postings: [
      { account: "PSP_CLEARING", side: "DEBIT", amount },
      { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount },
    ],
  });
}

function livrer(ledger: Ledger, amount = 100_000, bps = 1000) {
  const { commission, sellerShare } = splitCommission(amount, bps);
  return ledger.post({
    idempotencyKey: "delivered_order_1",
    currency: "XOF",
    description: "Livraison confirmée",
    reference: "order_1",
    postings: [
      { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount },
      { account: "SELLER_PENDING", side: "CREDIT", amount: sellerShare, ownerId: SELLER },
      { account: "PLATFORM_COMMISSION", side: "CREDIT", amount: commission },
    ],
  });
}

describe("Ledger", () => {
  it("rejette une transaction déséquilibrée", () => {
    const ledger = new Ledger();
    expect(() =>
      ledger.post({
        idempotencyKey: "k",
        currency: "XOF",
        description: "x",
        postings: [
          { account: "PSP_CLEARING", side: "DEBIT", amount: 100 },
          { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: 99 },
        ],
      }),
    ).toThrowError(LedgerError);
  });

  it("rejette les montants non entiers ou nuls", () => {
    const ledger = new Ledger();
    const bad = (amount: number) =>
      ledger.post({
        idempotencyKey: `k${amount}`,
        currency: "XOF",
        description: "x",
        postings: [
          { account: "PSP_CLEARING", side: "DEBIT", amount },
          { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount },
        ],
      });
    expect(() => bad(0)).toThrow(/Montant invalide/);
    expect(() => bad(10.5)).toThrow(/Montant invalide/);
    expect(() => bad(-5)).toThrow(/Montant invalide/);
  });

  it("un webhook reçu deux fois ne crée qu'une écriture (idempotence)", () => {
    const ledger = new Ledger();
    const first = encaisser(ledger);
    const second = encaisser(ledger);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.transaction.id).toBe(first.transaction.id);
    expect(ledger.list()).toHaveLength(1);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD")).toBe(100_000);
  });

  it("parcours complet : encaissement → livraison → commission 10 %", () => {
    const ledger = new Ledger();
    encaisser(ledger);
    livrer(ledger);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD")).toBe(0);
    expect(ledger.balance("SELLER_PENDING", SELLER)).toBe(90_000);
    expect(ledger.balance("PLATFORM_COMMISSION")).toBe(10_000);
    expect(ledger.isBalanced()).toBe(true);
  });

  it("libération des fonds au vendeur après le délai de rétractation", () => {
    const ledger = new Ledger();
    encaisser(ledger);
    livrer(ledger);
    ledger.post({
      idempotencyKey: "release_order_1",
      currency: "XOF",
      description: "Délai de rétractation écoulé",
      postings: [
        { account: "SELLER_PENDING", side: "DEBIT", amount: 90_000, ownerId: SELLER },
        { account: "SELLER_AVAILABLE", side: "CREDIT", amount: 90_000, ownerId: SELLER },
      ],
    });
    expect(ledger.balance("SELLER_PENDING", SELLER)).toBe(0);
    expect(ledger.balance("SELLER_AVAILABLE", SELLER)).toBe(90_000);
    expect(ledger.isBalanced()).toBe(true);
  });

  it("la contre-passation annule l'effet et reste équilibrée", () => {
    const ledger = new Ledger();
    const { transaction } = encaisser(ledger);
    const rev = ledger.reverse(transaction.id, "refund_1", "Remboursement intégral");
    expect(rev.reversesTransactionId).toBe(transaction.id);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD")).toBe(0);
    expect(ledger.balance("PSP_CLEARING")).toBe(0);
    expect(ledger.isBalanced()).toBe(true);
    expect(ledger.list()).toHaveLength(2); // l'original n'est jamais supprimé
  });

  it("interdit de contre-passer deux fois la même transaction", () => {
    const ledger = new Ledger();
    const { transaction } = encaisser(ledger);
    ledger.reverse(transaction.id, "refund_1", "Remboursement");
    expect(() => ledger.reverse(transaction.id, "refund_2", "Encore")).toThrow(/déjà contre-passée/);
  });

  it("rejouer la même clé de contre-passation est idempotent", () => {
    const ledger = new Ledger();
    const { transaction } = encaisser(ledger);
    const a = ledger.reverse(transaction.id, "refund_1", "Remboursement");
    const b = ledger.reverse(transaction.id, "refund_1", "Remboursement");
    expect(b.id).toBe(a.id);
    expect(ledger.list()).toHaveLength(2);
  });

  it("retrouve une transaction par sa clé d'idempotence", () => {
    const ledger = new Ledger();
    const { transaction } = encaisser(ledger, "psp_evt_9");
    expect(ledger.findByKey("psp_evt_9")).toBe(transaction);
    expect(ledger.findByKey("inconnue")).toBeUndefined();
  });

  it("les transactions sont immuables", () => {
    const ledger = new Ledger();
    const { transaction } = encaisser(ledger);
    expect(Object.isFrozen(transaction)).toBe(true);
    expect(Object.isFrozen(transaction.postings[0])).toBe(true);
  });

  it("ventile les soldes par devise et ne mélange jamais les devises", () => {
    const ledger = new Ledger();
    encaisser(ledger, "xof_1", 100_000);
    ledger.post({
      idempotencyKey: "eur_1",
      currency: "eur",
      description: "Encaissement EUR",
      postings: [
        { account: "PSP_CLEARING", side: "DEBIT", amount: 5_000 },
        { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: 5_000 },
      ],
    });
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", undefined, "XOF")).toBe(100_000);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", undefined, "eur")).toBe(5_000);
    const byCurrency = ledger.balances("CUSTOMER_FUNDS_HELD");
    expect(byCurrency.get("XOF")).toBe(100_000);
    expect(byCurrency.get("EUR")).toBe(5_000);
    expect(ledger.list()[1]!.currency).toBe("EUR");
  });

  it("refuse une devise invalide", () => {
    const ledger = new Ledger();
    expect(() =>
      ledger.post({
        idempotencyKey: "bad_currency",
        currency: "",
        description: "Devise absente",
        postings: [
          { account: "PSP_CLEARING", side: "DEBIT", amount: 100 },
          { account: "PLATFORM_CASH", side: "CREDIT", amount: 100 },
        ],
      }),
    ).toThrow(/Devise invalide/);
  });
});

describe("splitCommission", () => {
  it("commission + part vendeur = montant exact, sans flottants", () => {
    for (const amount of [1, 7, 999, 100_000, 123_457]) {
      const { commission, sellerShare } = splitCommission(amount, 1000);
      expect(commission + sellerShare).toBe(amount);
      expect(Number.isInteger(commission)).toBe(true);
    }
  });

  it("arrondit la commission à l'inférieur", () => {
    expect(splitCommission(999, 1000)).toEqual({ commission: 99, sellerShare: 900 });
  });

  it("refuse les taux invalides", () => {
    expect(() => splitCommission(100, -1)).toThrow(RangeError);
    expect(() => splitCommission(100, 10_001)).toThrow(RangeError);
    expect(() => splitCommission(0, 1000)).toThrow(RangeError);
  });
});
