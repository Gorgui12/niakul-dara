import { PGlite } from "@electric-sql/pglite";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { beforeEach, describe, expect, it } from "vitest";
import { Inventory } from "../../inventory/src/index.js";
import { Marketplace } from "../../marketplace/src/index.js";
import { PgLedger, PgMarketplaceRepository, migrate } from "./index.js";

let db: PGlite;
let pg: PgLedger;
beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  pg = new PgLedger(db);
});

const capture = (key = "k1") => ({
  idempotencyKey: key, currency: "XOF", description: "capture", reference: "o1",
  postings: [
    { account: "PSP_CLEARING" as const, side: "DEBIT" as const, amount: 100_000 },
    { account: "CUSTOMER_FUNDS_HELD" as const, side: "CREDIT" as const, amount: 100_000, ownerId: "o1" },
  ],
});
const rejects = async (p: Promise<unknown>, re: RegExp) => {
  await expect(p).rejects.toThrow(re);
};

describe("migrations", () => {
  it("sont rejouables sans effet, et refusent qu'on édite l'historique", async () => {
    expect(await migrate(db)).toEqual([]);
    await db.exec(`UPDATE schema_migrations SET checksum = 'x' WHERE name = '001_ledger.sql'`);
    await rejects(migrate(db), /modifiée après application/);
  });
});

describe("marketplace (008)", () => {
  it("persiste et relit une catégorie avec ses attributs, capacités et alias", async () => {
    const repo = new PgMarketplaceRepository(db);
    const category = {
      id: "test-category", name: "Catégorie test", parentId: null, order: 7, active: true, icon: "box",
      attributes: [{ key: "size", label: "Taille", type: "enum" as const, options: ["S", "M"] }],
      capabilities: ["spatial_placement"], aliases: ["Essai", "Test"],
    };
    await repo.saveCategory(category);
    await repo.saveCategory(category);
    const loaded = await repo.loadAll();
    expect(loaded.categories).toEqual([{
      id: category.id, name: category.name, parent_id: null, sort_order: 7, active: true, icon: "box",
      attributes: category.attributes, capabilities: category.capabilities, aliases: category.aliases,
    }]);
  });

  it("amorce la taxonomie en insérant les parents avant leurs enfants", async () => {
    const m = new Marketplace({
      now: () => 1_000_000,
      inventory: new Inventory(),
      payments: new PaymentService(new Ledger(), new FakeProvider("s")),
      store: new PgMarketplaceRepository(db),
      commissionBps: 1000,
      deliveryFeeMinor: 2000,
      currency: "XOF",
      paymentTtlMinutes: 15,
      sessionTtlMs: 3_600_000,
      providerPrefix: "fake",
    });
    await m.hydrate();
    const rows = await db.query<{ id: string }>("SELECT id FROM marketplace_categories");
    expect(rows.rows.length).toBeGreaterThan(10);
    expect(rows.rows.some((r) => r.id === "smartphones")).toBe(true);
  });
});

