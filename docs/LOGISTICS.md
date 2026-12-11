# Logistique du dernier kilomètre — ÑAKUL DARA

Cœur : `packages/delivery` (`@nakul/delivery`). Base : `packages/db/migrations/004_logistics.sql`. API : `packages/api/src/delivery-routes.ts` + pont `delivery-bridge.ts`. Console : `apps/admin` (route `/repartition`, « Centre logistique »). Application livreur : `apps/driver` (Vite + React, mobile-first, port 5176).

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

## 3. Base de données (`004_logistics.sql`)
Tables `drivers`, `parcels`, `missions`, `mission_events`, `incidents`, `delivery_proofs`. Contraintes d'états en `CHECK`, `UNIQUE(account_id)` (un compte = un livreur), index partiel `missions_one_active_per_driver`, triggers d'immuabilité. **Aucune colonne ne contient de code de remise en clair** (seule l'empreinte est stockée). En l'état, l'API n'écrit pas encore en base : la persistance PostgreSQL reste **non branchée** (voir §8).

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
| GET `/admin/logistics/drivers` · GET `/drivers/:id` · POST `/drivers` | liste (filtres état/véhicule/zone/compte), fiche, enregistrement (créé `PENDING`) |
| POST `/admin/logistics/drivers/:id/decision` | `VERIFIED` / `REJECTED` |
| POST `/admin/logistics/drivers/:id/account` | relie un compte existant (`accountId`) à une fiche livreur |
| POST `/admin/logistics/drivers/:id/availability` | `AVAILABLE` / `UNAVAILABLE` / `SUSPENDED` |
| GET `/admin/logistics/parcels` · GET `/parcels/:id` · POST `/parcels` | liste (filtres), fiche, enregistrement (colis `READY_FOR_PICKUP`) |
| GET `/admin/logistics/missions` · GET `/missions/:id` · POST `/missions` | liste, fiche, création (renvoie le colis `deliveryCode` **une seule fois**) |
| POST `/admin/logistics/missions/:id/assign` · `/reassign` · `/cancel` | affecte / réaffecte / annule (motif) |
| GET `/admin/logistics/incidents` · POST `/incidents/:id/resolve` | liste, résolution motivée |

**Application livreur** (identité issue du compte authentifié ; un compte non relié à un livreur vérifié reçoit 403)
| Route | Rôle |
|---|---|
| GET `/driver/me` · GET `/driver/missions` | fiche livreur + ses missions (actives d'abord, puis 20 closes récentes) |
| GET `/driver/missions/:id` | mission + colis (uniquement les siennes) |
| GET `/driver/incidents` | incidents de ses missions |
| POST `/driver/availability` | `AVAILABLE` / `UNAVAILABLE` |
| POST `/driver/missions/:id/(accept\|reject\|arrive\|pickup\|depart\|complete\|fail\|incidents)` | transitions ; `pickup` prend `scannedParcelIds`/`missingParcelIds`, `complete` prend `code`, `fail` prend `reason`+`note` |

## 6. Console « Centre logistique » (`apps/admin`, `/repartition`)
Onglets `apercu · livreurs · colis · missions · incidents` (état dans l'URL). Aperçu : KPI et répartitions. Enregistrement et vérification des livreurs, liaison d'un compte, disponibilité/suspension. Enregistrement des colis, création de missions (le code de remise n'est affiché qu'à ce moment), affectation/réaffectation/annulation. Résolution des incidents. Chaque commande est « serveur d'abord » et masquée sans `logistics.manage`.

## 7. Application livreur (`apps/driver`, port 5176)
Mobile-first. Connexion avec un **compte existant** (rôle BUYER) relié à un livreur vérifié ; sinon l'écran « Ce compte n'est pas relié à un livreur » s'affiche (403 de `/driver/me`). Affiche la disponibilité, les missions actives (tri : actives d'abord, puis closes récentes) et, selon l'état, les actions : Accepter/Refuser, « Je suis arrivé », collecte colis par colis (les non cochés sont signalés manquants), « Démarrer la livraison », « Confirmer la livraison » (saisie du code, validée serveur ; un faux code est refusé), « Livraison échouée » (motif+précisions), « Signaler un incident ». Aucune position n'est envoyée ni inventée.

## 8. Sécurité
- Permissions serveur : `logistics.view` (lecture) et `logistics.manage` (écriture). Rôles : SUPER_ADMIN (toutes), OPERATIONS et LOGISTICS (view+manage), AUDITOR (view seule). Un compte BUYER/SELLER → 403 ; anonyme → 401.
- Livreur : seules **ses** missions sont visibles et actionnables (id étranger → 404) ; l'identité vient du compte, jamais du corps.
- Code de remise : empreinte seule en base ; jamais relu. Validation serveur obligatoire.
- CSRF : toute requête modificatrice doit venir d'une origine autorisée (`CORS_ORIGINS`, par défaut `localhost:5173-5176`).

## 9. Non branché (documenté, non simulé)
| Fonction | Ce qu'il faut côté plateforme |
|---|---|
| Persistance PostgreSQL | brancher `packages/db` à l'API (les services sont encore en mémoire) |
| Transporteur externe (La Poste, v2) | adaptateur API, étiquettes, statuts réels (voir `docs/QUESTIONS-LA-POSTE.md`) |
| Géolocalisation temps réel | émission de position par le téléphone + consentement + stockage |
| Preuve photo | stockage média, signature/upload sécurisé, contrôle qualité |
| Reprise après échec terminal | réouverture d'une mission `FAILED` (aujourd'hui : nouvelle mission) |
| Notifications destinataire | canal e-mail/SMS/push (transmission du code de remise) |
| Zones et tarifs de livraison | découpage géographique, grille tarifaire (La Poste en v2) |
| Planification / tournées | optimisation de tournée (aucune IA décisionnaire) |

## 10. Tests (exécutés)
- `packages/delivery/src/delivery.test.ts` (18) : états, affectation/capacité, collecte, preuve, tentatives, retours.
- `packages/db/src/logistics.test.ts` (5, PGlite) : contraintes, immuabilité, unicité d'affectation.
- `packages/api/src/delivery-api.test.ts` (3) : parcours admin+livreur, isolation, pont jusqu'à `SellerOrder = DELIVERED`.
- `apps/admin` (15, dont `logistics` via Dispatch) et `apps/driver` (3).
- `e2e/30-logistics.spec.ts` (7) : commande payée → colis/mission → affectation → console admin → parcours livreur (code de remise) → `DELIVERED` ; sécurité 401/403 ; axe WCAG A/AA et débordement horizontal (desktop + mobile).

## 11. Lancer
`pnpm dev` démarre l'API (:3000), la boutique (:5173), le vendeur (:5174), l'admin (:5175) et le **livreur (:5176)**. En `DEV_MODE=1`, un livreur d'essai est seedé : compte `livreur@nakul.test` (mot de passe `dev-password-123`) relié à la fiche « Livreur Test » vérifiée et disponible. La console se connecte avec `logistique@nakul.test` (rôle LOGISTICS).
