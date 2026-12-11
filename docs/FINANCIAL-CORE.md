# Noyau financier — audit, décisions et état d'implémentation

Document de référence du chantier financier (grand livre, commissions, règlements vendeurs,
remboursements, rapprochement, multi-devises). Il décrit ce qui existait, ce qui a été ajouté,
et surtout ce qui **n'est pas** encore branché.

> Principe directeur : **rien n'est simulé**. Le prestataire d'encaissement est **UnitechPay** (Wave/Orange Money,
> voir `docs/UNITECHPAY.md`) ; PayDunya est reporté en v2. Remboursements et versements réels restent soumis à la
> revue juridique et à la confirmation des API correspondantes.

## 1. Architecture découverte (avant ce chantier)

| Composant | Rôle | État |
| --- | --- | --- |
| `packages/ledger` | Grand livre en partie double, idempotent, immuable, soldes dérivés. En mémoire + miroir PostgreSQL (`packages/db/src/pg-ledger.ts`, migration `001`). | Solide, mais **agrège les devises** et ne versionne pas la commission. |
| `packages/payments` | Abstraction prestataire (`Provider`), faux prestataire, service, webhooks signés + dédoublonnage, `reconcile.ts`. | Branché dans `main.ts` (`FakeProvider`, `PaymentService(new Ledger(), provider)`). |
| `packages/marketplace` | Commandes, machines d'états, `settle()` (écritures `CUSTOMER_FUNDS_HELD` → `SELLER_PENDING` + `PLATFORM_COMMISSION` + `DELIVERY_REVENUE`), `sellerFinance`, `adminFinance`. | Fonctionne, mais commission calculée en direct (2 endroits), non versionnée. |
| `packages/aftersales` | Retours, réserve de remboursement (`refund-reserve.ts`), verrou de versement (`payout-gate.ts`). | **Branché** sur le flux commande (verrou de réclamation, gel de rapprochement, libération après fenêtre de retour). |
| `packages/config-country` | Devise (`XOF`, `minorUnitDecimals: 0`), `defaultCommissionBps`, moyens de paiement, transporteurs. | Existe mais `main.ts` dupliquait devise/taux en dur. |
| `packages/db` | Migrations PostgreSQL (ledger, payments, aftersales, logistics) appliquées sous PGlite. | Ajout d'une migration `005_finance`. |
| `packages/operations` | Centre d'opérations, audit chaîné, SLA, quatre yeux. | Utilisé par le support et l'admin. |

### Risques identifiés lors de l'audit

1. **Commission non versionnée** : le taux est recalculé à l'affichage ; un changement de taux
   rend les anciens montants inexplicables.
2. **Précision monétaire implicite** : le XOF n'a pas de décimales, mais rien n'empêchait de
   supposer le contraire ; aucun registre de devises.
3. **Soldes mélangeables** : `Ledger.balance()` sommait toutes les devises d'un compte.
4. **Aucune protection anti-double-reversement** : pas de notion de lot, un item pouvait être
   inclus dans plusieurs règlements.
5. **Paiement à la livraison indisponible** au Sénégal (`cashOnDelivery: "unavailable"`) : à ne
   jamais supposer dans un calcul.
6. **`packages/aftersales` non branché** : la réserve de remboursement et le verrou de versement
   ne sont pas encore appliqués par le flux réel.
7. **Aucun prestataire réel** : `main.ts` refuse de démarrer en production.

## 2. Décisions d'architecture

- **Une seule source de vérité monétaire** : nouveau paquet `packages/finance`, qui *complète* le
  ledger (il ne le remplace pas).
- **Montants = entiers en unité mineure**, jamais de flottant pour un calcul critique. Les
  opérations à risque (taux, répartition) passent par `BigInt`.
- **Devise explicite et précision déclarée** (`CurrencyRegistry`). Ne jamais diviser/multiplier par
  une puissance de 10 supposée.
- **Commission versionnée** : toute commande mémorise un *instantané* (`CommissionSnapshot`) de la
  règle appliquée. Un changement de politique crée une nouvelle version, ne réécrit pas le passé.
- **Reversements en lots gouvernés** (`SettlementBatches`) : état `DRAFT → PENDING_APPROVAL →
  APPROVED → TRANSMITTED → PAID` (ou `FAILED`/`CANCELLED`), validation à quatre yeux au-dessus d'un
  seuil, **un item dans un seul lot non annulé**.