describe("invariants imposés par la base (contournant l'application)", () => {
  it("refuse une transaction déséquilibrée au COMMIT", async () => {
    await rejects(
      db.transaction(async (tx) => {
        const r = await tx.query<{ id: string }>(`INSERT INTO ledger_transactions (idempotency_key,currency,description) VALUES ('bad','XOF','x') RETURNING id::text`);
        const id = r.rows[0]!.id;
        await tx.query(`INSERT INTO ledger_postings (transaction_id,account,side,amount) VALUES ($1,'PSP_CLEARING','DEBIT',100)`, [id]);
        await tx.query(`INSERT INTO ledger_postings (transaction_id,account,side,amount) VALUES ($1,'PLATFORM_CASH','CREDIT',90)`, [id]);
      }),
      /LEDGER_UNBALANCED/,
    );
    expect((await db.query(`SELECT 1 FROM ledger_transactions`)).rows).toHaveLength(0);
  });
  it("refuse une transaction sans écritures suffisantes", async () => {
    await rejects(db.exec(`INSERT INTO ledger_transactions (idempotency_key,currency,description) VALUES ('empty','XOF','x')`), /LEDGER_EMPTY/);
  });
  it("refuse montants nuls/négatifs, compte inconnu, propriétaire manquant", async () => {
    const bad = (side: string, account: string, amount: number) =>
      db.transaction(async (tx) => {
        const r = await tx.query<{ id: string }>(`INSERT INTO ledger_transactions (idempotency_key,currency,description) VALUES ('t'||random(),'XOF','x') RETURNING id::text`);
        await tx.query(`INSERT INTO ledger_postings (transaction_id,account,side,amount) VALUES ($1,$2,$3,$4)`, [r.rows[0]!.id, account, side, amount]);
      });
    await rejects(bad("DEBIT", "PSP_CLEARING", 0), /check/i);
    await rejects(bad("DEBIT", "PSP_CLEARING", -5), /check/i);
    await rejects(bad("DEBIT", "MAGIC", 5), /check/i);
    await rejects(bad("CREDIT", "SELLER_PENDING", 5), /check/i);
    expect((await db.query(`SELECT 1 FROM ledger_transactions`)).rows).toHaveLength(0);
  });
  it("interdit UPDATE, DELETE et TRUNCATE sur le ledger", async () => {
    await pg.post(capture());
    await rejects(db.exec(`UPDATE ledger_postings SET amount = 1`), /IMMUTABLE/);
    await rejects(db.exec(`DELETE FROM ledger_postings`), /IMMUTABLE/);
    await rejects(db.exec(`UPDATE ledger_transactions SET description = 'x'`), /IMMUTABLE/);
    await rejects(db.exec(`DELETE FROM ledger_transactions`), /IMMUTABLE/);
    await rejects(db.exec(`TRUNCATE ledger_postings`), /IMMUTABLE/);
    expect(await pg.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(100_000);
  });
  it("une clé d'idempotence ne produit qu'une transaction, même en insertion brute", async () => {
    await pg.post(capture());
    await rejects(db.exec(`INSERT INTO ledger_transactions (idempotency_key,currency,description) VALUES ('k1','XOF','dup')`), /unique|duplicate/i);
  });
  it("une contre-passation brute non miroir est refusée", async () => {
    const { transaction } = await pg.post(capture());
    await rejects(
      db.transaction(async (tx) => {
        const r = await tx.query<{ id: string }>(`INSERT INTO ledger_transactions (idempotency_key,currency,description,reverses_transaction_id) VALUES ('rev','XOF','x',$1) RETURNING id::text`, [transaction.id]);
        const id = r.rows[0]!.id;
        await tx.query(`INSERT INTO ledger_postings (transaction_id,account,side,amount) VALUES ($1,'PSP_CLEARING','CREDIT',50)`, [id]);
        await tx.query(`INSERT INTO ledger_postings (transaction_id,account,side,amount) VALUES ($1,'PLATFORM_CASH','DEBIT',50)`, [id]);
      }),
      /LEDGER_BAD_REVERSAL/,
    );
  });
  it("paiements : remboursement > capturé refusé ; capture ≠ montant refusée", async () => {
    await db.exec(`INSERT INTO payments (id,order_id,amount,currency,provider_reference,status,captured_amount,refunded_amount,expires_at) VALUES ('p1','o1',1000,'XOF','r1','SUCCEEDED',1000,0,now())`);
    await rejects(db.exec(`UPDATE payments SET refunded_amount = 1001 WHERE id='p1'`), /check/i);
    await rejects(db.exec(`INSERT INTO payments (id,order_id,amount,currency,provider_reference,status,captured_amount,expires_at) VALUES ('p2','o1',1000,'XOF','r2','SUCCEEDED',900,now())`), /check/i);
    await rejects(db.exec(`INSERT INTO payments (id,order_id,amount,currency,provider_reference,status,expires_at) VALUES ('p3','o1',1000,'XOF','r1','PENDING',now())`), /unique|duplicate/i);
  });
  it("événements prestataire : le rejeu est un conflit, jamais un second effet", async () => {
    await db.exec(`INSERT INTO provider_events (provider,provider_event_id,payload) VALUES ('paydunya','e1','{}')`);
    await rejects(db.exec(`INSERT INTO provider_events (provider,provider_event_id,payload) VALUES ('paydunya','e1','{}')`), /unique|duplicate/i);
    await db.exec(`INSERT INTO provider_events (provider,provider_event_id,payload) VALUES ('paydunya','e1','{}') ON CONFLICT DO NOTHING`);
  });
  it("historique des transitions et journal d'audit en ajout seul", async () => {
    await db.exec(`INSERT INTO seller_orders (id,seller_id,order_id,state) VALUES ('so1','s1','o1','CREATED')`);
    await db.exec(`INSERT INTO seller_order_transitions (seller_order_id,from_state,to_state,event,actor,proofs) VALUES ('so1','CREATED','PAID','PAYMENT_CONFIRMED','SYSTEM','{PROVIDER_REFERENCE}')`);
    await rejects(db.exec(`DELETE FROM seller_order_transitions`), /IMMUTABLE/);
    await rejects(db.exec(`UPDATE seller_orders SET state = 'WHATEVER'`), /check/i);
    await db.exec(`INSERT INTO audit_log VALUES (1, now(), 'a','X','c1','', repeat('0',64), repeat('a',64))`);
    await rejects(db.exec(`UPDATE audit_log SET actor='m'`), /IMMUTABLE/);
    await rejects(db.exec(`TRUNCATE audit_log`), /IMMUTABLE/);
  });
});

describe("PgLedger : même contrat que le Ledger en mémoire", () => {
  it("idempotence : le rejeu ne crée rien", async () => {
    const a = await pg.post(capture());
    const b = await pg.post(capture());
    expect(a.created).toBe(true);
    expect(b).toMatchObject({ created: false, transaction: { id: a.transaction.id } });
    expect((await db.query(`SELECT 1 FROM ledger_postings`)).rows).toHaveLength(2);
  });
  it("erreurs applicatives identiques à la version mémoire", async () => {
    await rejects(pg.post({ ...capture("u"), postings: [{ account: "PSP_CLEARING", side: "DEBIT", amount: 10 }, { account: "PLATFORM_CASH", side: "CREDIT", amount: 9 }] }), /déséquilibrée/);
    await rejects(pg.post({ ...capture("v"), postings: [capture().postings[0]!] }), /deux écritures/);
    await rejects(pg.post({ ...capture("w"), postings: [{ account: "PSP_CLEARING", side: "DEBIT", amount: 1.5 }, { account: "PLATFORM_CASH", side: "CREDIT", amount: 1.5 }] }), /Montant invalide/);
  });
  it("contre-passation : miroir, une seule fois, idempotente", async () => {
    const { transaction } = await pg.post(capture());
    const rev = await pg.reverse(transaction.id, "rev1", "annulation");
    expect(rev.reversesTransactionId).toBe(transaction.id);
    expect((await pg.reverse(transaction.id, "rev1", "annulation")).id).toBe(rev.id);
    await rejects(pg.reverse(transaction.id, "rev2", "encore"), /déjà contre-passée/);
    expect(await pg.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(0);
    expect(await pg.isBalanced()).toBe(true);
  });
  it("parité : mêmes opérations ⇒ mêmes soldes que le Ledger en mémoire (cycle vente → livraison → remboursement)", async () => {
    const mem = new Ledger();
    const ops = [
      capture("cap"),
      { idempotencyKey: "deliv", currency: "XOF", description: "livraison", reference: "o1", postings: [
        { account: "CUSTOMER_FUNDS_HELD" as const, side: "DEBIT" as const, amount: 100_000, ownerId: "o1" },
        { account: "SELLER_PENDING" as const, side: "CREDIT" as const, amount: 90_000, ownerId: "s1" },
        { account: "PLATFORM_COMMISSION" as const, side: "CREDIT" as const, amount: 10_000 } ] },
      { idempotencyKey: "refund-reserve:r1", currency: "XOF", description: "réserve", reference: "o1", postings: [
        { account: "CUSTOMER_FUNDS_HELD" as const, side: "CREDIT" as const, amount: 50_000, ownerId: "o1" },
        { account: "SELLER_PENDING" as const, side: "DEBIT" as const, amount: 45_000, ownerId: "s1" },
        { account: "PLATFORM_COMMISSION" as const, side: "DEBIT" as const, amount: 5_000 } ] },
    ];
    for (const op of ops) { mem.post(op); await pg.post(op); }
    for (const [acc, owner] of [["CUSTOMER_FUNDS_HELD", "o1"], ["SELLER_PENDING", "s1"], ["SELLER_AVAILABLE", "s1"], ["PLATFORM_COMMISSION", undefined], ["PSP_CLEARING", undefined]] as const) {
      expect(await pg.balance(acc, owner)).toBe(mem.balance(acc, owner));
    }
    expect(await pg.isBalanced()).toBe(mem.isBalanced());
  });
  it("deux postes concurrents avec la même clé ne produisent qu'une transaction", async () => {
    const results = await Promise.all([pg.post(capture("race")), pg.post(capture("race"))]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
  });
});

describe("noyau financier imposé par la base (005)", () => {
  const rule = () =>
    db.query(
      `INSERT INTO commission_rules (id,version,effective_from,rate_bps,fixed_minor,currency,basis) VALUES ('r1',1,'2026-01-01','1000',0,'XOF','ITEM_SUBTOTAL')`,
    );
  const batch = (id: string, status = "APPROVED", providerReference: string | null = null) =>
    db.query(
      `INSERT INTO settlement_batches (id,seller_id,currency,status,settlement_total_minor,deductions_minor,net_minor,created_by,created_at,provider_reference) VALUES ($1,'s','XOF',$2,5000,0,5000,'u1',now(),$3)`,
      [id, status, providerReference],
    );

  it("commission + part vendeur doit toujours égaler l'assiette", async () => {
    await rule();
    await rejects(
      db.query(
        `INSERT INTO commission_snapshots (seller_order_id,rule_id,rule_version,rate_bps,fixed_minor,basis,currency,basis_minor,commission_minor,seller_share_minor,computed_at) VALUES ('so1','r1',1,1000,0,'ITEM_SUBTOTAL','XOF',10000,1000,8000,now())`,
      ),
      /commission_snapshots/,
    );
    await db.query(
      `INSERT INTO commission_snapshots (seller_order_id,rule_id,rule_version,rate_bps,fixed_minor,basis,currency,basis_minor,commission_minor,seller_share_minor,computed_at) VALUES ('so2','r1',1,1000,0,'ITEM_SUBTOTAL','XOF',10000,1000,9000,now())`,
    );
    const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM commission_snapshots`);
    expect(rows.rows[0]!.n).toBe(1);
  });

  it("interdit qu'un item soit reversé dans deux lots", async () => {
    await batch("b1");
    await batch("b2");
    await db.query(`INSERT INTO settlement_items (item_id,batch_id) VALUES ('i1','b1')`);
    await rejects(db.query(`INSERT INTO settlement_items (item_id,batch_id) VALUES ('i1','b2')`), /settlement_items/);
  });

  it("exige une référence prestataire pour un lot marqué payé", async () => {
    await rejects(batch("b3", "PAID", null), /settlement_batches/);
    await batch("b4", "PAID", "psp-123");
  });

  it("ventile les soldes par devise sans mélanger les devises", async () => {
    await pg.post(capture("cap-xof"));
    const rows = await db.query<{ currency: string; balance: number }>(
      `SELECT currency, balance FROM ledger_balances_by_currency WHERE account = 'CUSTOMER_FUNDS_HELD'`,
    );
    expect(rows.rows.find((r) => r.currency.trim() === "XOF")?.balance).toBe(100_000);
  });

  it("déclare la précision des devises (XOF = 0 décimale)", async () => {
    const rows = await db.query<{ minor_decimals: number }>(`SELECT minor_decimals FROM currencies WHERE code = 'XOF'`);
    expect(rows.rows[0]!.minor_decimals).toBe(0);
  });
});
