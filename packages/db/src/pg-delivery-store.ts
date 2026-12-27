import type {
  DeliveryProofRecord, DeliverySnapshot, DeliveryStorePort, Driver, Incident,
  LogisticsEvent, Mission, MissionHistoryEntry, Parcel,
} from "@nakul/delivery";
import type { SqlDatabase } from "./pg-tx.js";

const ms = (v: unknown): number => (v instanceof Date ? v.getTime() : Number(new Date(String(v)).getTime()));
const iso = (v: number): string => new Date(v).toISOString();
const jsonVal = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v ?? []);

interface DriverRow {
  id: string; account_id: string | null; name: string; phone: string; status: Driver["status"];
  active: boolean; vehicle: Driver["vehicle"]; capacity: number; zone_ids: string[];
  verification: Driver["verification"]; documents: unknown; created_at: unknown; updated_at: unknown;
}
interface ParcelRow {
  id: string; reference: string; order_id: string; seller_order_id: string; store_id: string;
  store_name: string; pickup: unknown; destination: unknown; state: Parcel["state"]; mission_id: string | null;
  description: string; weight_grams: number | null; instructions: string | null; created_at: unknown; updated_at: unknown;
}
interface MissionRow {
  id: string; reference: string; type: Mission["type"]; state: Mission["state"]; driver_id: string | null;
  pickup: unknown; destination: unknown; zone: string; priority: number; created_at: unknown; due_at: unknown;
  assigned_at: unknown; accepted_at: unknown; collected_at: unknown; completed_at: unknown;
  attempts: number; delivery_code_hash: string;
}
interface MissionEventRow {
  mission_id: string; event: string; from_state: string | null; to_state: Mission["state"];
  actor: MissionHistoryEntry["actor"]; note: string; at: unknown;
}
interface IncidentRow {
  id: string; mission_id: string; parcel_id: string | null; kind: Incident["kind"]; reason: Incident["reason"];
  note: string; status: Incident["status"]; reported_by: string; at: unknown;
  resolution_by: string | null; resolution_note: string | null; resolution_at: unknown;
}
interface ProofRow {
  id: string | number; proof_key: string | null; mission_id: string; type: DeliveryProofRecord["type"];
  reference: string; at: unknown; captured_by: string;
}
interface EventRow {
  event_key: string; at: unknown; actor: string; action: string; subject: string; detail: string;
}

const ACTIVE_MISSION_STATES: readonly Mission["state"][] = ["ASSIGNED", "ACCEPTED", "AT_PICKUP", "COLLECTED", "OUT_FOR_DELIVERY"];

export class PgDeliveryStore implements DeliveryStorePort {
  private writes: Promise<void> = Promise.resolve();

  constructor(private readonly db: SqlDatabase) {}

