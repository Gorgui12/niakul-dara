import type { SqlDatabase } from "./pg-tx.js";

export interface MarketUserRow { id: string; email: string; name: string; role: string; staff_role: string | null; disabled: boolean; salt: string; hash: string }
export interface MarketSessionRow { token_hash: string; user_id: string; expires_at_ms: string }
export interface MarketCategoryRow { id: string; name: string; parent_id: string | null; sort_order: number; active: boolean; icon: string; attributes: unknown; capabilities: unknown; aliases: unknown }
export interface MarketStoreRow { id: string; slug: string; owner_id: string; name: string; city: string; status: string; phone: string; description: string; address: string; pickup_note: string; created_at_ms: string; review_note: string | null }
export interface MarketProductRow { id: string; slug: string; store_id: string; title: string; description: string; category_id: string; updated_at_ms: string; brand: string; attributes: unknown; price_minor: string; currency: string; published: boolean; moderation: string; moderation_note: string | null; dimensions_mm: unknown; sku: string; low_stock_at: number }
export interface MarketStockRow { product_id: string; on_hand: number; reserved: number }
export interface MarketStockMoveRow { id: string; product_id: string; store_id: string; at_ms: string; kind: string; delta: number; on_hand_after: number; reason: string }
export interface MarketStoreEventRow { id: string; store_id: string; at_ms: string; actor: string; actor_name: string; kind: string; from_status: string; to_status: string; reason: string }
export interface MarketModerationEventRow { id: string; product_id: string; at_ms: string; actor: string; actor_name: string; decision: string; note: string; from_state: string }
export interface MarketProductImageRow { product_id: string; url: string; alt: string; position: number }

function textArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v !== "string" || !v.startsWith("{") || !v.endsWith("}")) return [];
  const inner = v.slice(1, -1);
  if (!inner) return [];
  return inner.split(",").map((x) => x.trim().replace(/^"|"$/g, "").replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
}

