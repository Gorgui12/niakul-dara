export interface MarketplaceStorePort {
  loadAll(): Promise<{
    users: Array<{ id:string; email:string; name:string; role:string; staff_role:string|null; disabled:boolean; salt:string; hash:string }>;
    sessions: Array<{ token_hash:string; user_id:string; expires_at_ms:string }>;
    categories: Array<{ id:string; name:string; parent_id:string|null; sort_order:number; active:boolean; icon:string; attributes:unknown; capabilities:string[]; aliases:string[] }>;
    stores: Array<{ id:string; slug:string; owner_id:string; name:string; city:string; status:string; phone:string; description:string; address:string; pickup_note:string; created_at_ms:string; review_note:string|null }>;
    products: Array<{ id:string; slug:string; store_id:string; title:string; description:string; category_id:string; updated_at_ms:string; brand:string; attributes:unknown; price_minor:string; currency:string; published:boolean; moderation:string; moderation_note:string|null; dimensions_mm:unknown; sku:string; low_stock_at:number; images?: Array<{ url:string; alt:string; position:number }> }>;
    productImages?: Array<{ product_id:string; url:string; alt:string; position:number }>;
    stock: Array<{ product_id:string; on_hand:number; reserved:number }>;
    moves: Array<{ id:string; product_id:string; store_id:string; at_ms:string; kind:string; delta:number; on_hand_after:number; reason:string }>;
    storeEvents: Array<{ id:string; store_id:string; at_ms:string; actor:string; actor_name:string; kind:string; from_status:string; to_status:string; reason:string }>;
    modEvents: Array<{ id:string; product_id:string; at_ms:string; actor:string; actor_name:string; decision:string; note:string; from_state:string }>;
  }>;
  saveUser(u: { id:string; email:string; name:string; role:string; staffRole?:string; disabled:boolean; salt:string; hash:string }): Promise<void>;
  saveSession(tokenHash: string, userId: string, expiresAt: number): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteSessionsOfUser(userId: string): Promise<void>;
  saveCategory(c: { id:string; name:string; parentId:string|null; order:number; active:boolean; icon:string; attributes:unknown; capabilities:readonly string[]; aliases:readonly string[] }): Promise<void>;
  saveStore(s: { id:string; slug:string; ownerId:string; name:string; city:string; status:string; phone:string; description:string; address:string; pickupNote:string; createdAt:number; reviewNote:string|null }): Promise<void>;
  saveStoreEvent(e: { id:string; storeId:string; at:number; actor:string; actorName:string; kind:string; from:string; to:string; reason:string }): Promise<void>;
  saveProduct(p: { id:string; slug:string; storeId:string; title:string; description:string; categoryId:string; updatedAt:number; brand:string; attributes:unknown; priceMinor:number; currency:string; published:boolean; moderation:string; moderationNote:string|null; dimensionsMm:unknown; sku:string; lowStockAt:number; images?: Array<{ url:string; alt:string }> }): Promise<void>;
  saveStock(productId: string, onHand: number, reserved: number): Promise<void>;
  saveStockMove(m: { id:string; productId:string; storeId:string; at:number; kind:string; delta:number; onHandAfter:number; reason:string }): Promise<void>;
  saveModerationEvent(e: { id:string; productId:string; at:number; actor:string; actorName:string; decision:string; note:string; from:string }): Promise<void>;
}
