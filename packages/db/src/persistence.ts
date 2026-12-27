import type { DisputeConfig, ReturnConfig } from "@nakul/aftersales";
import type { CarrierProvider, ShipmentServiceOptions } from "@nakul/fulfillment";
import type { OpsConfig } from "@nakul/operations";
import type { PaymentProvider } from "@nakul/payments";
import { PgAuditLog, PgPayoutGate, PgRefundRegistry } from "./pg-aftersales.js";
import { PgDeliveryStore } from "./pg-delivery-store.js";
import { PgDisputeService } from "./pg-disputes.js";
import { PgShipmentService } from "./pg-fulfillment.js";
import { PgLedger } from "./pg-ledger.js";
import { PgLedgerPort } from "./pg-ledger-port.js";
import { PgOperationsCenter } from "./pg-operations.js";
import { PgOrderRepository } from "./pg-orders.js";
import { PgPaymentPort } from "./pg-payment-port.js";
import { PgPaymentService } from "./pg-payments.js";
import { PgReturnService } from "./pg-returns.js";
import type { SqlDatabase } from "./pg-tx.js";

export interface PostgresServicesInput {
  db: SqlDatabase;
  provider: PaymentProvider;
  carrier: CarrierProvider;
  returns: ReturnConfig;
  disputes: DisputeConfig;
  ops?: OpsConfig;
  shipment?: ShipmentServiceOptions;
  now?: () => number;
}

/**
 * Compose les services persistants sur UNE base. Les services partagent le même ledger, le même verrou de
 * reversement et le même registre de remboursements : aucune règle n'est dupliquée entre eux.
 */
export function createPostgresServices(input: PostgresServicesInput) {
  const now = input.now ?? Date.now;
  const ledger = new PgLedger(input.db);
  const audit = new PgAuditLog(input.db);
  const refunds = new PgRefundRegistry(input.db);
  const gate = new PgPayoutGate(input.db);
  const payments = new PgPaymentService(input.db, ledger, input.provider);
  return {
    ledger,
    audit,
    refunds,
    gate,
    orders: new PgOrderRepository(input.db),
    payments,
    // Ports asynchrones (frontière `FinanceService`) consommés par le `Marketplace` lors de la bascule.
    ledgerPort: new PgLedgerPort(ledger),
    paymentPort: new PgPaymentPort(payments),
    shipments: new PgShipmentService(input.db, input.carrier, input.shipment),
    returns: new PgReturnService(input.db, ledger, gate, refunds, input.returns, now),
    disputes: new PgDisputeService(input.db, ledger, gate, refunds, input.disputes, now),
    ops: new PgOperationsCenter(input.db, now, input.ops),
    delivery: new PgDeliveryStore(input.db),
  };
}