- **Remboursement plafonné** à l'encaissé moins le déjà-remboursé et le réservé, avec annulation de
  commission au prorata (exacte).
- **Rapprochement honnête** : classement strict (montant/devise/statut/doublon), aucune correction
  automatique, résolution humaine tracée.
- **Transmission ≠ paiement** : `transmit()` trace un envoi ; seul un `providerReference` réel permet
  `markPaid()`. Un lot payé sans référence est **impossible** (contrainte base incluse).

## 3. Ce qui a été implémenté

### 3.1 `packages/finance` (nouveau)

- `money.ts` : `CurrencyRegistry` (XOF/XAF/GNF 0 déc., GHS/NGN/EUR/USD 2), `assertMinor`,
  `assertPositiveMinor`, `assertSignedMinor`, `addMinor`, `subMinor`, `mulBpsFloor` (BigInt),
  `allocateMinor` (plus grand reste : la somme des parts égale toujours le total), `assertSameCurrency`,
  `formatMinor`.
- `commission.ts` : `CommissionRule` (versionnée, portée par `storeId`/`categoryId`/`market`),
  `CommissionRules` (résolution par spécificité puis version), `computeCommission`,
  `commissionBaseMinor`, `CommissionSnapshot` figé.
- `settlement.ts` : `computeSellerSettlement` (justification ligne à ligne), `SettlementBatches`
  (machine à états + anti-double-paiement).
- `refundable.ts` : `maxRefundableMinor`, `planRefund` (plafonnement + commission au prorata).
- `payout.ts` : `payoutEligibility` (paiement, livraison, fenêtre de retour, litige, gel admin, seuil).
- `reconciliation.ts` : `runReconciliation` (classement), `resolveReconciliationItem`,
  `providerFeesMinor`, `providerNetMinor`.
- **46 tests** (`money`, `commission`, `settlement`, `refundable`, `payout`, `reconciliation`).

### 3.2 `packages/ledger` (étendu, rétro-compatible)

- Devise normalisée et **validée** (`INVALID_CURRENCY` sinon).
- `balance(account, ownerId?, currency?)` : filtre par devise.
- Nouveau `balances(account, ownerId?)` : `Map<devise, solde>`.
- Tests ajoutés (ventilation par devise, devise invalide).

### 3.3 `packages/marketplace`

- `settle()` et `earnings()` utilisent désormais `computeCommission` de `@nakul/finance`.
- Option `commissionRule` (sinon dérivée de `commissionBps`).
- `sellerFinance` et `adminFinance` exposent la **règle en vigueur** (`commissionRule`).
- `adminFinance` lit ses soldes **filtrés par devise**.
- **Reversements** : `sellerPayouts` (colis éligibles/bloqués), `sellerRequestPayout` (crée un lot
  `DRAFT`), `adminSettlements`/`adminSettlementAction` (machine à états, quatre yeux au-dessus du
  seuil `settlementApprovalThresholdMinor`), `sweep()` (maturation + libération après fenêtre de
  retour). Un item ne peut appartenir qu'à un seul lot non annulé.
- **Remboursements** : `adminPrepareRefund` prépare un remboursement **plafonné au sous-total
  articles** (`so.subtotalMinor`) ; au-delà → `INVALID_INPUT` (les frais de livraison sont traités
  séparément). Réserve via `@nakul/aftersales` (`reserveRefund`, base de commission = sous-total),
  rejeu idempotent grâce à `RefundRegistry.has()`.
- **Rapprochement** : `parseStatementLines` (relevé prestataire), `adminReconcile` (crée un run),
  `adminReconciliation` (liste paginée), `adminReconciliationResolve` (résolution humaine tracée),
  `refreshReconciliationHolds` (gel des items en écart), `orderHolds` (verrous par commande).
- **Branchage `aftersales`** : `payout-gate` gèle un colis tant qu'une réclamation/retour est
  ouvert et jusqu'à l'expiration de la fenêtre de retour (`returnWindowDays`, défaut 7) ; le crédit
  vendeur n'est libéré par `releaseMaturedFunds()` qu'ensuite.

### 3.2 `packages/api/src/main.ts`

- Devise et taux de commission lus depuis `@nakul/config-country` (`getCountryConfig("SN")`) au lieu
  d'être dupliqués. Une règle `country:SN` v1 est passée au `Marketplace`.

