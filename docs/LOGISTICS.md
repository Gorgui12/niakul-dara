# Logistique du dernier kilomètre — ÑAKUL DARA

Cœur : `packages/delivery` (`@nakul/delivery`). Base : `packages/db/migrations/004_logistics.sql` + `011_delivery_persistence.sql`. Persistance : `packages/db/src/pg-delivery-store.ts` (`PgDeliveryStore`). API : `packages/api/src/delivery-routes.ts` + pont `delivery-bridge.ts`. Console : `apps/admin` (route `/repartition`, « Centre logistique »). Application livreur : `apps/driver` (Vite + React, mobile-first, port 5176).

## 1. Principes
- **Trois objets distincts, jamais confondus** : la **commande** (achat client), le **colis** (une sous-commande vendeur physiquement transportée) et la **mission** (un déplacement d'un livreur, qui peut regrouper un ou plusieurs colis).
- **Séparation des états** : `@nakul/domain` (`SellerOrder.state`) reste **la seule source d'autorité sur l'état commercial**. La logistique ne le réécrit jamais ; elle produit des événements que le pont rejoue.
- **Aucune géolocalisation temps réel simulée** : une position n'est affichée que si elle provient du livreur. Les adresses textuelles (label, ville, ligne, contact, téléphone) suffisent aux parcours actuels ; le champ `point {lat,lng}` existe mais n'est jamais inventé.
- **Pas de confirmation de livraison sans validation serveur** : le code de remise est vérifié côté serveur (empreinte liée à l'identifiant de mission). Le code en clair n'est **jamais stocké** ; il n'est renvoyé qu'une fois, au dispatch, à la création de la mission.
- **Pas de double affectation** : un livreur n'a qu'une mission active à la fois (garanti en mémoire et par un index partiel en base).
- **Historique en ajout seul** : `mission_events` et `delivery_proofs` sont append-only (triggers `forbid_mutation()`).
- **Serveur d'abord** : chaque action est décidée côté serveur (permission `logistics.view` / `logistics.manage`, ou lien compte↔livreur vérifié). L'interface ne fait que masquer ce qui serait refusé.

## 2. Le service `@nakul/delivery`
En mémoire, testé. Références lisibles : colis `ND-00001`, missions `M-00001`.

États d'une mission (`MissionState`) : `UNASSIGNED → ASSIGNED → ACCEPTED → AT_PICKUP → COLLECTED → OUT_FOR_DELIVERY → COMPLETED`, avec `FAILED` (échec) et `CANCELLED` (annulation). États d'un colis (`ParcelState`) : `PENDING, READY_FOR_PICKUP, ASSIGNED, PICKED_UP, IN_TRANSIT, OUT_FOR_DELIVERY, DELIVERED, DELIVERY_FAILED, RETURNING, RETURNED, CANCELLED`.

Configuration par défaut (`DEFAULT_DELIVERY_CONFIG`) : `maxAttempts: 2`, `proofPolicy: "CODE_REQUIRED"`, `defaultZone: "dakar"`, `missionDueMs: 24 h`.
- **Preuve exigée** : la livraison n'est confirmée qu'avec un code de remise correct (`DELIVERY_CODE_INVALID` sinon).
- **Deux tentatives** : après `maxAttempts` échecs, le colis passe en `RETURNING`, sinon la mission repart (`RESCHEDULE`).
- **Capacité** : l'affectation refuse un livreur non vérifié, suspendu, déjà en mission, ou dont la capacité est dépassée (`CAPACITY_EXCEEDED`).

## 3. Base de données (`004_logistics.sql` + `011_delivery_persistence.sql`)
Tables `drivers`, `parcels`, `missions`, `mission_events`, `incidents`, `delivery_proofs`, `delivery_events`. Contraintes d'états en `CHECK`, `UNIQUE(account_id)` (un compte = un livreur) **et** clé étrangère `drivers_account_fk` vers `marketplace_users(id)` (`ON DELETE SET NULL`), index partiel `missions_one_active_per_driver`, triggers d'immuabilité. `marketplace_users.role` accepte `DRIVER`. **Aucune colonne ne contient de code de remise en clair** (seule l'empreinte est stockée).

**Persistance branchée** quand `PERSISTENCE=postgres` : `buildAppAsync` construit `DeliveryService` avec `PgDeliveryStore`, recharge l'état au démarrage (`hydrate()`), et `shop-routes.ts` attend `Marketplace.flush()` puis `DeliveryService.flush()` après chaque route logistique (ordre requis par `drivers_account_fk`). Les écritures du store sont sérialisées ; les clés `event_key`, `proof_key` et `mission_events.event_key` rendent les rejeux idempotents. En mode mémoire (défaut tests/dev), le même service tourne sans store.

## 4. Pont vers les commandes vendeur
`packages/api/src/delivery-bridge.ts` → `syncMission(market, delivery, missionId)`.
- Séquences rejouées via `Marketplace.carrierApply` : `ASSIGN_PICKUP` (SYSTEM) → `PICKUP_DONE` (CARRIER, `CARRIER_SCAN`) → `ENTER_TRANSIT` → `OUT_FOR_DELIVERY` → `DELIVERY_CONFIRMED` (CARRIER, `DELIVERY_CODE`).
- Cible selon l'état de mission : `ASSIGNED/ACCEPTED/AT_PICKUP → 0`, `COLLECTED → 1`, `OUT_FOR_DELIVERY → 3`, `COMPLETED → 4`. `FAILED` → `DELIVERY_FAILED` puis `RETURN_TO_SELLER`.
- **Idempotent** : rejouer la même mission n'ajoute aucune transition. Une étape impossible (vendeur pas encore « prêt ») est **ignorée, jamais forcée**, et signalée (`blocked`).
- Appelé après affectation, annulation et chaque mutation de mission côté livreur (`assign`/`cancel`/`mutate`).

## 5. Contrats API
Voir aussi `docs/API.md`. Préfixe `/api/v1`.

**Console logistique (`logistics.view` en lecture, `logistics.manage` en écriture)**
| Route | Rôle |
|---|---|
| GET `/admin/logistics/overview` | compteurs colis/missions/livreurs/incidents, retards |
| GET `/admin/logistics/events` | journal logistique (ajout seul) |
| GET `/admin/logistics/drivers` · GET `/drivers/:id` · POST `/drivers` | liste (filtres état/véhicule/zone/compte), fiche, **création en une étape** `{name, phone, email, password≥8, vehicle?, capacity?, zoneIds?}` : compte `DRIVER` créé, fiche vérifiée (`VERIFIED`/`AVAILABLE`) et reliée automatiquement, 409 si l'e-mail existe déjà |
| POST `/admin/logistics/drivers/:id/decision` | `VERIFIED` / `REJECTED` ; `REJECTED` délie le compte |
| POST `/admin/logistics/drivers/:id/account` | `{accountEmail}` ou `{accountId}` relie/réaffecte un compte `DRIVER` existant (délie l'ancienne fiche) ; `null` délie ; refus si le compte n'est pas `DRIVER` ou si le livreur est `ON_MISSION` |
| POST `/admin/logistics/drivers/:id/availability` | `AVAILABLE` / `UNAVAILABLE` / `SUSPENDED` |
| GET `/admin/logistics/parcels` · GET `/parcels/:id` · POST `/parcels` | liste (filtres), fiche, enregistrement (colis `READY_FOR_PICKUP`) |
| GET `/admin/logistics/missions` · GET `/missions/:id` · POST `/missions` | liste, fiche, création (renvoie le colis `deliveryCode` **une seule fois**) |
| POST `/admin/logistics/missions/:id/assign` · `/reassign` · `/cancel` | affecte / réaffecte / annule (motif) |
| GET `/admin/logistics/incidents` · POST `/incidents/:id/resolve` | liste, résolution motivée |

**Application livreur** (compte de rôle `DRIVER` obligatoire, identité issue du compte authentifié ; un compte non relié à un livreur vérifié reçoit 403, un `BUYER`/`SELLER`/`ADMIN` reçoit 403 `FORBIDDEN`)
| Route | Rôle |
|---|---|
| GET `/driver/me` · GET `/driver/missions` | fiche livreur + ses missions (actives d'abord, puis 20 closes récentes) |
| GET `/driver/missions/:id` | mission + colis (uniquement les siennes) |
| GET `/driver/incidents` | incidents de ses missions |
| POST `/driver/availability` | `AVAILABLE` / `UNAVAILABLE` |
| POST `/driver/missions/:id/(accept\|reject\|arrive\|pickup\|depart\|complete\|fail\|incidents)` | transitions ; `pickup` prend `scannedParcelIds`/`missingParcelIds`, `complete` prend `code`, `fail` prend `reason`+`note` |

## 6. Console « Centre logistique » (`apps/admin`, `/repartition`)
Onglets `apercu · livreurs · colis · missions · incidents` (état dans l'URL). Aperçu : KPI et répartitions. **Enregistrer un livreur** : nom, téléphone, e-mail de connexion et mot de passe initial (8 caractères minimum) créent le compte `DRIVER`, vérifient et relient la fiche en une seule action ; transmettre ces identifiants au livreur. Liaison/réaffectation par **e-mail** et « Délier le compte » sur chaque fiche (plus de saisie manuelle d'identifiant `usr_...`), vérification/refus, disponibilité/suspension. Enregistrement des colis, création de missions (le code de remise n'est affiché qu'à ce moment), affectation/réaffectation/annulation. Résolution des incidents. Chaque commande est « serveur d'abord » et masquée sans `logistics.manage`.

## 7. Application livreur (`apps/driver`, port 5176)
Mobile-first. Connexion réservée au **rôle `DRIVER`** (`LoginForm allowedRoles={["DRIVER"]}`), relié à une fiche vérifiée ; sinon l'écran « Ce compte n'est pas relié à un livreur » s'affiche (403 de `/driver/me`). Affiche la disponibilité, les missions actives (tri : actives d'abord, puis closes récentes) et, selon l'état, les actions : Accepter/Refuser, « Je suis arrivé », collecte colis par colis (les non cochés sont signalés manquants), « Démarrer la livraison », « Confirmer la livraison » (saisie du code, validée serveur ; un faux code est refusé), « Livraison échouée » (motif+précisions), « Signaler un incident ». Aucune position n'est envoyée ni inventée.

## 8. Sécurité
- Permissions serveur : `logistics.view` (lecture) et `logistics.manage` (écriture). Rôles : SUPER_ADMIN (toutes), OPERATIONS et LOGISTICS (view+manage), AUDITOR (view seule). Un compte BUYER/SELLER/DRIVER → 403 sur la console ; anonyme → 401.
- Application livreur : rôle `DRIVER` requis (`driver.access` exposé par `/auth/me`), jamais `BUYER` ; un compte délié ou d'un autre rôle → 403. Seules **ses** missions sont visibles et actionnables (id étranger → 404) ; l'identité vient du compte, jamais du corps.
- Un `DRIVER` ne peut pas s'auto-inscrire (`POST /auth/register` refuse tout rôle hors `BUYER`/`SELLER`) ; la création passe exclusivement par la console logistique ou le seed `DEV_MODE`.
- Code de remise : empreinte seule en base ; jamais relu. Validation serveur obligatoire.
- CSRF : toute requête modificatrice doit venir d'une origine autorisée (`CORS_ORIGINS`, par défaut `localhost:5173-5176`).

## 9. Non branché (documenté, non simulé)
| Fonction | Ce qu'il faut côté plateforme |
|---|---|
| Rattachement self-service (évolution 2) | lien/code d'invitation à usage unique et expiration, résolu serveur vers `reassignAccount` ; la console reste le parcours de référence |
| Persistance PostgreSQL des autres services | support, retours/litiges, centre d'opérations, etc. (la logistique est déjà branchée via `PERSISTENCE=postgres`) |
| Transporteur externe (La Poste, v2) | adaptateur API, étiquettes, statuts réels (voir `docs/QUESTIONS-LA-POSTE.md`) |
| Géolocalisation temps réel | émission de position par le téléphone + consentement + stockage |
| Preuve photo | stockage média, signature/upload sécurisé, contrôle qualité |
| Reprise après échec terminal | réouverture d'une mission `FAILED` (aujourd'hui : nouvelle mission) |
| Notifications destinataire | canal e-mail/SMS/push (transmission du code de remise) |
| Zones et tarifs de livraison | périmètre de lancement limité à la région de Dakar (`config-country.coverage.launch`), mais aucun contrôle géographique n'est encore appliqué aux adresses ni aux affectations ; découpage communal et grille tarifaire à définir |
| Planification / tournées | optimisation de tournée (aucune IA décisionnaire) |

## 10. Tests (exécutés)
- `packages/delivery/src/delivery.test.ts` (20) : états, affectation/capacité, collecte, preuve, tentatives, retours, liaison/déliaison/réaffectation et garde `ON_MISSION`.
- `packages/db/src/logistics.test.ts` (5, PGlite) : contraintes, FK `drivers_account_fk`, immuabilité, unicité d'affectation.
- `packages/db/src/pg-delivery-store.test.ts` (2, PGlite) : cycle complet → `flush()` → rehydratation par un nouveau service, réaffectation/déliaison et sérialisation des écritures.
- `packages/api/src/delivery-api.test.ts` (4) : création compte+fiche en une étape, rôle `DRIVER`, réaffectation/déliaison par e-mail, parcours admin+livreur, isolation, pont jusqu'à `SellerOrder = DELIVERED`.
- `apps/admin` (20, dont `logistics` via Dispatch) et `apps/driver` (4).
- `e2e/30-logistics.spec.ts` (7) : commande payée → colis/mission → affectation → console admin → parcours livreur (code de remise) → `DELIVERED` ; sécurité 401/403 ; axe WCAG A/AA et débordement horizontal (desktop + mobile).

## 11. Lancer
`pnpm dev` démarre l'API (:3000), la boutique (:5173), le vendeur (:5174), l'admin (:5175) et le **livreur (:5176)**. En `DEV_MODE=1`, un livreur d'essai est seedé : compte `DRIVER` `livreur@nakul.test` (mot de passe `dev-password-123`) relié à la fiche « Livreur Test » vérifiée et disponible. La console se connecte avec `logistique@nakul.test` (rôle LOGISTICS). Ajouter `PERSISTENCE=postgres` et `DATABASE_URL=...` pour activer la persistance PostgreSQL.
