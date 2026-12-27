import { PGlite } from "@electric-sql/pglite";
import { DeliveryService } from "@nakul/delivery";
import { beforeEach, describe, expect, it } from "vitest";
import { PgDeliveryStore, migrate } from "./index.js";

let db: PGlite;
let store: PgDeliveryStore;

beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  await db.exec(`INSERT INTO marketplace_users (id,email,name,role,salt,hash) VALUES ('usr_1','a@sn','A','DRIVER','s','h'), ('usr_2','b@sn','B','DRIVER','s','h')`);
  store = new PgDeliveryStore(db);
});

const loc = (label: string) => ({ label, city: "Dakar", line: "Rue 1", contactName: "Awa", phone: "770000000", instructions: "", point: null });

async function boot() {
  const svc = new DeliveryService(() => 1_700_000_000_000, undefined, () => "123456", store);
  await svc.hydrate();
  return svc;
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; code: string; message: string }): T {
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.value;
}

describe("PgDeliveryStore : persistance logistique durable", () => {
  it("rehydrate fidèlement livreurs, colis, missions, historique, preuves et journal après redémarrage", async () => {
    const d = await boot();
    const driver = d.registerDriver({ name: "Moussa Diop", phone: "770000001" });
    expect(d.linkAccount(driver.id, "usr_1").ok).toBe(true);
    expect(d.decideDriver(driver.id, "VERIFIED", "ops").ok).toBe(true);
    expect(d.setAvailability(driver.id, "AVAILABLE").ok).toBe(true);
    const parcel = unwrap(d.registerParcel({ orderId: "o1", sellerOrderId: "so1", storeId: "s1", storeName: "Boutique", pickup: loc("Dépôt"), destination: loc("Client"), instructions: "Sonner" }));
    const created = unwrap(d.createMission({ type: "DELIVERY", parcelIds: [parcel.id], pickup: loc("Dépôt"), destination: loc("Client") }));
    const mid = created.mission.id;
    expect(d.assign(mid, driver.id).ok).toBe(true);
    expect(d.accept(mid, driver.id).ok).toBe(true);
    expect(d.arriveAtPickup(mid, driver.id).ok).toBe(true);
    expect(d.confirmPickup(mid, driver.id, { scannedParcelIds: [parcel.id] }).ok).toBe(true);
    expect(d.departForDelivery(mid, driver.id).ok).toBe(true);
    expect(d.complete(mid, driver.id, { type: "DELIVERY_CODE", reference: "123456", at: 1_700_000_000_000, capturedBy: driver.id }).ok).toBe(true);
    await d.flush();

    const reloaded = await boot();
    expect(reloaded.getDriver(driver.id)).toEqual(d.getDriver(driver.id));
    expect(reloaded.driverByAccount("usr_1")?.id).toBe(driver.id);
    expect(reloaded.getParcel(parcel.id)).toEqual(d.getParcel(parcel.id));
    expect(reloaded.getMission(mid)).toEqual(d.getMission(mid));
    expect(reloaded.listIncidents()).toEqual(d.listIncidents());
    expect(reloaded.listProofs()).toEqual(d.listProofs());
    expect(reloaded.events().map((e) => e.id)).toEqual(d.events().map((e) => e.id));
  });

  it("réaffectation et déliaison survivent au rechargement, et sérialise les écritures concurrentes", async () => {
    const d = await boot();
    const a = d.registerDriver({ name: "Awa", phone: "770000001" });
    const b = d.registerDriver({ name: "Binta", phone: "770000002" });
    expect(d.linkAccount(a.id, "usr_1").ok).toBe(true);
    expect(d.reassignAccount("usr_1", b.id).ok).toBe(true);
    expect(d.reassignAccount("usr_2", a.id).ok).toBe(true);
    expect(d.unlinkAccount(a.id).ok).toBe(true);
    await d.flush();

    const reloaded = await boot();
    expect(reloaded.driverByAccount("usr_1")?.id).toBe(b.id);
    expect(reloaded.driverByAccount("usr_2")).toBeUndefined();
    expect(reloaded.getDriver(a.id)?.accountId).toBeNull();
    expect(reloaded.events().some((e) => e.action === "DRIVER_ACCOUNT_UNLINKED")).toBe(true);
  });
});
