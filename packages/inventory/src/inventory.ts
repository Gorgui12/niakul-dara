/**
 * Stock et réservations (Blueprint, Partie 2 §3.1 et Partie 1 §7.5).
 * Invariant central : 0 ≤ réservé ≤ en main ; jamais de survente.
 * Implémentation en mémoire (comportement de référence). En base, la réservation devra être
 * un UPDATE conditionnel atomique (… WHERE on_hand - reserved >= :qty) ou un verrou de ligne.
 *
 * Cycle d'une réservation : HELD → CONFIRMED (paiement) → COMMITTED (colis collecté, stock décrémenté)
 *                           HELD/CONFIRMED → RELEASED (expiration, refus, annulation)
 */

export type ReservationStatus = "HELD" | "CONFIRMED" | "COMMITTED" | "RELEASED";

export interface Reservation {
  readonly id: string;
  readonly variantId: string;
  readonly quantity: number;
  status: ReservationStatus;
}

export class InventoryError extends Error {
  constructor(
    readonly code: "INSUFFICIENT_STOCK" | "INVALID_QUANTITY" | "UNKNOWN_VARIANT" | "UNKNOWN_RESERVATION" | "INVALID_STATE",
    message: string,
  ) {
    super(message);
    this.name = "InventoryError";
  }
}

interface StockLine {
  onHand: number;
  reserved: number;
}

function assertQuantity(q: number): void {
  if (!Number.isInteger(q) || q <= 0) throw new InventoryError("INVALID_QUANTITY", `Quantité invalide : ${q}`);
}

export class Inventory {
  private readonly stock = new Map<string, StockLine>();
  private readonly reservations = new Map<string, Reservation>();

  setOnHand(variantId: string, onHand: number): void {
    if (!Number.isInteger(onHand) || onHand < 0) throw new InventoryError("INVALID_QUANTITY", `Stock invalide : ${onHand}`);
    const line = this.stock.get(variantId) ?? { onHand: 0, reserved: 0 };
    if (onHand < line.reserved) {
      throw new InventoryError("INSUFFICIENT_STOCK", "Impossible de descendre sous la quantité réservée");
    }
    line.onHand = onHand;
    this.stock.set(variantId, line);
  }

  restoreLine(variantId: string, onHand: number, reserved: number): void {
    if (!Number.isInteger(onHand) || !Number.isInteger(reserved) || onHand < 0 || reserved < 0 || reserved > onHand) {
      throw new InventoryError("INVALID_QUANTITY", `Stock invalide : ${onHand}/${reserved}`);
    }
    this.stock.set(variantId, { onHand, reserved });
  }

  restoreReservation(r: Reservation): void {
    if (!this.stock.has(r.variantId)) this.stock.set(r.variantId, { onHand: 0, reserved: 0 });
    this.reservations.set(r.id, { ...r });
  }

  available(variantId: string): number {
    const line = this.stock.get(variantId);
    return line ? line.onHand - line.reserved : 0;
  }

  onHand(variantId: string): number {
    return this.stock.get(variantId)?.onHand ?? 0;
  }

  /** Réserve du stock. Idempotent par `reservationId` : rejouer ne réserve pas deux fois. */
  reserve(reservationId: string, variantId: string, quantity: number): Reservation {
    const existing = this.reservations.get(reservationId);
    if (existing) return existing;
    assertQuantity(quantity);
    const line = this.stock.get(variantId);
    if (!line) throw new InventoryError("UNKNOWN_VARIANT", `Variante inconnue : ${variantId}`);
    if (line.onHand - line.reserved < quantity) {
      throw new InventoryError(
        "INSUFFICIENT_STOCK",
        `Stock insuffisant pour ${variantId} : demandé ${quantity}, disponible ${line.onHand - line.reserved}`,
      );
    }
    line.reserved += quantity;
    const reservation: Reservation = { id: reservationId, variantId, quantity, status: "HELD" };
    this.reservations.set(reservationId, reservation);
    return reservation;
  }

  /** Paiement confirmé : la réservation devient ferme. */
  confirm(reservationId: string): Reservation {
    const r = this.get(reservationId);
    if (r.status === "CONFIRMED") return r;
    if (r.status !== "HELD") throw new InventoryError("INVALID_STATE", `Confirmation impossible depuis ${r.status}`);
    r.status = "CONFIRMED";
    return r;
  }

  /** Colis collecté : décrémente définitivement le stock en main. */
  commit(reservationId: string): Reservation {
    const r = this.get(reservationId);
    if (r.status === "COMMITTED") return r;
    if (r.status !== "CONFIRMED") throw new InventoryError("INVALID_STATE", `Validation impossible depuis ${r.status}`);
    const line = this.stock.get(r.variantId)!;
    line.onHand -= r.quantity;
    line.reserved -= r.quantity;
    r.status = "COMMITTED";
    return r;
  }

  /** Expiration, refus vendeur, annulation : libère le stock réservé. Sans effet si déjà libéré. */
  release(reservationId: string): Reservation {
    const r = this.get(reservationId);
    if (r.status === "RELEASED") return r;
    if (r.status === "COMMITTED") throw new InventoryError("INVALID_STATE", "Réservation déjà validée : utiliser un retour de stock");
    this.stock.get(r.variantId)!.reserved -= r.quantity;
    r.status = "RELEASED";
    return r;
  }

  private get(id: string): Reservation {
    const r = this.reservations.get(id);
    if (!r) throw new InventoryError("UNKNOWN_RESERVATION", `Réservation inconnue : ${id}`);
    return r;
  }
}
