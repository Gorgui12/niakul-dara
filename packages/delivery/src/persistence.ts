import type { LogisticsEvent } from "./delivery.js";
import type { DeliveryProof, Driver, Incident, Mission, Parcel } from "./model.js";

export interface DeliveryProofRecord extends DeliveryProof {
  id: string;
  missionId: string;
}

/** État complet du service logistique, suffisant pour recharger le moteur en mémoire au démarrage. */
export interface DeliverySnapshot {
  seq: number;
  drivers: Driver[];
  parcels: Parcel[];
  missions: Mission[];
  incidents: Incident[];
  events: LogisticsEvent[];
  proofs: DeliveryProofRecord[];
}

/**
 * Port de persistance du dernier kilomètre. Le moteur reste synchrone et décide de toutes les règles ;
 * les écritures sont mises en file puis attendues à la frontière HTTP (`flush`) avant de répondre.
 */
export interface DeliveryStorePort {
  load(): Promise<DeliverySnapshot>;
  save(snapshot: DeliverySnapshot): Promise<void>;
}
