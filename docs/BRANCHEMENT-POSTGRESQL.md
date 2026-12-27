# Branchement des services sur PostgreSQL — conception

> Objectif du jalon : `docs/MISE-EN-PRODUCTION.md` → « Services branchés sur PostgreSQL
> (paiements, expéditions, retours, litiges, cas) ». Le ledger, les paiements, les commandes,
> le noyau boutique et les cas/audit sont déjà câblés ; restent les expéditions, retours et
> litiges. Ce document décrit l'architecture cible, les écarts de schéma, le phasage et les
> risques, ainsi que l'état réel du câblage déjà effectué.

## 1. Résumé exécutif

| Sujet | Aujourd'hui | Cible |
|---|---|---|
| Ledger | `PgLedger` derrière `LedgerPort`; `Ledger` reste l'oracle de test et le cache de lecture | Une seule porte `LedgerPort` async |
| Paiements | `PgPaymentService` derrière `PaymentPort`; cache mémoire hydraté au démarrage | Adapters async : `PaymentRepository` + transactions SQL |
| Expéditions | `ShipmentService` sync, miroir d'état en mémoire | Table `shipments` + `carrier_events`, transition d'état transactionnelle |
| Retours | `ReturnService` sync, `Map` | Tables `returns`/`return_events` (déjà présentes) + transactions |
| Litiges | `DisputeService` sync, `Map` | Tables `disputes`/`dispute_evidence` (à compléter) + transactions |
| Cas | `PgOperationsCenter` derrière `OpsPort`; `OperationsCenter` reste l'oracle de test | Table `ops_cases` + journal d'audit persistant |

**Décision recommandée : ports & adapters (hexagonal) + unité de travail transactionnelle,
migration « strangler » service par service, parité de tests PGlite, activation par configuration.**

Ne pas tenter un « write-behind » (mutation mémoire puis flush base) : pour de l'argent, une
divergence au crash entre l'état mémoire et la base est inacceptable. Chaque commande doit écrire
l'état de l'agrégat **et** les écritures du ledger **et** l'audit dans **une seule transaction**.

## 2. Contrainte structurante : synchrone ↔ asynchrone

Les services métier sont **synchrones** (`Map`, retour immédiat). PostgreSQL impose une API
**asynchrone** et des transactions. Le point de friction principal n'est pas la base mais le
`Marketplace`, qui appelle `payments` et `ledger` de façon synchrone à de nombreux endroits
(`packages/marketplace/src/marketplace.ts` : `payments.get`, `payments.anomalies`,
`payments.ledger.post`, `payments.ledger.findByKey`, `payments.ledger.list`…).

Trois stratégies possibles :

| Option | Principe | Avantage | Inconvénient |
|---|---|---|---|
| **(A) Async de bout en bout** | Ports async, services async, `await` jusqu'aux routes | Cohérence forte, transactions réelles | Refactor large de `Marketplace` |
| (B) Write-behind | Mémoire = vérité, flush asynchrone | Peu de refactor | Perte d'écritures au crash, inacceptable pour l'argent |
| (C) Event-sourcing | Journal d'événements, état reconstruit | Audit naturel | Réécriture profonde, outillage, sur-ingénierie ici |

**Recommandation : (A), en migration strangler.** On isole d'abord une frontière asynchrone
(`FinanceService` / commandes) sans convertir tout `Marketplace` d'un coup, puis on bascule
service par service derrière un flag.

## 3. État des lieux du schéma (migrations 001→005)

Ce qui existe déjà dans `packages/db/migrations` :

- `001_ledger.sql` : `ledger_transactions`, `ledger_postings`, triggers d'équilibre/contre-passation, `forbid_mutation()`, vue `ledger_balances`.
- `002_payments.sql` : `payments`, `provider_events`, `seller_orders`, `seller_order_transitions`, `audit_log`.
- `003_aftersales_operations.sql` : `order_settlements`, `refund_allocations` (plafond par trigger), `payout_holds`, `returns`, `return_events`, `disputes`, `dispute_evidence`, `ops_cases`.
- `004_logistics.sql` : `drivers`, `parcels`, `missions`, `mission_events`, `incidents`, `delivery_proofs`.
- `005_finance.sql` : `currencies`, `commission_rules`, `commission_snapshots`, `settlement_batches`, `settlement_items`, `refund_plans`, `reconciliation_runs`, `reconciliation_items`.

