import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "./index.js";

let db: PGlite;
beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
});
const rejects = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);

const driver = (id: string) =>
  db.exec(`INSERT INTO drivers (id,name,phone,status,vehicle,capacity,created_at,updated_at) VALUES ('${id}','Awa','+221770000000','AVAILABLE','MOTO',10,now(),now())`);
const mission = (id: string, driver: string, state: string) =>
  db.exec(`INSERT INTO missions (id,reference,type,state,driver_id,pickup,destination,zone,created_at,delivery_code_hash) VALUES ('${id}','REF-${id}','DELIVERY','${state}',${driver},'{"label":"a","city":"Dakar","line":"rue 1","contactName":"x","phone":"1"}'::jsonb,'{"label":"b","city":"Dakar","line":"rue 2","contactName":"y","phone":"2"}'::jsonb,'dakar',now(),'deadbeef')`);

describe("logistique : règles imposées par la base", () => {
  it("un livreur a un compte unique et une capacité positive", async () => {
    await driver("d1");
    await driver("d2");
    await rejects(db.exec(`INSERT INTO drivers (id,name,phone,status,vehicle,capacity,created_at,updated_at) VALUES ('dx',' ','p','AVAILABLE','MOTO',1,now(),now())`), /check/i);
    await rejects(db.exec(`INSERT INTO drivers (id,name,phone,status,vehicle,capacity,created_at,updated_at) VALUES ('dy','Y','p','AVAILABLE','MOTO',0,now(),now())`), /check/i);
    await db.exec(`INSERT INTO marketplace_users (id,email,name,role,salt,hash) VALUES ('acc1','livreur@test.sn','Livreur','DRIVER','s','h')`);
    await rejects(db.exec(`UPDATE drivers SET account_id = 'inconnu' WHERE id = 'd1'`), /foreign key/i);
    await db.exec(`UPDATE drivers SET account_id = 'acc1' WHERE id = 'd1'`);
    await rejects(db.exec(`UPDATE drivers SET account_id = 'acc1' WHERE id = 'd2'`), /unique/i);
  });

  it("une mission active exige un livreur et jamais deux à la fois pour le même livreur", async () => {
    await driver("d1");
    await rejects(mission("m0", "NULL", "ASSIGNED"), /check/i);
    await mission("m1", "'d1'", "ASSIGNED");
    await rejects(mission("m2", "'d1'", "OUT_FOR_DELIVERY"), /unique/i);
    // Mission terminée : le livreur redevient assignable.
    await db.exec(`UPDATE missions SET state = 'COMPLETED', completed_at = now() WHERE id = 'm1'`);
    await mission("m3", "'d1'", "ASSIGNED");
  });

  it("colis : référence unique, état contrôlé", async () => {
    const parcel = (id: string, state: string) =>
      db.exec(`INSERT INTO parcels (id,reference,order_id,seller_order_id,store_id,store_name,pickup,destination,state,created_at,updated_at) VALUES ('${id}','P-${id}','o1','so1','st1','Boutique','{"label":"a","city":"Dakar","line":"r","contactName":"x","phone":"1"}'::jsonb,'{"label":"b","city":"Dakar","line":"r","contactName":"y","phone":"2"}'::jsonb,'${state}',now(),now())`);
    await parcel("p1", "READY_FOR_PICKUP");
    await rejects(parcel("p2", "MAGIC"), /check/i);
    await rejects(db.exec(`INSERT INTO parcels (id,reference,order_id,seller_order_id,store_id,store_name,pickup,destination,state,created_at,updated_at) VALUES ('p3','P-p1','o1','so1','st1','B','{}','{}','PENDING',now(),now())`), /unique/i);
  });

  it("historique de mission et preuves en ajout seul", async () => {
    await driver("d1");
    await mission("m1", "'d1'", "ASSIGNED");
    await db.exec(`INSERT INTO mission_events (mission_id,event,to_state,actor,at) VALUES ('m1','ASSIGN','ASSIGNED','OPERATOR',now())`);
    await rejects(db.exec(`UPDATE mission_events SET actor = 'DRIVER'`), /IMMUTABLE/);
    await rejects(db.exec(`DELETE FROM mission_events`), /IMMUTABLE/);
    await rejects(db.exec(`INSERT INTO mission_events (mission_id,event,to_state,actor,at) VALUES ('m1','X','ASSIGNED','ROBOT',now())`), /check/i);
    await db.exec(`INSERT INTO delivery_proofs (mission_id,type,reference,at,captured_by) VALUES ('m1','DELIVERY_CODE','sha256:abc',now(),'d1')`);
    await rejects(db.exec(`DELETE FROM delivery_proofs`), /IMMUTABLE/);
  });

  it("un incident résolu porte une trace de résolution", async () => {
    await driver("d1");
    await mission("m1", "'d1'", "ASSIGNED");
    await db.exec(`INSERT INTO incidents (id,mission_id,kind,reason,note,status,reported_by,at) VALUES ('i1','m1','DELIVERY_FAILED','RECIPIENT_ABSENT','absent','OPEN','d1',now())`);
    await rejects(db.exec(`INSERT INTO incidents (id,mission_id,kind,status,note,reported_by,at) VALUES ('i2','m1','SAFETY','RESOLVED','x','d1',now())`), /check/i);
    await rejects(db.exec(`INSERT INTO incidents (id,mission_id,kind,note,status,reported_by,at) VALUES ('i3','m1','SAFETY','  ','OPEN','d1',now())`), /check/i);
    await db.exec(`UPDATE incidents SET status = 'RESOLVED', resolution_by = 'ops1', resolution_note = 'traité' WHERE id = 'i1'`);
  });
});