function pgTextArray(xs: readonly string[]): string {
  return `{${xs.map((x) => `"${x.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

export class PgMarketplaceRepository {
  constructor(private readonly db: SqlDatabase) {}

    async loadAll() {
    const [users, sessions, categories, stores, products, stock, moves, storeEvents, modEvents, images] = await Promise.all([
      this.db.query<MarketUserRow>(`SELECT id,email,name,role,staff_role,disabled,salt,hash FROM marketplace_users`),
      this.db.query<MarketSessionRow>(`SELECT token_hash,user_id,round(extract(epoch from expires_at)*1000)::bigint::text AS expires_at_ms FROM marketplace_sessions WHERE expires_at > now()`),
      this.db.query<MarketCategoryRow>(`SELECT id,name,parent_id,sort_order,active,icon,attributes,capabilities,aliases FROM marketplace_categories ORDER BY sort_order ASC, id ASC`),
      this.db.query<MarketStoreRow>(`SELECT id,slug,owner_id,name,city,status,phone,description,address,pickup_note,round(extract(epoch from created_at)*1000)::bigint::text AS created_at_ms,review_note FROM marketplace_stores`),
      this.db.query<MarketProductRow>(`SELECT id,slug,store_id,title,description,category_id,round(extract(epoch from updated_at)*1000)::bigint::text AS updated_at_ms,brand,attributes,price_minor::text,currency,published,moderation,moderation_note,dimensions_mm,sku,low_stock_at FROM marketplace_products`),
      this.db.query<MarketStockRow>(`SELECT product_id,on_hand,reserved FROM marketplace_stock`),
      this.db.query<MarketStockMoveRow>(`SELECT id,product_id,store_id,round(extract(epoch from at)*1000)::bigint::text AS at_ms,kind,delta,on_hand_after,reason FROM marketplace_stock_moves ORDER BY at ASC, id ASC`),
      this.db.query<MarketStoreEventRow>(`SELECT id,store_id,round(extract(epoch from at)*1000)::bigint::text AS at_ms,actor,actor_name,kind,from_status,to_status,reason FROM marketplace_store_events ORDER BY at ASC, id ASC`),
      this.db.query<MarketModerationEventRow>(`SELECT id,product_id,round(extract(epoch from at)*1000)::bigint::text AS at_ms,actor,actor_name,decision,note,from_state FROM marketplace_moderation_events ORDER BY at ASC, id ASC`),
      this.db.query<MarketProductImageRow>(`SELECT product_id,url,alt,position FROM marketplace_product_images ORDER BY product_id ASC, position ASC`),
    ]);
    return {
      users: users.rows, sessions: sessions.rows,
      categories: categories.rows.map((r) => ({ ...r, capabilities: textArray(r.capabilities), aliases: textArray(r.aliases) })),
      stores: stores.rows, products: products.rows, stock: stock.rows, moves: moves.rows, storeEvents: storeEvents.rows, modEvents: modEvents.rows, productImages: images.rows,
    };
  }

  async saveUser(u: { id:string; email:string; name:string; role:string; staffRole?:string; disabled:boolean; salt:string; hash:string }): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_users (id,email,name,role,staff_role,disabled,salt,hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name,role=EXCLUDED.role,staff_role=EXCLUDED.staff_role,disabled=EXCLUDED.disabled,salt=EXCLUDED.salt,hash=EXCLUDED.hash`,
      [u.id,u.email,u.name,u.role,u.staffRole ?? null,u.disabled,u.salt,u.hash]);
  }

  async saveSession(tokenHash: string, userId: string, expiresAt: number): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,to_timestamp($3::double precision/1000))
      ON CONFLICT (token_hash) DO UPDATE SET user_id=EXCLUDED.user_id, expires_at=EXCLUDED.expires_at`, [tokenHash,userId,expiresAt]);
  }
  async deleteSession(tokenHash: string): Promise<void> { await this.db.query(`DELETE FROM marketplace_sessions WHERE token_hash=$1`, [tokenHash]); }
  async deleteSessionsOfUser(userId: string): Promise<void> { await this.db.query(`DELETE FROM marketplace_sessions WHERE user_id=$1`, [userId]); }

  async saveCategory(c: { id:string; name:string; parentId:string|null; order:number; active:boolean; icon:string; attributes:unknown; capabilities:readonly string[]; aliases:readonly string[] }): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_categories (id,name,parent_id,sort_order,active,icon,attributes,capabilities,aliases)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::text[],$9::text[])
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,parent_id=EXCLUDED.parent_id,sort_order=EXCLUDED.sort_order,active=EXCLUDED.active,icon=EXCLUDED.icon,attributes=EXCLUDED.attributes,capabilities=EXCLUDED.capabilities,aliases=EXCLUDED.aliases`,
      [c.id,c.name,c.parentId,c.order,c.active,c.icon,JSON.stringify(c.attributes ?? []),pgTextArray(c.capabilities),pgTextArray(c.aliases)]);
  }

  async saveStore(s: { id:string; slug:string; ownerId:string; name:string; city:string; status:string; phone:string; description:string; address:string; pickupNote:string; createdAt:number; reviewNote:string|null }): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_stores (id,slug,owner_id,name,city,status,phone,description,address,pickup_note,created_at,review_note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,to_timestamp($11::double precision/1000),$12)
      ON CONFLICT (id) DO UPDATE SET slug=EXCLUDED.slug,name=EXCLUDED.name,city=EXCLUDED.city,status=EXCLUDED.status,phone=EXCLUDED.phone,description=EXCLUDED.description,address=EXCLUDED.address,pickup_note=EXCLUDED.pickup_note,review_note=EXCLUDED.review_note`,
      [s.id,s.slug,s.ownerId,s.name,s.city,s.status,s.phone,s.description,s.address,s.pickupNote,s.createdAt,s.reviewNote]);
  }

  async saveStoreEvent(e: { id:string; storeId:string; at:number; actor:string; actorName:string; kind:string; from:string; to:string; reason:string }): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_store_events (id,store_id,at,actor,actor_name,kind,from_status,to_status,reason)
      VALUES ($1,$2,to_timestamp($3::double precision/1000),$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
      [e.id,e.storeId,e.at,e.actor,e.actorName,e.kind,e.from,e.to,e.reason]);
  }

    async saveProduct(p: { id:string; slug:string; storeId:string; title:string; description:string; categoryId:string; updatedAt:number; brand:string; attributes:unknown; priceMinor:number; currency:string; published:boolean; moderation:string; moderationNote:string|null; dimensionsMm:unknown; sku:string; lowStockAt:number; images?: Array<{ url:string; alt:string }> }): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query(`INSERT INTO marketplace_products (id,slug,store_id,title,description,category_id,updated_at,brand,attributes,price_minor,currency,published,moderation,moderation_note,dimensions_mm,sku,low_stock_at)
        VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7::double precision/1000),$8,$9::jsonb,$10,$11,$12,$13,$14,$15::jsonb,$16,$17)
        ON CONFLICT (id) DO UPDATE SET slug=EXCLUDED.slug,title=EXCLUDED.title,description=EXCLUDED.description,category_id=EXCLUDED.category_id,updated_at=EXCLUDED.updated_at,brand=EXCLUDED.brand,attributes=EXCLUDED.attributes,price_minor=EXCLUDED.price_minor,currency=EXCLUDED.currency,published=EXCLUDED.published,moderation=EXCLUDED.moderation,moderation_note=EXCLUDED.moderation_note,dimensions_mm=EXCLUDED.dimensions_mm,sku=EXCLUDED.sku,low_stock_at=EXCLUDED.low_stock_at`,
        [p.id,p.slug,p.storeId,p.title,p.description,p.categoryId,p.updatedAt,p.brand,JSON.stringify(p.attributes ?? {}),p.priceMinor,p.currency,p.published,p.moderation,p.moderationNote,p.dimensionsMm==null?null:JSON.stringify(p.dimensionsMm),p.sku,p.lowStockAt]);
      if (p.images) {
        await tx.query(`DELETE FROM marketplace_product_images WHERE product_id=$1`, [p.id]);
        for (let i = 0; i < p.images.length; i++) {
          const img = p.images[i]!;
          await tx.query(`INSERT INTO marketplace_product_images (product_id,position,url,alt) VALUES ($1,$2,$3,$4) ON CONFLICT (product_id, position) DO UPDATE SET url=EXCLUDED.url, alt=EXCLUDED.alt`, [p.id, i, img.url, img.alt ?? ""]);
        }
      }
    });
  }

  async saveStock(productId: string, onHand: number, reserved: number): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_stock (product_id,on_hand,reserved) VALUES ($1,$2,$3)
      ON CONFLICT (product_id) DO UPDATE SET on_hand=EXCLUDED.on_hand, reserved=EXCLUDED.reserved`, [productId,onHand,reserved]);
  }

  async saveStockMove(m: { id:string; productId:string; storeId:string; at:number; kind:string; delta:number; onHandAfter:number; reason:string }): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_stock_moves (id,product_id,store_id,at,kind,delta,on_hand_after,reason)
      VALUES ($1,$2,$3,to_timestamp($4::double precision/1000),$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
      [m.id,m.productId,m.storeId,m.at,m.kind,m.delta,m.onHandAfter,m.reason]);
  }

  async saveModerationEvent(e: { id:string; productId:string; at:number; actor:string; actorName:string; decision:string; note:string; from:string }): Promise<void> {
    await this.db.query(`INSERT INTO marketplace_moderation_events (id,product_id,at,actor,actor_name,decision,note,from_state)
      VALUES ($1,$2,to_timestamp($3::double precision/1000),$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
      [e.id,e.productId,e.at,e.actor,e.actorName,e.decision,e.note,e.from]);
  }
}