Classes persistantes existantes (`packages/db/src`) : `PgLedger`, `PgAuditLog`,
`PgRefundRegistry`, `PgPayoutGate`, `PgOperationsCenter`. Le ledger, l'audit et les cas sont
câblés dans `packages/api/src/main.ts` ; le registre de remboursements et le verrou de reversement
restent à brancher avec retours/litiges.

### 3.1 Dépendance cachée : la source de vérité « commande » n'est pas persistée

Les tables `returns.order_id`, `disputes.order_id`, `refund_allocations.order_id`,
`order_settlements.order_id` portent des clés étrangères vers `order_settlements`.
Le noyau boutique (comptes, boutiques, produits, **commandes**, sous-commandes vendeur, stock)
est désormais persisté et `PgOrderRepository` hydrate les commandes au démarrage ; l'écriture de
`order_settlements` existe dans `PgRefundRegistry.saveSettlement` mais n'est pas encore câblée
aux règlements du `Marketplace`. Les cas n'ont pas de FK vers les commandes, leur branchement
est donc sûr.

**Conséquence de phasage :** avant de brancher retours/litiges, vérifier que chaque commande
référencée possède bien ses lignes `order_settlements`, sinon la base raconterait une histoire
sans règlement. Recommandation : compléter l'écriture transactionnelle de `order_settlements`
dans la phase paiements/commandes.

## 4. Architecture cible

```
                         ┌──────────────────────────────┐
  HTTP (routes/API) ───▶ │  Commandes applicatives        │  await, une transaction par commande
                         │  (payments, returns, disputes, │
                         │   shipments, cases)            │
                         └───────────────┬──────────────┘
                                         │ UnitOfWork (Pg)
             ┌───────────────────────────┼───────────────────────────────┐
             ▼                           ▼                               ▼
   ┌──────────────────┐        ┌──────────────────┐            ┌──────────────────┐
   │ Repositories SQL │        │ LedgerPort (async)│            │ AuditPort (async) │
   │ payments/ship/…  │        │  PgLedger         │            │  PgAuditLog       │
   └──────────────────┘        └──────────────────┘            └──────────────────┘
             │                           │                               │
             └───────────────────────────┴───────────────────────────────┘
                                         ▼
                                  PostgreSQL (PGlite en test)
```

Principes :

1. **Une commande = une transaction.** État de l'agrégat + postings ledger + audit + ingestion
   de cas sont validés ensemble (`BEGIN … COMMIT`) ou pas du tout.
2. **Les services deviennent des orchestrateurs async** qui reçoivent un `UnitOfWork` et des
   repositories. La logique pure (machines à états `@nakul/domain`, `payment.ts`) ne change pas.
3. **Le ledger en mémoire reste l'oracle de test** ; `PgLedger` implémente la même porte.
4. **Idempotence au niveau base** : clés uniques + `ON CONFLICT` + verrous consultatifs, pas
   seulement des `Set`/`Map` en mémoire (qui ne protègent pas entre instances).

### 4.1 Portes (interfaces) proposées

```ts
// @nakul/ledger
export interface LedgerPort {
  post(input: TransactionInput): Promise<{ transaction: StoredTx; created: boolean }>;
  reverse(txId: number, key: string, description: string): Promise<StoredTx>;
  balance(account: AccountCode, ownerId?: string, currency?: string): Promise<number>;
  balances(account: AccountCode, ownerId?: string): Promise<Map<string, number>>;
  isBalanced(): Promise<boolean>;
  findByKey(key: string): Promise<StoredTx | undefined>;
  list(): Promise<StoredTx[]>;
}
// Adaptateurs : MemoryLedger implements LedgerPort (wrap de l'actuel Ledger, méthodes async triviaux)
//               PgLedger     implements LedgerPort (transaction SQL)
```