  async load(): Promise<DeliverySnapshot> {
    const [drivers, parcels, missions, missionEvents, incidents, proofs, events] = await Promise.all([
      this.db.query<DriverRow>("SELECT * FROM drivers"),
      this.db.query<ParcelRow>("SELECT * FROM parcels"),
      this.db.query<MissionRow>("SELECT * FROM missions"),
      this.db.query<MissionEventRow>("SELECT * FROM mission_events ORDER BY id"),
      this.db.query<IncidentRow>("SELECT * FROM incidents"),
      this.db.query<ProofRow>("SELECT * FROM delivery_proofs ORDER BY id"),
      this.db.query<EventRow>("SELECT * FROM delivery_events ORDER BY at, length(event_key), event_key"),
    ]);
    const parcelRows = parcels.rows;
    const historyByMission = new Map<string, MissionHistoryEntry[]>();
    for (const e of missionEvents.rows) {
      const list = historyByMission.get(e.mission_id) ?? [];
      list.push({ at: ms(e.at), actor: e.actor, event: e.event as MissionHistoryEntry["event"], from: e.from_state as Mission["state"] | null, to: e.to_state, note: e.note });
      historyByMission.set(e.mission_id, list);
    }
    const nullableMs = (v: unknown): number | null => (v === null || v === undefined ? null : ms(v));
    return {
      seq: 0,
      drivers: drivers.rows.map((r) => ({
        id: r.id, accountId: r.account_id, name: r.name, phone: r.phone, status: r.status, active: r.active,
        vehicle: r.vehicle, capacity: r.capacity, zoneIds: r.zone_ids ?? [], verification: r.verification,
        documents: (jsonVal(r.documents) ?? []) as Driver["documents"], createdAt: ms(r.created_at), updatedAt: ms(r.updated_at),
      })),
      parcels: parcelRows.map((r) => ({
        id: r.id, reference: r.reference, orderId: r.order_id, sellerOrderId: r.seller_order_id,
        storeId: r.store_id, storeName: r.store_name, pickup: jsonVal(r.pickup) as Parcel["pickup"],
        destination: jsonVal(r.destination) as Parcel["destination"], state: r.state, missionId: r.mission_id,
        description: r.description, weightGrams: r.weight_grams, instructions: r.instructions ?? "",
        createdAt: ms(r.created_at), updatedAt: ms(r.updated_at),
      })),
      missions: missions.rows.map((r) => ({
        id: r.id, reference: r.reference, type: r.type, state: r.state, driverId: r.driver_id,
        parcelIds: parcelRows.filter((p) => p.mission_id === r.id).sort((a, b) => a.reference.localeCompare(b.reference)).map((p) => p.id),
        pickup: jsonVal(r.pickup) as Mission["pickup"],
        destination: jsonVal(r.destination) as Mission["destination"],
        zone: r.zone, priority: r.priority as 0 | 1 | 2, createdAt: ms(r.created_at), dueAt: nullableMs(r.due_at),
        assignedAt: nullableMs(r.assigned_at), acceptedAt: nullableMs(r.accepted_at),
        collectedAt: nullableMs(r.collected_at), completedAt: nullableMs(r.completed_at),
        attempts: r.attempts, deliveryCodeHash: r.delivery_code_hash, history: historyByMission.get(r.id) ?? [],
      })),
      incidents: incidents.rows.map((r) => ({
        id: r.id, missionId: r.mission_id, parcelId: r.parcel_id, kind: r.kind, reason: r.reason,
        note: r.note, status: r.status, reportedBy: r.reported_by, at: ms(r.at),
        resolution: r.resolution_by ? { by: r.resolution_by, note: r.resolution_note ?? "", at: nullableMs(r.resolution_at) ?? ms(r.at) } : null,
      })),
      proofs: proofs.rows.map((r) => ({
        id: r.proof_key ?? String(r.id), missionId: r.mission_id, type: r.type,
        reference: r.reference, at: ms(r.at), capturedBy: r.captured_by,
      })),
      events: events.rows.map((r) => ({ id: r.event_key, at: ms(r.at), actor: r.actor, action: r.action, subject: r.subject, detail: r.detail })),
    };
  }

  save(snapshot: DeliverySnapshot): Promise<void> {
    const copy: DeliverySnapshot = {
      seq: snapshot.seq,
      drivers: [...snapshot.drivers],
      parcels: [...snapshot.parcels],
      missions: [...snapshot.missions],
      incidents: [...snapshot.incidents],
      events: [...snapshot.events],
      proofs: [...snapshot.proofs],
    };
    const run = this.writes.then(() => this.write(copy));
    this.writes = run.catch(() => undefined);
    return run;
  }

