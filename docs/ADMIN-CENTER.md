# Centre d'administration et d'opérations — ÑAKUL DARA

Application : `apps/admin` (Vite + React). Cœur : `packages/marketplace` (`adminXxx`, `permissions.ts`). API : `/api/v1/admin/*` et `/ops/*`.

## 1. Principes
- **Serveur d'abord** : chaque lecture et chaque écriture appelle `need(user, permission)`. L'interface ne fait que masquer ce que le serveur refuserait.
- **Moindre privilège** : le rôle de compte `ADMIN` signifie seulement « personnel ». Sans `staffRole`, **aucune permission**.
- **Tout est tracé deux fois** : historique métier (`StoreEvent`, `ModerationEvent`, `orderEvents`) + journal d'audit chaîné SHA-256 (`verify()`). Détail JSON `{role, reason, before, after}` — ni secret, ni donnée personnelle. Les refus d'écriture sont journalisés (`ACCESS_DENIED`).
- **Motif obligatoire** pour toute décision défavorable (refus, suspension, rejet produit, révocation d'accès).
- **Concurrence optimiste** : `expectedStatus` (boutiques), `expectedUpdatedAt` (produits) → 409 si l'état a changé.
- **Aucune simulation** : ni paiement, ni versement, ni remboursement. Les capacités non branchées sont listées sur `/bientot`.
- **Pas de forçage de statut de commande** : l'intervention possible est l'escalade (création d'un cas d'opérations, idempotente), sans changement d'état.

## 2. Matrice des permissions
| Permission | SUPER_ADMIN | OPERATIONS | CATALOG_MODERATOR | FINANCE | SUPPORT | LOGISTICS | AUDITOR |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| dashboard.view | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| sellers.view | ✓ | ✓ | ✓ | | ✓ | | ✓ |
| sellers.decide | ✓ | ✓ | | | | | |
| catalog.view | ✓ | ✓ | ✓ | | | | ✓ |
| catalog.moderate | ✓ | | ✓ | | | | |
| catalog.categories | ✓ | | ✓ | | | | |
| orders.view | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ |
| orders.customer_data | ✓ | ✓ | | | ✓ | | |
| orders.escalate | ✓ | ✓ | | | ✓ | ✓ | |
| logistics.view | ✓ | ✓ | | | | ✓ | ✓ |
| logistics.manage | ✓ | ✓ | | | | ✓ | |
| finance.view | ✓ | | | ✓ | | | ✓ |
| finance.manage | ✓ | | | ✓ | | | |
| claims.view | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ |
| cases.handle | ✓ | ✓ | | ✓ | ✓ | ✓ | |
| support.articles | ✓ | | | | ✓ | | |
| audit.view | ✓ | | | | | | ✓ |
| access.view | ✓ | | | | | | ✓ |
| access.manage | ✓ | | | | | | |

Correspondance avec les rôles de la file de cas : SUPER_ADMIN/OPERATIONS → ADMIN ; FINANCE → FINANCE ; SUPPORT/LOGISTICS → SUPPORT.

## 3. Définitions des indicateurs
- **Volume (GMV)** : somme des commandes sur la période. Ce n'est ni un revenu, ni une trésorerie.
- **Commission** : 10 % du sous-total vendeur, **PLATFORM_COMMISSION** du grand livre. **Livraison** : DELIVERY_REVENUE (2000 XOF par commande).
- **Soldes du grand livre** (affichés séparément, jamais additionnés) : PSP_CLEARING (créance sur le prestataire de paiement), CUSTOMER_FUNDS_HELD, SELLER_PENDING, SELLER_AVAILABLE, REFUND_RESERVE.
- **Taux** : `null` affiché « — » lorsque le dénominateur est nul (jamais 0 % trompeur).
- **Retards** (seuils techniques à valider par le métier) : PAID 24 h, ACCEPTED/PREPARING 72 h, READY 48 h, en transit 5 jours.
- **Priorités** : calculées à partir de conditions réelles, filtrées par permission, chacune avec explication, action attendue et lien de résolution.

## 4. Contrats (voir aussi `docs/API.md`)
| Route | Permission | Remarque |
|---|---|---|
| GET `/admin/summary` | dashboard.view | KPI + priorités ; sections financières seulement avec finance.view |
| GET `/admin/sellers`, `/admin/sellers/:id` | sellers.view | recherche, statut, tri, pagination |
| POST `/admin/sellers/:id/decision` | sellers.decide | `APPROVE, REJECT, SUSPEND, REACTIVATE, REQUEST_INFO` ; `reason`, `expectedStatus` |
| GET `/admin/catalog`, `/admin/catalog/:id` | catalog.view | historique de modération |
| POST `/admin/products/:id/moderate` | catalog.moderate | `decision, note, expectedUpdatedAt` ; rejet motivé |
| GET `/admin/categories` · POST `/admin/categories` · PATCH `/admin/categories/:id` | catalog.view · catalog.categories | taxonomie du catalogue ; motif obligatoire pour désactiver |
| GET `/admin/orders`, `/admin/orders/:id` | orders.view | données client masquées sans orders.customer_data |
| POST `/admin/orders/:id/escalate` | orders.escalate | crée un cas MANUAL, idempotent |
| GET `/admin/payments`, `/admin/finance` | finance.view | lecture seule |
| GET `/admin/settlements` · POST `/admin/settlements/:id/(approve\|transmit\|markPaid\|markFailed\|retry\|cancel)` | finance.view · finance.manage | lots de reversement ; quatre yeux au-dessus du seuil ; `markPaid` exige une référence prestataire |
| POST `/admin/seller-orders/:id/refund` | finance.manage | préparation de remboursement plafonnée au sous-total articles |
| GET/POST `/admin/reconciliation` · POST `/admin/reconciliation/:id/resolve` | finance.view · finance.manage | rapprochement du relevé prestataire ; résolution humaine tracée |
| GET `/admin/orders/:id/holds` | finance.view | verrous financiers par commande |
| GET `/admin/claims` | claims.view | |
| GET `/admin/logistics` | logistics.view | filtres incidents / retards (noyau marketplace) |
| GET `/admin/logistics/overview`, `/events`, `/drivers`, `/parcels`, `/missions`, `/incidents` | logistics.view | Centre logistique (dernier kilomètre) |
| POST `/admin/logistics/drivers`, `/drivers/:id/(decision\|account\|availability)`, `/parcels`, `/missions`, `/missions/:id/(assign\|reassign\|cancel)`, `/incidents/:id/resolve` | logistics.manage | livreurs, colis, missions, incidents ; voir `docs/LOGISTICS.md` |
| GET `/admin/staff` · PATCH `/admin/staff/:id` | access.view · access.manage | motif obligatoire ; pas sur soi-même ; sessions supprimées à la révocation |
| GET `/admin/audit` | audit.view | renvoie `intact` (vérification de la chaîne) |
| `/ops/*` | cases.handle | jeton Bearer ou session du personnel |
| GET `/admin/support/stats`, `/queue`, `/tickets`, `/tickets/:id` | claims.view | file de travail support : indicateurs, échéances, dossiers |
| POST `/admin/support/tickets/:id/assign`, `/actions`, `/escalate` | cases.handle | attribution, transitions contrôlées par le domaine, escalade |
| POST `/admin/support/tickets/:id/decision(s)` | cases.handle (+ finance.view si remboursement) | décision de médiation ; remboursement réservé au rôle financier ; quatre yeux au-dessus du seuil |
| POST `/admin/support/tickets/:id/decisions/:did/(approve\|execute)` | cases.handle (+ finance.view) | seconde validation puis enregistrement de l'exécution (référence) |
| GET/POST `/admin/support/articles`, `/:id/publish` | support.articles | base d'aide publique : articles socle + personnalisés, publication |
| GET `/help`, `/help/categories`, `/help/articles`(+`:slug`) | – | centre d'aide **public** (articles publiés uniquement) |
| GET `/support/*`, POST `/support/tickets`(+ messages/confirm/reopen/withdraw/attachments) | BUYER | espace client : ouvrir et suivre ses dossiers |
| GET `/seller/support/*`, POST `/seller/support/tickets/:id/(messages\|escalate)` | SELLER (boutique validée) | dossiers liés à ses colis, lecture + réponse + demande d'intervention (pas d'ouverture) |