```ts
// @nakul/db — unité de travail
export interface UnitOfWork {
  <T>(fn: (tx: Tx) => Promise<T>): Promise<T>; // BEGIN / COMMIT / ROLLBACK
}
```

Chaque repository expose des opérations atomiques prenant `tx` :

```ts
interface PaymentRepository {
  create(tx: Tx, p: Payment): Promise<void>;
  get(tx: Tx, id: string): Promise<Payment | undefined>;
  list(tx: Tx): Promise<Payment[]>;
  findByOrder(tx: Tx, orderId: string): Promise<Payment | undefined>;
  update(tx: Tx, p: Payment): Promise<void>;
  bindInitiation(tx: Tx, id: string, reference: string, url: string): Promise<void>;
  recordEvent(tx: Tx, provider: string, event: ProviderEvent): Promise<boolean>; // false = déjà vu
  addAnomaly(tx: Tx, a: Anomaly): Promise<void>;
  anomalies(tx: Tx): Promise<Anomaly[]>;
}
```

Idem pour `ShipmentRepository`, `ReturnRepository`, `DisputeRepository`, `CaseRepository`.

## 5. Correspondance schéma ↔ service et écarts à combler

Légende : ✅ table/colonne présente, ➕ à ajouter (migration `006_…sql`), ⚠️ incohérence à corriger.

### 5.1 Paiements — `PaymentService` (`packages/payments/src/service.ts`)

| Champ service | Schéma | État |
|---|---|---|
| `id, orderId, amount, currency, providerReference, status, capturedAmount, refundedAmount, expiresAt` | `payments` | ✅ |
| `providerPaymentUrl` | `payments.provider_payment_url` | ➕ |
| `lastSuccessSequence` | `payments.last_success_sequence` | ➕ |
| `deferred: ProviderEvent[]` | `provider_events.payload` (JSON) | ⚠️ ordre/typed parsing à formaliser |
| dédoublonnage `providerEventId` | `provider_events (provider, provider_event_id)` PK | ✅ |
| `anomalies()` | — | ➕ table `payment_anomalies` |

Points durs :
- `initiate` et `handleWebhook` deviennent async ; `Applied effects` doivent être appliqués à
  `Marketplace` **dans la même transaction** que la mise à jour du paiement et les postings ledger.
- `flagUnconfirmed` / `syncPending` / `expireIfDue` : idem, idempotence par clé stable
  (`poll:<ref>:succeeded`, `psp-capture:<id>`, `psp-refund:<event>`).
- `provider_events` doit aussi tracer la séquence et le type pour rejouer `deferred` proprement.

DDL indicatif :

```sql
ALTER TABLE payments
  ADD COLUMN provider_payment_url text,
  ADD COLUMN last_success_sequence int;
CREATE TABLE payment_anomalies (
  id text PRIMARY KEY, kind text NOT NULL, payment_id text REFERENCES payments(id),
  provider_event_id text, detail text NOT NULL, status text NOT NULL DEFAULT 'OPEN',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE provider_events
  ADD COLUMN type text, ADD COLUMN sequence int, ADD COLUMN amount bigint,
  ADD COLUMN currency char(3), ADD COLUMN occurred_at timestamptz, ADD COLUMN status text;
```

### 5.2 Expéditions — `ShipmentService` (`packages/fulfillment/src/shipment.ts`)

| Champ service | Schéma | État |
|---|---|---|
| `orderState` (miroir `SellerOrderState`) | `seller_orders.state` | ⚠️ CHECK incomplet (voir 5.6) |
| `id, sellerOrderId` | — | ➕ table `shipments` |
| `carrierId, trackingNumber` | — | ➕ `shipments.carrier_id`, `tracking_number UNIQUE` |
| `deliveryCodeHash, failedAttempts, maxAttempts` | — | ➕ colonnes |
| dédoublonnage `carrierEventId` | — | ➕ table `carrier_events` |
| `anomalies()` | — | ➕ table `shipment_anomalies` |
| `STATE_CHANGED` | `seller_order_transitions` | ✅ (mais actor/état à aligner) |

