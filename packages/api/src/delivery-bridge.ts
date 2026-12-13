import type { DeliveryService, Location, MissionState } from "@nakul/delivery";
import type { Proof, SellerOrderEvent, SellerOrderState } from "@nakul/domain";
import type { Marketplace, User } from "@nakul/marketplace";

/**
 * Pont explicite entre le module de livraison (@nakul/delivery, missions) et l'état commercial des commandes
 * vendeur (@nakul/domain, la seule source d'autorité sur `SellerOrder.state`).
 *
 * Le pont ne fait aucune transition inventée : il rejoue la même séquence que le transporteur réel, via
 * `Marketplace.carrierApply`. Une étape impossible (le vendeur n'a pas encore marqué le colis prêt, par exemple)
 * est ignorée — jamais forcée — et signalée à l'appelant.
 */

interface Step {
  event: SellerOrderEvent;
  actor: "CARRIER" | "SYSTEM";
  proofs: readonly Proof[];
}

/** Séquence linéaire colis : assignation → collecte → transit → en livraison → remise. */
const PATH: readonly Step[] = [
  { event: "ASSIGN_PICKUP", actor: "SYSTEM", proofs: [] },
  { event: "PICKUP_DONE", actor: "CARRIER", proofs: ["CARRIER_SCAN"] },
  { event: "ENTER_TRANSIT", actor: "CARRIER", proofs: [] },
  { event: "OUT_FOR_DELIVERY", actor: "CARRIER", proofs: [] },
  { event: "DELIVERY_CONFIRMED", actor: "CARRIER", proofs: ["DELIVERY_CODE"] },
];

/** Jusqu'où la commande vendeur doit avancer pour l'état de mission atteint. */
const TARGET: Partial<Record<MissionState, number>> = {
  UNASSIGNED: -1,
  ASSIGNED: 0,
  ACCEPTED: 0,
  AT_PICKUP: 0,
  COLLECTED: 1,
  OUT_FOR_DELIVERY: 3,
  COMPLETED: 4,
};

export interface BridgeOutcome {
  sellerOrderId: string;
  applied: SellerOrderState[];
  blocked: string | null;
}

/**
 * Enregistre le colis logistique correspondant à une sous-commande vendeur devenue « Prête à être collectée ».
 * Sans cette étape, la commande reste bloquée dans l'univers commercial et n'apparaît jamais dans la liste des
 * colis éligibles à une mission (`DeliveryService`).
 *
 * Idempotent : un colis déjà enregistré pour cette sous-commande n'est jamais dupliqué. Ne lève jamais : retourne
 * `null` si le profil boutique ou l'adresse de destination ne permettent pas encore de construire le colis (le
 * vendeur peut compléter son adresse de retrait puis relancer, ou l'opérateur enregistrer le colis à la main).
 */
export function registerParcelForReadyOrder(
  market: Marketplace,
  delivery: DeliveryService,
  user: User,
  sellerOrderId: string,
): string | null {
  if (delivery.listParcels({ sellerOrderId }).length > 0) return null;
  const view = market.sellerOrder(user, sellerOrderId);
  if (!view.ok || view.value.ship === null) return null;
  const profile = market.sellerProfile(user);
  if (!profile.ok) return null;
  const store = profile.value.store;
  const dest = view.value.ship;
  // Le point de collecte est la boutique : son adresse de retrait (`store.address`), son téléphone de contact.
  const pickup: Location = {
    label: store.name,
    city: store.city,
    line: store.address.trim() || store.name,
    contactName: store.name,
    phone: store.phone.trim() || dest.phone,
    instructions: store.pickupNote,
    point: null,
  };
  const destination: Location = {
    label: dest.fullName,
    city: dest.city,
    line: dest.line,
    contactName: dest.fullName,
    phone: dest.phone,
    instructions: "",
    point: null,
  };
  const r = delivery.registerParcel({
    orderId: view.value.orderId,
    sellerOrderId,
    storeId: store.id,
    storeName: store.name,
    pickup,
    destination,
  });
  return r.ok ? r.value.id : null;
}

async function applySteps(market: Marketplace, sellerOrderId: string, upto: number): Promise<BridgeOutcome> {
  const applied: SellerOrderState[] = [];
  for (let i = 0; i <= upto; i++) {
    const step = PATH[i]!;
    const r = await market.carrierApply(sellerOrderId, step.event, step.actor, step.proofs);
    if (r.ok) {
      applied.push(r.value.state);
      continue;
    }
    // Transition en avance ou hors séquence (ex. mauvais état de départ) : ignorée, jamais forcée.
    if (r.code !== "INVALID_STATE") return { sellerOrderId, applied, blocked: r.message };
  }
  return { sellerOrderId, applied, blocked: null };
}

/**
 * Rejoue l'état d'une mission sur les commandes vendeur de ses colis. À appeler après chaque mutation d'état
 * (affectation, collecte, départ, remise, échec, annulation). Idempotent : rejouer la même mission ne produit pas
 * de transition supplémentaire.
 */
export async function syncMission(market: Marketplace, delivery: DeliveryService, missionId: string): Promise<BridgeOutcome[]> {
  const mission = delivery.getMission(missionId);
  if (!mission) return [];
  const sellerOrderIds = [...new Set(mission.parcelIds.flatMap((id) => {
    const p = delivery.getParcel(id);
    return p ? [p.sellerOrderId] : [];
  }))];

  if (mission.state === "FAILED") {
    const outcomes: BridgeOutcome[] = [];
    for (const sid of sellerOrderIds) {
      const first = await applySteps(market, sid, 3);
      const failed = await market.carrierApply(sid, "DELIVERY_FAILED", "CARRIER", ["REASON"]);
      const returned = failed.ok ? await market.carrierApply(sid, "RETURN_TO_SELLER", "SYSTEM", []) : failed;
      if (failed.ok) first.applied.push(failed.value.state);
      if (returned.ok) first.applied.push(returned.value.state);
      first.blocked = returned.ok ? first.blocked : returned.message;
      outcomes.push(first);
    }
    return outcomes;
  }

  const target = TARGET[mission.state];
  if (target === undefined || target < 0) return [];
  const outcomes: BridgeOutcome[] = [];
  for (const sid of sellerOrderIds) outcomes.push(await applySteps(market, sid, target));
  return outcomes;
}
