import { withTransaction, type Db, type SqlDatabase } from "./pg-tx.js";

/** Adresse de livraison figée au moment de la commande. */
export interface OrderAddressRecord {
  fullName: string;
  phone: string;
  city: string;
  line: string;
}

export interface OrderRecord {
  id: string;
  buyerId: string;
  address: OrderAddressRecord;
  totalMinor: number;
  currency: string;
  paymentId: string;
  sellerOrderIds: string[];
  createdAt: number;
}

export interface SellerOrderLineRecord {
  productId: string;
  title: string;
  quantity: number;
  unitMinor: number;
}

export interface SellerOrderHistoryRecord {
  state: string;
  at: number;
  actor: string;
  note?: string;
}

export interface SellerOrderRecord {
  id: string;
  orderId: string;
  /** Boutique/seller propriétaire de la sous-commande. */
  storeId: string;
  state: string;
  lines: SellerOrderLineRecord[];
  subtotalMinor: number;
  deliveryMinor: number;
  reservationIds: string[];
  settled: boolean;
  history: SellerOrderHistoryRecord[];
}

interface OrderDbRow {
  id: string;
  buyer_id: string;
  address: OrderAddressRecord;
  total: string;
  currency: string;
  payment_id: string;
  seller_order_ids: string[];
  created_ms: string;
}

interface SellerOrderDbRow {
  id: string;
  seller_id: string;
  order_id: string;
  state: string;
  lines: SellerOrderLineRecord[];
  subtotal: string;
  delivery: string;
  reservation_ids: string[];
  settled: boolean;
  history: SellerOrderHistoryRecord[];
}

const ORDER_COLS = `id, buyer_id, address, total::text, trim(currency) AS currency, payment_id, seller_order_ids,
  round(extract(epoch from created_at) * 1000)::bigint::text AS created_ms`;
const SELLER_ORDER_COLS = `id, seller_id, order_id, state, lines, subtotal::text, delivery::text, reservation_ids, settled, history`;

function toOrder(r: OrderDbRow): OrderRecord {
  return {
    id: r.id,
    buyerId: r.buyer_id,
    address: r.address,
    totalMinor: Number(r.total),
    currency: r.currency.trim(),
    paymentId: r.payment_id,
    sellerOrderIds: r.seller_order_ids,
    createdAt: Number(r.created_ms),
  };
}

function toSellerOrder(r: SellerOrderDbRow): SellerOrderRecord {
  return {
    id: r.id,
    orderId: r.order_id,
    storeId: r.seller_id,
    state: r.state,
    lines: r.lines,
    subtotalMinor: Number(r.subtotal),
    deliveryMinor: Number(r.delivery),
    reservationIds: r.reservation_ids,
    settled: r.settled,
    history: r.history,
  };
}

function currencyCode(input: string): string {
  const currency = input.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`Devise invalide (code ISO 4217 à 3 lettres requis) : ${input}`);
  return currency;
}

/**
 * Noyau boutique persistant : commandes, sous-commandes vendeur et leur historique.
 * Idempotent par identifiant (upsert) : rejouer une écriture ne crée jamais de doublon.
 */
export class PgOrderRepository {
  constructor(private readonly db: SqlDatabase) {}

  async saveOrderIn(tx: Db, o: OrderRecord): Promise<void> {
    await tx.query(
      `INSERT INTO orders (id, buyer_id, address, total, currency, payment_id, seller_order_ids, created_at)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,to_timestamp($8::double precision / 1000))
       ON CONFLICT (id) DO UPDATE SET buyer_id = EXCLUDED.buyer_id, address = EXCLUDED.address, total = EXCLUDED.total,
         currency = EXCLUDED.currency, payment_id = EXCLUDED.payment_id, seller_order_ids = EXCLUDED.seller_order_ids`,
      [o.id, o.buyerId, JSON.stringify(o.address), o.totalMinor, currencyCode(o.currency), o.paymentId, o.sellerOrderIds, o.createdAt],
    );
  }

  async saveOrder(o: OrderRecord): Promise<void> {
    await withTransaction(this.db, (tx) => this.saveOrderIn(tx, o));
  }