⚠️ **Deux sources de vérité** de l'état de la sous-commande coexistent aujourd'hui : la `Map`
`Marketplace.sellerOrders` et le miroir `ShipmentService.orderState`. Le webhook transporteur
(`packages/api/src/app.ts`) n'appelle même pas `shop.applyEffects` (contrairement aux paiements),
donc les transitions transporteur ne remontent pas à `Marketplace`. La cible doit désigner **une**
source : la ligne `seller_orders`, mise à jour dans la même transaction que l'événement
transporteur.

DDL indicatif :

```sql
CREATE TABLE shipments (
  id text PRIMARY KEY,
  seller_order_id text NOT NULL REFERENCES seller_orders(id),
  carrier_id text NOT NULL,
  tracking_number text NOT NULL UNIQUE,
  order_state text NOT NULL,
  delivery_code_hash text NOT NULL,
  failed_attempts int NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  max_attempts int NOT NULL DEFAULT 2 CHECK (max_attempts > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE carrier_events (
  carrier text NOT NULL, carrier_event_id text NOT NULL,
  tracking_number text NOT NULL, payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (carrier, carrier_event_id)
);
CREATE TABLE shipment_anomalies (
  id text PRIMARY KEY, kind text NOT NULL,
  shipment_id text REFERENCES shipments(id), carrier_event_id text NOT NULL,
  detail text NOT NULL, status text NOT NULL DEFAULT 'OPEN',
  created_at timestamptz NOT NULL DEFAULT now()
);
```

### 5.3 Retours — `ReturnService` (`packages/aftersales/src/returns.ts`)

| Champ service | Schéma | État |
|---|---|---|
| `id, orderId, state, reason, refundableMinor, refundMinor, requestedAt, stateChangedAt` | `returns` | ✅ |
| `history[]` | `return_events` | ✅ |
| `refundMinor <= refundableMinor`, remboursement dès `ACCEPTED` | CHECK + trigger `refund_cap` | ✅ |
| verrou de reversement | `payout_holds` | ✅ (`PgPayoutGate`) |
| plafond global par commande | `refund_allocations` | ✅ (`PgRefundRegistry`) |

Points durs :
- `startRefund` doit, dans **une** transaction : `allocate` (plafond) + `reserveRefund` (ledger) +
  mise à jour de l'état retour. Aujourd'hui trois effets séparés en mémoire.
- `confirmRefunded`, `escalate`, `closeUncontested` : lever/poser les verrous et transitions dans
  la même transaction.
- `settlements(orderId)` doit lire `order_settlements` (persisté) et non la `Map` marketplace.

### 5.4 Litiges — `DisputeService` (`packages/aftersales/src/disputes.ts`)

