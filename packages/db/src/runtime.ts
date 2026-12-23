import type { DisputeConfig, ReturnConfig } from "@nakul/aftersales";
import type { CarrierProvider, ShipmentServiceOptions } from "@nakul/fulfillment";
import type { OpsConfig } from "@nakul/operations";
import { PgOperationsCenter } from "./pg-operations.js";
import type { PaymentProvider } from "@nakul/payments";
import { migrate } from "./migrate.js";
import { createPgDatabase, type PgDatabaseOptions } from "./pg-database.js";
import { PgLedger } from "./pg-ledger.js";
import { PgLedgerPort } from "./pg-ledger-port.js";
import { PgOrderRepository } from "./pg-orders.js";
import { PgPaymentPort } from "./pg-payment-port.js";
import { PgPaymentService } from "./pg-payments.js";
import { PgMarketplaceRepository } from "./pg-marketplace.js";
import { createPostgresServices } from "./persistence.js";

export interface OpenPostgresInput {
  url: string;
  provider: PaymentProvider;
  carrier: CarrierProvider;
  returns: ReturnConfig;
  disputes: DisputeConfig;
  ops?: OpsConfig;
  shipment?: ShipmentServiceOptions;
  now?: () => number;
  pool?: PgDatabaseOptions;
  /**
   * Applique les migrations à l'ouverture. Déconseillé en serverless (chaque instance tenterait la migration) :
   * préférer `pnpm db:migrate` en CI/manuel.
   */
  migrate?: boolean;
}

export interface OpenPostgresCoreInput {
  url: string;
  provider: PaymentProvider;
  pool?: PgDatabaseOptions;
  now?: () => number;
  ops?: OpsConfig;
}

/**
 * Ouvre PostgreSQL et compose le noyau de la verticale boutique (ledger, paiements, commandes)
 * ainsi que le centre d'opérations. Utile à l'API tant que logistique, retours et litiges restent
 * en mémoire : évite d'instancier des services non branchés côté HTTP.
 */
export async function openPostgresCore(input: OpenPostgresCoreInput) {
  const db = createPgDatabase(input.url, input.pool);
  try {
    const ledger = new PgLedger(db);
    const payments = new PgPaymentService(db, ledger, input.provider);
    return {
      db,
      ledger,
      payments,
      orders: new PgOrderRepository(db),
      marketplace: new PgMarketplaceRepository(db),
      ledgerPort: new PgLedgerPort(ledger),
      paymentPort: new PgPaymentPort(payments),
      ops: new PgOperationsCenter(db, input.now ?? Date.now, input.ops),
      close: () => db.close(),
    };
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Ouvre une base PostgreSQL réelle et compose les services persistants. Point d'entrée unique pour la production.
 * `close()` ferme le pool ; à appeler à l'arrêt propre ou en fin de script.
 */
export async function openPostgres(input: OpenPostgresInput) {
  const db = createPgDatabase(input.url, input.pool);
  try {
    const applied = input.migrate ? await migrate(db) : [];
    const services = createPostgresServices({
      db,
      provider: input.provider,
      carrier: input.carrier,
      returns: input.returns,
      disputes: input.disputes,
      ...(input.ops ? { ops: input.ops } : {}),
      ...(input.shipment ? { shipment: input.shipment } : {}),
      ...(input.now ? { now: input.now } : {}),
    });
    return { db, services, applied, close: () => db.close() };
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}