  async saveSellerOrderIn(tx: Db, so: SellerOrderRecord): Promise<void> {
    const updatedAt = so.history.at(-1)?.at ?? 0;
    await tx.query(
      `INSERT INTO seller_orders (id, seller_id, order_id, state, lines, subtotal, delivery, reservation_ids, settled, history, updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10::jsonb,to_timestamp($11::double precision / 1000))
       ON CONFLICT (id) DO UPDATE SET seller_id = EXCLUDED.seller_id, order_id = EXCLUDED.order_id, state = EXCLUDED.state,
         lines = EXCLUDED.lines, subtotal = EXCLUDED.subtotal, delivery = EXCLUDED.delivery,
         reservation_ids = EXCLUDED.reservation_ids, settled = EXCLUDED.settled, history = EXCLUDED.history,
         updated_at = EXCLUDED.updated_at`,
      [so.id, so.storeId, so.orderId, so.state, JSON.stringify(so.lines), so.subtotalMinor, so.deliveryMinor, so.reservationIds, so.settled, JSON.stringify(so.history), updatedAt],
    );
  }

  async saveSellerOrder(so: SellerOrderRecord): Promise<void> {
    await withTransaction(this.db, (tx) => this.saveSellerOrderIn(tx, so));
  }

  /** Enregistre une commande et toutes ses sous-commandes dans UNE transaction. */
  async saveOrderGraph(o: OrderRecord, sellerOrders: readonly SellerOrderRecord[]): Promise<void> {
    await withTransaction(this.db, async (tx) => {
      await this.saveOrderIn(tx, o);
      for (const so of sellerOrders) await this.saveSellerOrderIn(tx, so);
    });
  }

  /** Charge toutes les commandes et sous-commandes (hydratation du cache de lecture au démarrage). */
  async loadAll(): Promise<{ orders: OrderRecord[]; sellerOrders: SellerOrderRecord[] }> {
    const orders = await this.db.query<OrderDbRow>(`SELECT ${ORDER_COLS} FROM orders ORDER BY created_at DESC, id`);
    const sellerOrders = await this.db.query<SellerOrderDbRow>(`SELECT ${SELLER_ORDER_COLS} FROM seller_orders ORDER BY id`);
    return { orders: orders.rows.map(toOrder), sellerOrders: sellerOrders.rows.map(toSellerOrder) };
  }

  async getOrder(id: string): Promise<OrderRecord | undefined> {
    const r = await this.db.query<OrderDbRow>(`SELECT ${ORDER_COLS} FROM orders WHERE id = $1`, [id]);
    const row = r.rows[0];
    return row ? toOrder(row) : undefined;
  }

  async getSellerOrder(id: string): Promise<SellerOrderRecord | undefined> {
    const r = await this.db.query<SellerOrderDbRow>(`SELECT ${SELLER_ORDER_COLS} FROM seller_orders WHERE id = $1`, [id]);
    const row = r.rows[0];
    return row ? toSellerOrder(row) : undefined;
  }

  async listOrdersByBuyer(buyerId: string): Promise<OrderRecord[]> {
    const r = await this.db.query<OrderDbRow>(`SELECT ${ORDER_COLS} FROM orders WHERE buyer_id = $1 ORDER BY created_at DESC, id`, [buyerId]);
    return r.rows.map(toOrder);
  }

  async listSellerOrdersByOrder(orderId: string): Promise<SellerOrderRecord[]> {
    const r = await this.db.query<SellerOrderDbRow>(`SELECT ${SELLER_ORDER_COLS} FROM seller_orders WHERE order_id = $1 ORDER BY id`, [orderId]);
    return r.rows.map(toSellerOrder);
  }

  async listSellerOrdersByStore(storeId: string): Promise<SellerOrderRecord[]> {
    const r = await this.db.query<SellerOrderDbRow>(`SELECT ${SELLER_ORDER_COLS} FROM seller_orders WHERE seller_id = $1 ORDER BY updated_at DESC, id`, [storeId]);
    return r.rows.map(toSellerOrder);
  }

  /** Dernière date connue d'une sous-commande (pour l'ordonnancement/cache), en ms epoch. */
  async sellerOrderUpdatedAt(id: string): Promise<number | null> {
    const r = await this.db.query<{ ms: string | null }>(`SELECT round(extract(epoch from updated_at) * 1000)::bigint::text AS ms FROM seller_orders WHERE id = $1`, [id]);
    const ms = r.rows[0]?.ms;
    return ms === null || ms === undefined ? null : Number(ms);
  }
}