| Champ service | Schéma | État |
|---|---|---|
| `id, orderId, openedBy, claimedMinor, state, openedAt` | `disputes` | ✅ (`claimed`, `decided_at`…) |
| `evidence[]` | `dispute_evidence` | ✅ |
| `decision` (`outcome, refundMinor, by, approvedBy, at`) | `outcome, refund, decided_by, decider_role, approved_by, decided_at` | ✅ (sauf `at` pending) |
| `aiProposals[]` | — | ➕ table `dispute_ai_proposals` (l'IA propose, jamais ne décide) |
| `linkedReturnId` | — | ➕ `disputes.linked_return_id` |
| appel (`appealDecision`) | `appeal_outcome, appeal_refund, appeal_by` | ➕ `appeal_decided_at`, `appeal_approved_by` |
| `closedRefundMinor` | `refund` / `closed_at` | ✅ partiel |

L'IA reste exclue par `CHECK (decider_role IN ('AGENT','SENIOR','ADMIN'))` — on garde cette
garantie. Les propositions IA vont dans une table séparée, sans effet décisionnel.

### 5.5 Cas d'opérations — `OperationsCenter` (`packages/operations/src/cases.ts`)

| Champ service | Schéma (`ops_cases`) | État |
|---|---|---|
| `id, source, kind, detail, orderId, amountAtStakeMinor, severity, status, assignee, createdAt, dueAt, slaMs, escalationLevel` | colonnes homonymes | ✅ |
| `resolution { code, note, by, at, approvedBy }` | `resolution_code/note/resolved_by/approved_by` | ➕ `resolved_at` |
| `source` inclut `MANUAL` | CHECK `source` | ⚠️ `MANUAL` manquant dans le CHECK |
| journal d'audit | `audit_log` + `PgAuditLog` | ✅ (à câbler) |
| idempotence d'ingestion (`source:sourceId`) | `id` PRIMARY KEY | ✅ |

⚠️ `CaseSource` contient `"MANUAL"` et le support ingère des cas `MANUAL`, mais le CHECK de
`ops_cases.source` n'autorise que six valeurs. Il faut ajouter `'MANUAL'` (migration).

### 5.6 Alignements transverses nécessaires

1. **`seller_orders.state`** : le CHECK de `002` n'autorise pas plusieurs états du domaine
   (`EXPIRED`, `REJECTED`, `REFUND_PENDING`, `REFUNDED`, `PICKUP_ASSIGNED`, `RETURN_TO_SELLER`,
   `RETURN_REQUESTED`). À compléter avec `SELLER_ORDER_STATES`.
2. **`seller_order_transitions.actor`** : CHECK `('CUSTOMER','SELLER','CARRIER','OPERATOR','SYSTEM')`
   alors que le domaine utilise `BUYER`/`SUPPORT` et non `CUSTOMER`. À aligner.
3. **`provider_events` / `carrier_events`** : ajouter les métadonnées nécessaires au rejeu.
4. **`forbid_mutation()`** : fonction déjà définie dans `001`, réutilisable par les nouvelles tables
   append-only.

## 6. Idempotence, concurrence, cohérence

- **Webhooks** : la clé primaire `provider_events` (et `carrier_events`) rend le rejeu inoffensif,
  y compris entre plusieurs instances (contrairement aux `Set` mémoire actuels).
- **Refus de double effet** : `psp-capture:<id>`, `psp-refund:<event>`, `settle:<so>` restent les
  clés d'idempotence du ledger (contrainte `unique` en base).
- **Remboursements** : `refund_allocations` + trigger `refund_cap` + `pg_advisory_xact_lock` déjà
  en place → sérialisation par commande, plafond infranchissable.
- **Affectation de mission / colis** : index unique partiel déjà présent ; pour les cas, verrou de
  ligne `SELECT … FOR UPDATE` sur `ops_cases`.
- **Transitions d'état** : lire l'état courant avec `FOR UPDATE`, recalculer la transition pure,
  écrire le nouvel état + l'événement d'historique dans la même transaction (pas de course lecture/écriture).
- **Audit** : `PgAuditLog` sérialise déjà par `pg_advisory_xact_lock('audit_log')`.

## 7. Configuration et câblage runtime

Nouvelles variables d'environnement (à ajouter à `.env.example` et `packages/api/src/config.ts`) :

```text
DATABASE_URL=postgres://user:pass@host:5432/nakul      # absent => mémoire (dev uniquement)
PERSISTENCE=memory|postgres                            # défaut: postgres si DATABASE_URL
DATABASE_POOL_MAX=10
RUN_MIGRATIONS=1                                       # ou étape explicite au déploiement
DB_STATEMENT_TIMEOUT_MS=5000
```

Câblage proposé dans `packages/api/src/main.ts` :

1. `createPersistence(cfg)` retourne soit le bundle mémoire (tests/dev), soit un bundle PostgreSQL
   (`Pool`/`pg`, `migrate()`, `PgLedger`, `PgAuditLog`, repositories, `UnitOfWork`).
2. En `NODE_ENV=production`, **refuser `PERSISTENCE=memory`** pour les services porteurs d'argent
   (même logique que le refus de `PAYMENT_PROVIDER=fake`).
3. `/health` étendu en `/ready` : vérifie la connexion base et la version de schéma.
4. Migrations : soit au démarrage (`RUN_MIGRATIONS=1`, transaction par fichier, checksum), soit en
   étape de déploiement dédiée (recommandé pour ne pas migrer depuis chaque instance).

## 7b. Amorçage admin, readiness et noyau boutique

- `GET /ready` renvoie 200 seulement si la base répond et que `schema_migrations` est présente (503 sinon). À utiliser comme readiness probe.
- Premier compte admin (production uniquement) : définir `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` et optionnellement `BOOTSTRAP_ADMIN_NAME` au premier démarrage. Le compte est créé une seule fois si aucun personnel n'existe, puis le mot de passe doit être retiré des variables d'environnement.
- Migrations : exécuter `pnpm db:migrate` avec l'URL **directe** Neon (sans `-pooler`) avant le démarrage ; le runtime utilise l'URL poolée.
- Noyau boutique (tranche 1) : `008_marketplace.sql` persiste utilisateurs, sessions, boutiques, catégories, produits, stock (y compris réservations), mouvements de stock, événements de modération et événements de boutique. Les réservations actives sont reconstruites depuis le graphe de commandes au démarrage. Les écritures restent best-effort avec `flush()` sur les mutations HTTP réussies ; ce modèle n'est pas acceptable pour l'argent (voir §1).
- Cas et audit (phase 1) : `PgOperationsCenter` est injecté derrière `OpsPort`; `/ops/*`, l'ingestion d'anomalies et le journal d'audit passent par la base en production. Les écritures déclenchées depuis le cœur boutique sont regroupées dans `flushOps()` et synchronisées avec `flush()` sur les mutations HTTP réussies.
- Tranches suivantes (expéditions, retours, litiges) : repositories SQL présents mais non câblés à l'API.

## 8. Phasage (migration strangler)

| Phase | Contenu | Valeur | Risque |
|---|---|---|---|
| **0** | Câbler `PgLedger` + `PgAuditLog` derrière `LedgerPort`/`AuditPort` async | Fondation, quick win | Refactor async du ledger |
| **1** | **Cas** (`OperationsCenter`) → `CaseRepository` + `PgAuditLog` | Valide le patron async sur le module le moins risqué (pas d'argent) | Faible |
| **2** | **Paiements** + commandes/sous-commandes/règlements + webhooks, anomalies | Cœur argent ; idempotence inter-instances | Élevé (Marketplace async) |
| **3** | **Expéditions** : `shipments`, `carrier_events`, une seule source d'état, propagation des effets transporteur | Suivi fiable, preuve de livraison | Moyen |
| **4** | **Retours + litiges** : transactions remboursement (plafond + réserve + verrou), décisions 4 yeux | Après-vente cohérent | Moyen-élevé |
| **5** | **Logistique dernier km** (branchée via `PgDeliveryStore` + migration `011`) : test de charge/concurrence **sur vrai PostgreSQL** | Bout en bout | Moyen |

Chaque phase : (a) adapter async + repository, (b) tests de parité PGlite vs mémoire, (c) bascule
derrière le flag, (d) garde-fou production. On peut livrer 0→1 sans toucher au reste.

## 9. Fichiers et refactors principaux

| Fichier / package | Changement |
|---|---|
| `packages/ledger/src` | Extraire `LedgerPort`, garder `Ledger` comme adaptateur mémoire |
| `packages/db/src/pg-ledger.ts` | Implémenter `LedgerPort` (déjà quasi conforme) |
| `packages/db/src/pg-aftersales.ts` | Garder `PgAuditLog`, `PgRefundRegistry`, `PgPayoutGate` ; exposer en ports |
| `packages/db/migrations/006_*.sql` | Colonnes/tables manquantes (§5) + alignements CHECK |
| `packages/payments/src/service.ts` | Version async orchestrée par `UnitOfWork` + `PaymentRepository` |
| `packages/fulfillment/src/shipment.ts` | Async + `ShipmentRepository` + `carrier_events` |
| `packages/aftersales/src/{returns,disputes}.ts` | Async + repositories + transaction remboursement |
| `packages/operations/src/cases.ts` | Async `CaseRepository` (audit délégué au port) |
| `packages/marketplace/src/marketplace.ts` | Frontière async : appels `payments`/`ledger` `await` (points listés §2) |
| `packages/api/src/{main,shop-routes,app,payment-runtime}.ts` | Câblage, `await`, `DATABASE_URL` |
| `packages/api/src/config.ts` | Nouvelles variables + refus production mémoire |

## 10. Stratégie de test

1. **Parité** : chaque scénario rejoué sur l'adaptateur mémoire **et** PGlite, assertions identiques
   (soldes, effets, statuts). Le ledger a déjà ce patron.
2. **Concurrence** : deux connexions (PGlite) sur : rejeu webhook simultané, deux remboursements
   concurrents (plafond), double affectation de mission, transitions d'état concurrentes.
3. **Vrai PostgreSQL en CI** : PGlite ne couvre pas fidèlement le verrouillage multi-connexions.
   Ajouter une suite contre un PostgreSQL réel (service container / testcontainers) pour le test de
   charge et la concurrence exigés par la checklist.
4. **Migrations** : rejouabilité, refus de modification de checksum (déjà testé), `up` propre.
5. **E2E** : lancer `pnpm e2e` avec `DATABASE_URL` + `PERSISTENCE=postgres` sur une base éphémère.

## 11. Risques et points ouverts

- **Refactor async du `Marketplace`** : c'est le vrai coût. Mitigation : extraire une frontière
  `FinanceService` async, ne convertir que les appels argent/ledger, garder le reste sync en mémoire
  tant que son propre jalon de persistance n'est pas ouvert.
- **Cohérence de la source de vérité** : persister paiements/retours sans persister commandes et
  sous-commandes crée des FK orphelines. Décider explicitement le périmètre du « noyau boutique ».
- **Double source de vérité des expéditions** (Marketplace vs ShipmentService) : à trancher avant
  la phase 3.
- **PGlite vs PostgreSQL réel** : comportements de verrou/`advisory lock`/concurrence différents ;
  la checklist exige un test sur base réelle.
- **Expéditions, retours et litiges** restent en mémoire côté HTTP : leurs repositories SQL existent
  mais ne sont pas encore branchés aux routes correspondantes.
- **Observabilité** : la supervision (journaux, alertes, écart de réconciliation) est un autre
  bloquant de la checklist, à ne pas confondre avec la persistance.

## 12. Estimation indicative

| Phase | Effort (jours-homme) |
|---|---|
| 0 — Ledger/audit portés | 2–3 |
| 1 — Cas | 3–4 |
| 2 — Paiements + noyau commandes | 8–12 |
| 3 — Expéditions | 4–6 |
| 4 — Retours + litiges | 6–8 |
| 5 — Logistique + tests réels | 4–6 |

Total indicatif : **~27–39 j** selon l'ampleur du refactor async du `Marketplace`.

## 13. Décisions retenues et points encore ouverts

1. **Périmètre du noyau boutique** : `orders`/`seller_orders` et le catalogue/stock sont persistés ;
   `order_settlements` reste à brancher avec la phase paiements/commandes.
2. **Frontière async** : ports async pour l'argent, les cas et l'audit ; le reste du `Marketplace`
   reste synchrone avec `flush()` sur les mutations HTTP réussies.
3. **Migrations** : étape de déploiement dédiée avec l'URL directe Neon, pas au démarrage de l'API.
4. **Ordre** : phases 0+1 puis noyau boutique livrées ; expéditions, retours et litiges restent à trancher.
5. **Expéditions** : la source de vérité (`seller_orders.state` vs `shipments.order_state`) reste à trancher avant la phase 3.
6. **Litiges** : le sort de `Marketplace.claims` (dossier distinct ou équivalent de `PgDisputeService`) reste à trancher avant la phase 4.
