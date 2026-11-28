import { PGlite } from "@electric-sql/pglite";
import { AuditLog } from "@nakul/operations";
import { beforeEach, describe, expect, it } from "vitest";
import { PgAuditLog, PgPayoutGate, PgRefundRegistry, migrate } from "./index.js";

let db: PGlite;
beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  await db.exec(`INSERT INTO order_settlements VALUES ('o1','s1','XOF',100000,10000)`);
});
const rejects = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);

describe("journal d'audit persistant", () => {
  it("même chaîne que la version mémoire, intacte, altération détectée à la relecture", async () => {
    const pg = new PgAuditLog(db);
    const mem = new AuditLog();
    for (const [at, a, act, subj, d] of [[1000, "u1", "CASE_OPENED", "c1", "x"], [2000, "u2", "CASE_CLAIMED", "c1", ""], [3000, "system", "CASE_ESCALATED", "c2", "niveau 1"]] as const) {
      await pg.append(at, a, act, subj, d);
      mem.append(at, a, act, subj, d);
    }
    expect((await pg.list()).map((e) => e.hash)).toEqual(mem.list().map((e) => e.hash));
    expect(await pg.verify()).toBeNull();
    // Altération à la source (contournant le trigger, comme le ferait un superutilisateur).
    await db.exec(`ALTER TABLE audit_log DISABLE TRIGGER audit_log_immutable`);
    await db.exec(`UPDATE audit_log SET actor = 'mallory' WHERE seq = 2`);
    expect(await new PgAuditLog(db).verify()).toBe(2);
  });
  it("appels concurrents : la chaîne reste continue", async () => {
    const pg = new PgAuditLog(db);
    await Promise.all([1, 2, 3, 4, 5].map((i) => pg.append(i, "u", "A", `s${i}`)));
    expect((await pg.list()).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(await pg.verify()).toBeNull();
  });
});

describe("remboursements", () => {
  it("cumul plafonné au montant payé, idempotent par clé", async () => {
    const reg = new PgRefundRegistry(db);
    expect(await reg.allocate("return:r1", "o1", 70_000)).toBe(true);
    expect(await reg.allocate("return:r1", "o1", 70_000)).toBe(true);
    expect(await reg.allocate("return:r1", "o1", 60_000)).toBe(false);
    expect(await reg.allocate("dispute:d1", "o1", 40_000)).toBe(false);
    expect(await reg.allocate("dispute:d1", "o1", 30_000)).toBe(true);
    expect(await reg.allocatedFor("o1")).toBe(100_000);
    expect(await reg.allocate("dispute:d2", "o1", 1)).toBe(false);
  });
  it("deux autorisations concurrentes ne dépassent jamais le plafond", async () => {
    const reg = new PgRefundRegistry(db);
    const r = await Promise.all([reg.allocate("a", "o1", 60_000), reg.allocate("b", "o1", 60_000)]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(await reg.allocatedFor("o1")).toBe(60_000);
  });
  it("les autorisations sont immuables ; la répartition exige commission ≤ brut", async () => {
    await new PgRefundRegistry(db).allocate("k", "o1", 10);
    await rejects(db.exec(`DELETE FROM refund_allocations`), /IMMUTABLE/);
    await rejects(db.exec(`INSERT INTO order_settlements VALUES ('o2','s','XOF',100,101)`), /check/i);
  });
});

describe("verrou de reversement", () => {
  it("bloque tant qu'un verrou existe", async () => {
    const g = new PgPayoutGate(db);
    expect(await g.canRelease("o1")).toBe(true);
    await g.addHold("o1", "return:r1");
    await g.addHold("o1", "return:r1");
    await g.addHold("o1", "dispute:d1");
    expect(await g.reasons("o1")).toEqual(["dispute:d1", "return:r1"]);
    await g.removeHold("o1", "return:r1");
    expect(await g.canRelease("o1")).toBe(false);
    await g.removeHold("o1", "dispute:d1");
    expect(await g.canRelease("o1")).toBe(true);
  });
});

describe("litiges : règles imposées par la base", () => {
  const dispute = (cols: string, vals: string) => db.exec(`INSERT INTO disputes (id,order_id,opened_by,claimed,state,${cols}) VALUES ('d${Math.random()}','o1','CUSTOMER',100000,'DECIDED',${vals})`);
  it("le décideur ne peut pas être l'approbateur ; l'IA ne décide pas", async () => {
    await dispute("outcome,refund,decided_by,decider_role,approved_by", `'CUSTOMER_FAVOR',50000,'u1','SENIOR','u2'`);
    await rejects(dispute("outcome,refund,decided_by,decider_role,approved_by", `'CUSTOMER_FAVOR',50000,'u1','SENIOR','u1'`), /check/i);
    await rejects(dispute("outcome,refund,decided_by,decider_role", `'CUSTOMER_FAVOR',50000,'bot','AI'`), /check/i);
  });
  it("le réviseur d'appel diffère du décideur et de l'approbateur", async () => {
    await rejects(dispute("outcome,refund,decided_by,decider_role,approved_by,appeal_by", `'CUSTOMER_FAVOR',50000,'u1','SENIOR','u2','u2'`), /check/i);
    await rejects(dispute("outcome,refund,decided_by,decider_role,appeal_by", `'CUSTOMER_FAVOR',50000,'u1','SENIOR','u1'`), /check/i);
    await dispute("outcome,refund,decided_by,decider_role,approved_by,appeal_by", `'CUSTOMER_FAVOR',50000,'u1','SENIOR','u2','u3'`);
  });
  it("décisions incohérentes ou supérieures au réclamé refusées", async () => {
    await rejects(dispute("outcome,refund,decided_by,decider_role", `'SELLER_FAVOR',10,'u1','AGENT'`), /check/i);
    await rejects(dispute("outcome,refund,decided_by,decider_role", `'SPLIT',0,'u1','AGENT'`), /check/i);
    await rejects(dispute("outcome,refund,decided_by,decider_role", `'CUSTOMER_FAVOR',100001,'u1','AGENT'`), /check/i);
  });
  it("preuves en ajout seul", async () => {
    await db.exec(`INSERT INTO disputes (id,order_id,opened_by,claimed,state) VALUES ('d1','o1','CUSTOMER',1000,'EVIDENCE_COLLECTION')`);
    await db.exec(`INSERT INTO dispute_evidence (dispute_id,by_party,kind,ref,at) VALUES ('d1','CUSTOMER','PHOTO','p.jpg',now())`);
    await rejects(db.exec(`DELETE FROM dispute_evidence`), /IMMUTABLE/);
    await rejects(db.exec(`INSERT INTO dispute_evidence (dispute_id,by_party,kind,ref,at) VALUES ('d1','CUSTOMER','PHOTO','  ',now())`), /check/i);
  });
});

describe("retours et cas : règles imposées par la base", () => {
  const ret = (state: string, refund: string) => db.exec(`INSERT INTO returns (id,order_id,state,reason,refundable,refund,requested_at,state_changed_at) VALUES ('r${Math.random()}','o1','${state}','Défaut',50000,${refund},now(),now())`);
  it("remboursement : absent avant acceptation, borné au remboursable", async () => {
    await ret("REQUESTED", "NULL");
    await ret("ACCEPTED", "50000");
    await rejects(ret("ACCEPTED", "NULL"), /check/i);
    await rejects(ret("ACCEPTED", "50001"), /check/i);
    await rejects(ret("MAGIC", "NULL"), /check/i);
  });
  const cas = (status: string, extra: string) => db.exec(`INSERT INTO ops_cases (id,source,kind,detail,severity,status,created_at,due_at,sla_ms${extra ? "," + extra.split("|")[0] : ""}) VALUES ('c${Math.random()}','PAYMENT','AMOUNT_MISMATCH','x','P1','${status}',now(),now(),1000${extra ? "," + extra.split("|")[1] : ""})`);
  it("un cas résolu exige code, note motivée et auteur ; l'approbateur diffère", async () => {
    await cas("OPEN", "");
    await rejects(cas("RESOLVED", ""), /check/i);
    await rejects(cas("RESOLVED", "resolution_code,resolution_note,resolved_by|'OK',' ','u1'"), /check/i);
    await cas("RESOLVED", "resolution_code,resolution_note,resolved_by,approved_by|'OK','fait','u1','u2'");
    await rejects(cas("RESOLVED", "resolution_code,resolution_note,resolved_by,approved_by|'OK','fait','u1','u1'"), /check/i);
    await rejects(cas("IN_PROGRESS", ""), /check/i);
  });
});