## 5. Sécurité
Corrigé : permissions serveur sur toutes les routes ; refus audités ; masquage des données client ; pas d'auto-révocation ; sessions coupées à la révocation ; concurrence optimiste ; recherche bornée à 100 caractères ; texte de motif borné.
Restant : persistance en mémoire (rien ne survit à un redémarrage) ; identifiant de requête et IP absents du journal ; garde « dernier super-admin » présente mais inatteignable (l'auto-révocation est déjà refusée) ; pas de double authentification du personnel ; pas d'identifiant de corrélation.

## 6. Non branché (documenté, non simulé)
Remboursements automatiques (l'exécution d'une décision enregistre une référence, elle n'appelle aucun prestataire), produits signalés, images produit, KYC vendeur, transporteur réel, invitation du personnel, notifications push, IA. Liste affichée sur `/bientot`.
Le **centre de support** est désormais branché (`packages/support`) : dossiers client/vendeur, cycle de vie, priorités, SLA, médiation (décisions + quatre yeux + exécution) et base d'aide. Limites assumées : persistance en mémoire, notifications **in-app** seulement (pas d'e-mail/SMS), pièces jointes en JSON base64 (pas de stockage fichier), aucune IA décisionnaire.
Les **lots de reversement** (`/finances/versements`) et le **rapprochement prestataire** (`/finances/rapprochement`) sont désormais exposés (import de relevé JSON, résolution tracée). Limite assumée : **aucun prestataire réel** — la transmission n'est pas un paiement, `markPaid` enregistre une référence fournie par un humain.

## 7. Tests
- `packages/marketplace/src/admin-center.test.ts` (17) : permissions, décisions, historique, concurrence, masquage, escalade, accès.
- `apps/admin/src/admin-center.test.tsx` (12), `admin.test.tsx` (3) et `finance-center.test.tsx` (5 : lots de reversement + rapprochement).
- `e2e/zz-admin-center.spec.ts` (12) : sécurité 401/403, parcours vendeurs, modération, commande, finances, audit, accès, axe WCAG A/AA et débordement horizontal sur 13 pages (desktop et mobile).
- Centre logistique : `e2e/30-logistics.spec.ts` (7) et `apps/admin/src/pages/Dispatch.tsx` (voir `docs/LOGISTICS.md`).
- Centre de support : `packages/support/src/support.test.ts` (26), `packages/api/src/support-api.test.ts` (9), pages `apps/admin/src/pages/Support.tsx`, `SupportTicket.tsx`, `SupportArticles.tsx`.