  private async write(snapshot: DeliverySnapshot): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const d of snapshot.drivers) {
        await tx.query(
          `INSERT INTO drivers (id,account_id,name,phone,status,active,vehicle,capacity,zone_ids,verification,documents,created_at,updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)
           ON CONFLICT (id) DO UPDATE SET account_id=EXCLUDED.account_id,name=EXCLUDED.name,phone=EXCLUDED.phone,
             status=EXCLUDED.status,active=EXCLUDED.active,vehicle=EXCLUDED.vehicle,capacity=EXCLUDED.capacity,
             zone_ids=EXCLUDED.zone_ids,verification=EXCLUDED.verification,documents=EXCLUDED.documents,updated_at=EXCLUDED.updated_at`,
          [d.id, d.accountId, d.name, d.phone, d.status, d.active, d.vehicle, d.capacity, d.zoneIds,
            d.verification, JSON.stringify(d.documents), iso(d.createdAt), iso(d.updatedAt)],
        );
      }
      for (const p of snapshot.parcels) {
        await tx.query(
          `INSERT INTO parcels (id,reference,order_id,seller_order_id,store_id,store_name,pickup,destination,state,mission_id,description,weight_grams,instructions,created_at,updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT (id) DO UPDATE SET state=EXCLUDED.state,mission_id=EXCLUDED.mission_id,
             description=EXCLUDED.description,weight_grams=EXCLUDED.weight_grams,instructions=EXCLUDED.instructions,updated_at=EXCLUDED.updated_at`,
          [p.id, p.reference, p.orderId, p.sellerOrderId, p.storeId, p.storeName, JSON.stringify(p.pickup),
            JSON.stringify(p.destination), p.state, p.missionId, p.description, p.weightGrams, p.instructions,
            iso(p.createdAt), iso(p.updatedAt)],
        );
      }
      const ordered = [...snapshot.missions].sort((a, b) =>
        Number(ACTIVE_MISSION_STATES.includes(a.state)) - Number(ACTIVE_MISSION_STATES.includes(b.state)));
      for (const m of ordered) {
        await tx.query(
          `INSERT INTO missions (id,reference,type,state,driver_id,pickup,destination,zone,priority,created_at,due_at,assigned_at,accepted_at,collected_at,completed_at,attempts,delivery_code_hash)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           ON CONFLICT (id) DO UPDATE SET state=EXCLUDED.state,driver_id=EXCLUDED.driver_id,
             pickup=EXCLUDED.pickup,destination=EXCLUDED.destination,assigned_at=EXCLUDED.assigned_at,
             accepted_at=EXCLUDED.accepted_at,collected_at=EXCLUDED.collected_at,
             completed_at=EXCLUDED.completed_at,attempts=EXCLUDED.attempts`,
          [m.id, m.reference, m.type, m.state, m.driverId, JSON.stringify(m.pickup), JSON.stringify(m.destination),
            m.zone, m.priority, iso(m.createdAt), m.dueAt === null ? null : iso(m.dueAt),
            m.assignedAt === null ? null : iso(m.assignedAt), m.acceptedAt === null ? null : iso(m.acceptedAt),
            m.collectedAt === null ? null : iso(m.collectedAt), m.completedAt === null ? null : iso(m.completedAt),
            m.attempts, m.deliveryCodeHash],
        );
      }
      for (const m of snapshot.missions) {
        for (let i = 0; i < m.history.length; i++) {
          const e = m.history[i]!;
          await tx.query(
            `INSERT INTO mission_events (mission_id,event,from_state,to_state,actor,note,at,event_key)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (event_key) DO NOTHING`,
            [m.id, e.event, e.from, e.to, e.actor, e.note, iso(e.at), `${m.id}:${i}:${e.event}:${e.at}`],
          );
        }
      }
      for (const i of snapshot.incidents) {
        await tx.query(
          `INSERT INTO incidents (id,mission_id,parcel_id,kind,reason,note,status,reported_by,at,resolution_by,resolution_note,resolution_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status,resolution_by=EXCLUDED.resolution_by,
             resolution_note=EXCLUDED.resolution_note,resolution_at=EXCLUDED.resolution_at`,
          [i.id, i.missionId, i.parcelId, i.kind, i.reason, i.note, i.status, i.reportedBy, iso(i.at),
            i.resolution?.by ?? null, i.resolution?.note ?? null, i.resolution ? iso(i.resolution.at) : null],
        );
      }
      for (const p of snapshot.proofs) {
        await tx.query(
          `INSERT INTO delivery_proofs (mission_id,type,reference,at,captured_by,proof_key)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (proof_key) DO NOTHING`,
          [p.missionId, p.type, p.reference, iso(p.at), p.capturedBy, p.id],
        );
      }
      for (const e of snapshot.events) {
        await tx.query(
          `INSERT INTO delivery_events (event_key,at,actor,action,subject,detail)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_key) DO NOTHING`,
          [e.id, iso(e.at), e.actor, e.action, e.subject, e.detail],
        );
      }
    });
  }
}