### 3.4 `packages/db/migrations/005_finance.sql`

Tables : `currencies`, `commission_rules`, `commission_snapshots`, `settlement_batches`,
`settlement_items`, `refund_plans`, `reconciliation_runs`, `reconciliation_items` ; vue
`ledger_balances_by_currency`. Contraintes clés : `commission_minor + seller_share_minor =
basis_minor`, `settlement_items.item_id` unique (pas de double reversement), lot `PAID` ⇒
`provider_reference` obligatoire, quatre yeux (`approved_by <> created_by`).

### 3.4 Contrat & interfaces

- `api-client` : `commissionRule` ajouté à `Finance` et `AdminFinance` ; `Finance` complété
  (`payoutsSupported`, `pendingHoldReasons`, `minPayoutMinor`, `returnWindowDays`) ;
  `SellerSettlementBatchRow.requiresApproval` ; types `SellerPayoutRow`, `SellerPayouts`,
  `RefundPreparation`, `ReconciliationResolveBody`.
- `api-client` `client.ts` : vendeur `payouts()`, `requestPayout(itemIds)` ; admin `settlements(f)`,
  `settlementAction(id, action, body)`, `prepareRefund(sellerOrderId, amountMinor, reason)`,
  `orderHolds(orderId)`, `reconciliation.{list,upload,resolve}`.
- Routes API (`packages/api/src/shop-routes.ts`) : vendeur `GET|POST /api/v1/seller/payouts` ;
  admin `GET /api/v1/admin/settlements`, `POST /api/v1/admin/settlements/:id/{approve,transmit,markPaid,markFailed,retry,cancel}`,
  `POST /api/v1/admin/seller-orders/:id/refund`, `GET|POST /api/v1/admin/reconciliation`,
  `POST /api/v1/admin/reconciliation/:id/resolve`, `GET /api/v1/admin/orders/:id/holds`. Droit
  requis : `finance.manage` (SUPER_ADMIN, FINANCE).
- Admin `/finances` : affiche la version de règle de commission en vigueur ; écrans
  `/finances/versements` (lots) et `/finances/rapprochement` (import de relevé, résolution).
- Vendeur `/finances` : rappelle la règle versionnée derrière le taux affiché ; carte « Fenêtre de
  retour » ; onglet de demande de reversement dans les colis éligibles.

## 4. Ce qui n'est PAS fait (et ne doit pas être présenté comme fait)

- **Encaissement réel branché (UnitechPay)** ; **remboursement et versement réels non branchés** : les API de
  remboursement/versement ne sont pas encore intégrées et la revue juridique est en attente.
- **Pas de conversion de devises** : convertir exigerait un taux, une date et une règle d'arrondi —
  volontairement absent. Ne jamais agréger deux devises.
- **Interface de rapprochement** : le moteur, l'API et l'écran admin existent (import de relevé
  JSON, revue des anomalies, résolution). Pas d'import de fichier bancaire normalisé (CSV/ISO 20022).
- **Commission par boutique/catégorie** : le modèle le permet (portée), mais seule la règle par
  défaut du pays est injectée dans `main.ts`.
- **Périmètre du remboursement** : la préparation couvre **au plus les articles** (`subtotalMinor`).
  Les frais de livraison, crédités à `DELIVERY_REVENUE`, ne sont pas repris — décision métier à
  valider.
- **`deliveryFeeMinor` (2000) reste une hypothèse locale**, non issue de `config-country`.

## 5. Comment lancer / vérifier

```bash
pnpm install            # lie @nakul/finance (workspace)
npx tsc -b              # typecheck complet
npx vitest run          # tests (dont finance/ledger/db)
pnpm typecheck:web      # typecheck des applications web
pnpm test:web           # tests des applications web
pnpm e2e                # end-to-end (Playwright)
```

## 6. Suite recommandée

1. Introduire la commission par boutique/catégorie via `CommissionRules`.
2. Import de relevé prestataire normalisé (CSV/ISO 20022) en complément du JSON.
3. Grille tarifaire de livraison : déplacer `deliveryFeeMinor` dans `config-country` et statuer sur
   le sort des frais de livraison en cas de remboursement.
4. UnitechPay : activer les remboursements/versements via ses API (aujourd'hui seul l'encaissement est branché),
   avec rapprochement avant tout premier versement. PayDunya, alternative prévue en v2.
