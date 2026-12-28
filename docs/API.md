# API HTTP et état des fonctionnalités

Préfixe `/api/v1`. Corps JSON. Session : cookie `nd_session` (HttpOnly, SameSite=Lax, `Secure` en production).
Toute requête qui modifie et porte un en-tête `Origin` doit venir d'une origine listée dans `CORS_ORIGINS` (sinon 403).
Erreurs : `{ "error": { "code", "message" } }`. 401 non connecté · 403 mauvais rôle · 404 absent **ou appartenant à autrui** · 409 conflit d'état ou de stock · 429 limite.

## Matrice

| Méthode · route | Auth | Rôle | Entrée | Sortie / remarques |
|---|---|---|---|---|
| GET `/config` | – | – | – | devise, `coverage` (périmètre de lancement et feuille de route), moyens de paiement réellement configurés (vide aujourd'hui), `testMode` |
| GET `/products` | – | – | `search, category, sort(price_asc/desc/new), minPrice, maxPrice (centimes), store (slug), inStock, limit≤100, offset` | `{total, items, facets{priceMinMinor, priceMaxMinor, stores[]}}` (pertinence : titre avant description) ; seuls les produits approuvés de boutiques validées |
| GET `/search/suggest` | – | – | `q` (≥2 caractères) | `{products[], categories[]}` limités, produits approuvés uniquement |
| GET `/products/:id` | – | – | – | produit ou 404 |
| GET `/categories` | – | – | – | liste |
| POST `/cart/quote` | – | – | `{items:[{productId, quantity 1..20}]}` | lignes, totaux, `valid` ; **prix toujours recalculés serveur** |
| POST `/auth/register` | – | – | `{email, password≥8, name, role BUYER/SELLER, storeName?, city?}` | 201 + cookie ; ADMIN et DRIVER impossibles ; boutique créée `PENDING` ; limité par IP |
| GET `/categories` · `/categories/:slug` · `/taxonomy` | – | – | – | catégories publiques (comptes cumulés, parent/enfants) · détail et filtres applicables · taxonomie active avec attributs |
| GET `/products` | – | – | `?search&category&brand&attr.<clé>&minPrice&maxPrice&store&inStock&sort` | facettes : prix, vendeurs, marques, attributs de la catégorie |
| POST `/auth/login` · `/auth/logout` · GET `/auth/me` | – | – | `{email, password}` | cookie ; 401 générique ; limité par IP |
| POST `/orders` | oui | BUYER | `{items, address}` + en-tête `Idempotency-Key` (8–100 car.) | 201 (200 si rejeu) ; réserve le stock, crée le paiement, un colis par vendeur |
| GET `/orders` · `/orders/:id` | oui | BUYER | – | uniquement ses commandes ; `paymentStatus` vient du prestataire |
| POST `/claims` · GET `/claims` | oui | BUYER | `{parcelId, reason}` | ouvre un cas dans le Centre d'opérations |
| GET `/seller/me` | oui | SELLER | – | boutique et statut |
| GET/POST `/seller/products` · PATCH `/seller/products/:id` | oui | SELLER (boutique validée) | titre, catégorie, `priceMinor` entier, `stock`, dimensions mm | propriété vérifiée serveur (id étranger → 404) ; modifier titre/description/prix remet en modération |
| GET `/seller/orders` | oui | SELLER | – | uniquement ses colis payés |
| POST `/seller/orders/:id/(accept\|reject\|prepare\|ready)` | oui | SELLER | `reject` : `{reason}` obligatoire | transitions de la machine d'états du domaine ; refus → stock libéré + cas REFUND_DUE |
| GET `/seller/finance` | oui | SELLER | – | soldes lus **dans le ledger** ; règle de commission versionnée, fenêtre de retour |
| GET/POST `/seller/payouts` | oui | SELLER | `POST : {itemIds}` | colis éligibles/bloqués (motifs), demande de reversement → lot `DRAFT` ; **transmission ≠ paiement** |
| Routes Seller Center (`/seller/summary`, `/catalog`, `/products/bulk`, `/products/import`, `/stock`, `/stock/moves`, `/products/:id/stock`, `/orders/:id`, `/finance/transactions`, `/claims`, PATCH `/seller/store`) | oui | SELLER | voir `docs/SELLER-CENTER.md` | filtrées par boutique côté serveur ; `expectedUpdatedAt` → 409 ; motif obligatoire pour un ajustement de stock |
| GET `/admin/summary` | oui | staff `dashboard.view` | `?from&to` | KPI + priorités calculées |
| GET `/admin/sellers` · GET `/admin/sellers/:id` · POST `/admin/sellers/:id/decision` | oui | `sellers.view` / `sellers.decide` | `{decision, reason?, expectedStatus?}` | APPROVE, REJECT, SUSPEND, REACTIVATE, REQUEST_INFO ; historique |
| GET `/admin/stores` · POST `/admin/stores/:id/status` | oui | `sellers.view` / `sellers.decide` | `{status, reason?}` | compatibilité |
| GET `/admin/catalog` · GET `/admin/catalog/:id` · POST `/admin/products/:id/moderate` | oui | `catalog.view` / `catalog.moderate` | `{decision, note, expectedUpdatedAt?}` | rejet motivé ; historique |
| GET `/admin/orders` · GET `/admin/orders/:id` · POST `/admin/orders/:id/escalate` | oui | `orders.view` / `orders.escalate` | `{reason}` | données client masquées sans `orders.customer_data` |
| GET `/admin/payments` · `/admin/finance` · `/admin/claims` · `/admin/logistics` | oui | `finance.view`, `claims.view`, `logistics.view` | – | lecture seule |
| GET `/admin/settlements` · POST `/admin/settlements/:id/(approve\|transmit\|markPaid\|markFailed\|retry\|cancel)` | oui | `finance.view` (lecture) / `finance.manage` (actions) | `markPaid : {providerReference}` obligatoire | lots de reversement : quatre yeux au-dessus du seuil, un item dans un seul lot ; `markPaid` exige une référence prestataire réelle |
| POST `/admin/seller-orders/:id/refund` | oui | `finance.manage` | `{amountMinor, reason}` | préparation de remboursement plafonnée au **sous-total articles** ; au-delà → 400 |
| GET/POST `/admin/reconciliation` · POST `/admin/reconciliation/:id/resolve` | oui | `finance.view` (lecture) / `finance.manage` (import, résolution) | lignes de relevé (`providerReference, kind, amountMinor, currency, occurredAt`) · `{providerReference, kind, action, note}` | rapprochement strict (montant/devise/statut/doublon), résolution humaine tracée ; **aucune correction automatique** |
| GET `/admin/orders/:id/holds` | oui | `finance.view` | – | verrous financiers (réclamation/retour, écart de rapprochement) gelant un reversement |
| GET `/admin/staff` · PATCH `/admin/staff/:id` | oui | `access.view` / `access.manage` | `{staffRole, reason}` | motif obligatoire |
| GET `/admin/categories` · POST `/admin/categories` · PATCH `/admin/categories/:id` | oui | `catalog.view` / `catalog.categories` | `{name, parentId?}` · `{name?, active?, order?, reason}` | taxonomie ; motif obligatoire pour désactiver ; audit |
| GET `/admin/audit` | oui | `audit.view` | `?actor&action&limit` | `intact` = chaîne vérifiée |
| GET `/admin/logistics/overview` · `/events` · `/drivers`(+`:id`) · `/parcels`(+`:id`) · `/missions`(+`:id`) · `/incidents` | oui | `logistics.view` | filtres d'état/véhicule/zone/compte | Centre logistique, lecture |
| POST `/admin/logistics/drivers` · `/drivers/:id/decision` · `/drivers/:id/account` · `/drivers/:id/availability` | oui | `logistics.manage` | `{name, phone, email, password≥8, vehicle?, capacity?, zoneIds?}` · `{decision}` · `{accountEmail}` ou `{accountId}` ou `null` · `{status}` | création en une étape : compte `DRIVER` vérifié/relié ; `REJECTED` ou `null` délient ; compte `DRIVER` requis |
| POST `/admin/logistics/parcels` · `/missions` · `/missions/:id/assign` · `/reassign` · `/cancel` · `/incidents/:id/resolve` | oui | `logistics.manage` | adresses label/ville/ligne/contact/téléphone · `parcelIds` · `{driverId}` · `{reason}` | colis `READY_FOR_PICKUP` ; `missions` renvoie le `deliveryCode` une seule fois ; pont vers la commande vendeur |
| GET `/help` · `/help/categories` · `/help/articles` (+`:slug`) | – | – | `group?` | centre d'aide **public** : uniquement les articles publiés |
| GET `/support/categories` · `/support/tickets`(+`:id`) · POST `/support/tickets` · `/tickets/:id/messages` · `/:id/(confirm\|reopen\|withdraw)` · `/:id/attachments/:aid` | oui | BUYER | `{categoryId, subject, description, orderId?, parcelId?, attachments?, idempotencyKey?}` · `{body, attachments?}` · `{reason}` | l'acheteur ouvre et suit **ses** dossiers ; pièces jointes JSON base64 (type validé par magic bytes) ; réponses `Cache-Control: no-store` |
| GET `/seller/support` · `/seller/support/tickets`(+`:id`) · POST `/seller/support/tickets/:id/messages` · `/:id/escalate` | oui | SELLER (boutique validée) | `{body}` · `{reason}` | dossiers rattachés à **ses** colis : lecture, réponse, demande d'intervention ; l'ouverture d'un dossier est refusée au vendeur |
| GET `/admin/support/stats` · `/queue` · `/tickets`(+`:id`) · POST `/tickets/:id/(assign\|actions\|escalate)` | oui | `claims.view` (lecture) / `cases.handle` (traitement) | filtres priorité/motif · `{action, message?, reason?}` | file de travail, attribution, transitions contrôlées par le domaine, escalade |
| POST `/admin/support/tickets/:id/decision` · `/decisions/:did/(approve\|execute)` | oui | `cases.handle` (+ `finance.view` pour un remboursement) | `{type, rationale, refundMinor?, confirmation?}` · `{reference}` | médiation : décision motivée, seconde validation au-dessus du seuil (quatre yeux), exécution par référence ; **aucun appel prestataire** |
| GET/POST `/admin/support/articles` · POST `/admin/support/articles/:id/publish` | oui | `support.articles` | `{slug, title, group, summary, body, published?}` · `{published}` | base d'aide : articles socle et personnalisés |
| POST `/driver/missions/:id/(accept\|reject\|arrive\|pickup\|depart\|complete\|fail\|incidents)` | oui | idem | `{reason}` · `{scannedParcelIds, missingParcelIds?}` · `{code}` · `{reason, note}` · `{kind, note, parcelId?}` | transitions décidées serveur ; remise validée par le code (empreinte) |
| `/ops/*` | jeton Bearer **ou** session ADMIN | SUPPORT/FINANCE/ADMIN | – | Centre d'opérations existant (file, résolution, quatre yeux, audit) |
| POST `/webhooks/payments`, `/webhooks/carrier` | signature `x-signature` ou `x-unitechpay-signature` | – | événement brut | existants ; un paiement confirmé fait passer les colis en `PAID` |
| POST `/dev/payments/:orderId/simulate`, `/dev/parcels/:id/advance` | oui | acheteur propriétaire / ADMIN | `{outcome}` | **mode test uniquement** (404 sinon) |

## Audit : état réel

| Fonction | État |
|---|---|
| Catalogue, panier validé serveur, commande idempotente, stock sans survente | Implémenté (en mémoire) |
| Paiement : machine d'états, webhooks signés, dédoublonnage, anomalies | Implémenté ; **UnitechPay** (Wave/Orange Money) branché (`docs/UNITECHPAY.md`) |
| Suivi colis | États pilotés par la machine du domaine ; **La Poste reportée en v2**, livraison par l'application livreur interne |
| Logistique dernier kilomètre (`packages/delivery`) | Livreurs, colis, missions, preuve par code, incidents : **branchée** sur PostgreSQL (`PERSISTENCE=postgres`, `PgDeliveryStore`) ; compte `DRIVER` créé depuis la console, liaison/réaffectation/déliaison ; console admin + application livreur. **Transporteur réel absent** (voir `docs/LOGISTICS.md`) |
| Finances vendeur | Lues dans le ledger après livraison (commission 10 %) ; **lots de reversement gouvernés** (quatre yeux, transmission ≠ paiement) et écran vendeur de demande |
| Remboursement refus vendeur | Cas REFUND_DUE ouvert pour un humain ; **préparation** plafonnée aux articles via l'API admin ; **pas de remboursement automatique** (API PSP inconnue) |
| Retours et litiges (packages `aftersales`) | **Branchés** au flux commande : verrou de reversement (réclamation/retour, fenêtre de retour) et réserve de remboursement ; l'ouverture d'un dossier reste gouvernée par le support |
| Centre de support (`packages/support`) | Dossiers client/vendeur, cycle de vie, priorités, SLA, médiation (décision + quatre yeux + exécution), base d'aide : **implémenté** (en mémoire). **Persistance DB non branchée** ; notifications **in-app** seulement (pas d'e-mail/SMS) ; **pas de stockage fichier** (pièces jointes JSON base64) ; **aucune IA décisionnaire** |
| Persistance PostgreSQL (`packages/db`) | **Branchée** à l'API (`PERSISTENCE=postgres`) pour la boutique, les paiements/commandes, le centre d'opérations et la logistique ; les autres services restent en mémoire |
| Plan de pièce (`packages/spatial`) | Démo autonome ; **non intégré** à la fiche produit (dimensions affichées seulement) |
| Livraison : frais | Forfait provisoire de 2 000 FCFA par vendeur (grille La Poste en v2) |
| Périmètre géographique | Région de Dakar au lancement (`coverage.launch`) ; aucune validation d'adresse hors Dakar pour l'instant |
| Upload d'images | Cloudinary c?t? vendeur (JPEG/PNG/WebP, 5 Mo, 8 max) ; non configur? = upload d?sactiv? |
| Notifications e-mail/SMS | Absentes |
| Admin : second approbateur | Un seul admin de test ; la double validation Ops exige deux comptes admin |

## Prérequis externes restants
Clé API UnitechPay et compte marchand (`docs/UNITECHPAY.md`) · avis d'avocat sur la détention des fonds · hébergement, PostgreSQL, e-mail/SMS. La Poste et PayDunya sont reportés en v2. Voir `docs/MISE-EN-PRODUCTION.md`.
