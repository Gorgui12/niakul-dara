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
Connexion réservée au **rôle `DRIVER`** (`LoginForm allowedRoles={["DRIVER"]}`) et reliée à une fiche vérifiée (`/driver/me`). Un visiteur anonyme ou un compte d'un autre rôle (ex. `BUYER`) voit l'écran de connexion (« Espace livreur ») avec, pour un compte déjà connecté, un encart de rappel et le bouton « Se déconnecter du compte actuel » ; un compte `DRIVER` non relié à une fiche vérifiée (`403` de `/driver/me`) voit l'écran « Ce compte n'est pas relié à un livreur » hors coque, avec déconnexion. Dépendances d'interface ajoutées : **Leaflet 1.9** (fond de carte OpenStreetMap) et **lucide-react** (icônes).

### Coque et rafraîchissement (`src/App.tsx`)
- **Mobile-first** : barre inférieure fixe (4 onglets `Course`, `Carte`, `Activité`, `Profil`, respect de l'encoche via `safe-area-inset-bottom`), en-tête collant (initiales, nom du livreur, statut de disponibilité, bouton `role="switch"` de disponibilité, bouton d'actualisation manuelle). **Desktop** : barre latérale navy (`Navigation latérale`, distincte de `Navigation mobile`).
- **Un seul onglet monté à la fois**, état dans l'URL (`?tab=course|carte|activite|profil`, `course` par défaut), lien d'évitement « Aller au contenu principal » (`#contenu-principal`), `aria-current="page"`.
- Données via TanStack Query (`["driver","me"]`) : rafraîchissement automatique toutes les **20 s**, au **retour de focus** de la fenêtre et **invalidation après chaque mutation** (`applyMissionUpdate` met à jour le cache immédiatement puis invalide `["driver"]`). Bandeaux hors ligne, suspension du livreur et notifications éphémères (`role="status"`, 7 s).

### Onglet Course (`MissionWorkspace`, `MissionPanels`, `MissionModals`)
- **Guidage visuel** : bannière navy par état (badge de statut + accroche + stepper `Validation · Retrait · En route · Remise`), échéance et retard calculés (`dueInfo`), priorités et nombre de tentatives. Sélecteur « Vos missions » si plusieurs missions (tri : actives d'abord par priorité puis ancienneté d'activité, puis closes par activité décroissante). La mission qui vient d'être terminée reste sélectionnée pour afficher le badge « Terminée » et sa chronologie.
- **Actions strictement adaptées à l'état, dans la barre collante inférieure** :
  - `ASSIGNED` : **Accepter** et **Refuser** (modale de motif obligatoire ≥ 3 caractères, `POST .../reject`). Le refus remet `driverId = null` côté serveur : la mission est immédiatement retirée de la liste et **aucune requête de détail `/driver/missions/:id` n'est faite sur une mission détachée** (les hooks de détail exigent `mission.driverId !== null` et désactivent le retry sur 404).
  - `ACCEPTED` : « Je suis arrivé au point de collecte » (`arrive`).
  - `AT_PICKUP` : panneau « Contrôle des colis au retrait » placé au-dessus des cartes d'adresse : cases à cocher par colis (références issues de `GET /driver/missions/:id`, avec repli sur `parcelIds` si le détail est indisponible, sans bloquer le parcours), bouton « Tout sélectionner », signalisation des colis non cochés, CTA `Confirmer la collecte (n/N)` désactivé à 0 sélection (`POST .../pickup` avec `scannedParcelIds` / `missingParcelIds`). Plus de bouton d'arrivée ni de barre de transitions dans ce panneau.
  - `COLLECTED` : « Démarrer la livraison » (`depart`).
  - `OUT_FOR_DELIVERY` : « Confirmer la livraison » (modale : champ labelisé exactement « Code de remise », 6 chiffres, validation serveur uniquement ; en cas de refus un **seul** `role="alert"` affiche le message d'erreur) et, en dessous, « Signaler une livraison impossible » (`fail` : motif `FAILURE_REASONS` + précisions ≥ 3 caractères).
- **`FAILED` (échec)** : non proposé comme actionnable — aucun bouton de transition livreur n'est affiché. Après un **1er** échec non terminal (`attempts` < `maxAttempts` = 2), le serveur relance immédiatement la mission en `OUT_FOR_DELIVERY` (notice « relancée immédiatement »). À l'échec terminal (`FAILED`), le livreur n'a aucune transition autorisée : l'interface affiche un message d'attente de décision du centre logistique. *(Note de cohérence : `isClosedMission` côté interface regroupe `COMPLETED`, `FAILED` et `CANCELLED` pour le tri des listes ; `mission.driverId` n'est mis à `null` par le serveur que sur un refus, d'où la prudence sur le chargement des colis.)*
- **Toujours utile sans coordonnées GPS (`loc.point` est souvent `null`)** : fiches collecte et livraison (ou « Retour vendeur » si `RETURN_PICKUP`), instructions, contact avec lien `tel:`, boutons **Itinéraire Google Maps** (`travelmode` selon le véhicule : marche/vélo/conduite), **Ouvrir dans Waze**, copie de l'adresse et copie du téléphone.
- **Informations dépliables** : liste des colis, chronologie complète (`mission.history` avec libellés métier d'événements, date/heure au fuseau `Africa/Dakar`, acteur, note), récapitulatif. **Signaler un incident** (hors mission close et mission non détachée) : type `INCIDENT_KINDS`, colis concerné facultatif, description ≥ 3 caractères (`POST .../incidents`).

### Onglet Carte (`MapExplorer` et `DeliveryMap`)
- **Chargement paresseux et zéro réseau externe au démarrage** : `DeliveryMap` (Leaflet + `leaflet.css`) est chargé par `React.lazy` dans un chunk séparé. Ni l'onglet Course au chargement initial (aperçu carte repliable fermé par défaut et sans géocodage), ni l'ouverture de la carte ne lancent de géocodage automatique, d'appel OSRM ou de demande GPS : **aucune requête externe n'est émise sans clic explicite** (seules les tuiles OpenStreetMap de la zone affichée sont demandées une fois la carte montée).
- **Positions honnêtes, jamais inventées** : si `loc.point` existe, le marqueur utilise ces coordonnées exactes (badge « Coordonnées exactes »). Sinon, le bouton **« Localiser les 2 adresses »** (ou « Localiser cette adresse ») interroge **Nominatim / OpenStreetMap à la demande uniquement** (file sérialisée limitée à 1 requête / 1,1 s, cache mémoire par requête normalisée, délai maximal 8 s), et le point est explicitement badgé **« Position approximative »**. Une recherche de quartier / avenue / point de repère ajoute un repère distinct. Dakar n'est utilisé que comme centre de viewport initial. Le repli en cas d'adresse introuvable ou de service indisponible invite à utiliser Google Maps / Waze.
- **GPS local avec consentement** : « Activer le GPS local » démarre `getCurrentPosition` puis `watchPosition` (précision affichée, cercle de précision sur la carte, bouton « Arrêter »). La position GPS n'est **jamais envoyée au serveur de la plateforme** ; le bouton « Partager ma position » ne la transmet que sur action explicite (`navigator.share` si disponible, sinon copie dans le presse-papiers).
- **Itinéraires** : boutons externes Google Maps et Waze toujours présents. Les boutons « Route depuis ma position » et « Tracer l'axe collecte → livraison » appellent **OSRM public** (`router.project-osrm.org`, délai max 9 s) et tracent la polyligne routière indicative (distance, durée estimée, mention « Le trafic en temps réel n'est pas pris en compte »). Si OSRM échoue ou ne trouve pas de trajet, repli explicite en **ligne droite à vol d'oiseau en pointillés** (distance Haversine) accompagnée d'un avertissement. L'onglet Carte ne déclenche **aucune transition de mission** (rappel explicite de l'action courante à faire dans Course).

### Onglet Activité (`ActivityView`)
- **Statistiques réelles et périmètre affiché** : missions livrées (dont aujourd'hui, jour calendaire de Dakar), colis remis (`parcelIds.length` des missions `COMPLETED`), taux de réussite (`completed / (completed + failed)`, `—` si dénominateur nul), durée moyenne de l'acceptation à la remise (`—` si non calculable). Mention permanente : calcul limité aux missions renvoyées par le serveur (actives + jusqu'à 20 closes), et **aucun gain financier estimé** (aucune grille tarifaire livreur n'existe dans le domaine).
- **Missions** : recherche libre, filtre de période (`Toute la période`, `Aujourd'hui`, `7 derniers jours`) et filtres de statut (`Toutes`, `En cours`, `Livrées`, `Échouées`, `Annulées`). Bouton « Consulter le détail de … » ouvrant une modale complète : statut, dates clés, adresses avec liens Google Maps, colis (si `driverId` encore présent et détail accessible), chronologie complète et rappel sur la preuve serveur.
- **Incidents** : chargés via `GET /driver/incidents` uniquement lorsque l'onglet Incidents est activé (`refetchInterval` 30 s quand visible), filtres `Tous` / `À traiter` / `Résolus`, badges « En traitement » / « Résolu », motif associé éventuel, colis concerné, texte du signalement et **réponse du centre logistique** (`resolution.note` et date) lorsque l'incident est résolu.

### Onglet Profil (`ProfileView`)
- Affiche la fiche livreur réelle (initiales, identifiant de fiche, statut de vérification, véhicule et capacité, zones desservies, activation, documents enregistrés `kind` / `reference`, téléphone cliquable et e-mail du compte authentifié).
- Contrôle de disponibilité explicite **« Disponible » / « En pause »** (`POST /driver/availability`), désactivé côté interface en cas de course active (`busyCourse`) ou `ON_MISSION` — le domaine `setAvailability` ne bloquant à lui seul que `SUSPENDED` pendant une course.
- Règles terrain (preuve par code, protection des données destinataires, pas d'engagement de gain inventé), rappel de confidentialité GPS et bouton « Se déconnecter » (`useLogout`).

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
| Géolocalisation temps réel partagée | l'app livreur lit la position GPS **en local sur le téléphone** (consentement navigateur, non envoyée à l'API, partage manuel possible) ; le suivi en direct par le centre logistique nécessiterait un endpoint d'ingestion serveur, le stockage horodaté borné et la diffusion vers la console |
| Géocodage et itinéraires de production | l'app utilise les services publics **Nominatim** (géocodage à la demande uniquement, limité à ~1 req/s et mis en cache) et **OSRM de démonstration** (`router.project-osrm.org`), sans clé ni SLA ; en production réelle, prévoir un service auto-hébergé ou contractualisé (fonds de tuiles compris) et l'itinéraire multi-points |
| Preuve photo | stockage média, signature/upload sécurisé, contrôle qualité |
| Reprise d'une mission `FAILED` terminal | le livreur n'a aucune action sur `FAILED` ; le domaine accepte `RESCHEDULE` par `OPERATOR`/`SYSTEM` (lorsqu'un premier échec non terminal n'a pas déjà relancé la mission, ou à la demande de l'opérateur), mais la console admin n'expose pas de bouton de réouverture (parcours console actuel : nouvelle mission, ou réaffectation/création) |
| Notifications destinataire | canal e-mail/SMS/push (transmission du code de remise) |
| Zones et tarifs de livraison | périmètre de lancement limité à la région de Dakar (`config-country.coverage.launch`), mais aucun contrôle géographique n'est encore appliqué aux adresses ni aux affectations ; découpage communal et grille tarifaire à définir |
| Planification / tournées | optimisation de tournée (aucune IA décisionnaire) |

## 10. Tests (exécutés)
- `packages/delivery/src/delivery.test.ts` (20) : états, affectation/capacité, collecte, preuve, tentatives, retours, liaison/déliaison/réaffectation et garde `ON_MISSION`.
- `packages/db/src/logistics.test.ts` (5, PGlite) : contraintes, FK `drivers_account_fk`, immuabilité, unicité d'affectation.
- `packages/db/src/pg-delivery-store.test.ts` (2, PGlite) : cycle complet → `flush()` → rehydratation par un nouveau service, réaffectation/déliaison et sérialisation des écritures.
- `packages/api/src/delivery-api.test.ts` (4) : création compte+fiche en une étape, rôle `DRIVER`, réaffectation/déliaison par e-mail, parcours admin+livreur, isolation, pont jusqu'à `SellerOrder = DELIVERED`.
- `apps/admin` (20, dont `logistics` via Dispatch) et `apps/driver` (**23** : `src/driver.test.tsx` (11 : 4 historiques conservés + parcours complet acceptation → arrivée → collecte par checkbox → départ → code refusé en un seul `alert` puis code accepté → badge « Terminée », refus motivé qui retire la mission sans requête de détail 404, échec non terminal relancé, signalement d'incident et suivi des incidents résolus/en traitement, filtres et modale de détail d'Activité, carte complète sans appel externe avant clic puis géocodage Nominatim et itinéraire OSRM simulés sur clic, changement de disponibilité dans Profil, Leaflet mocké en jsdom ; `src/lib/mission-utils.test.ts` (6) ; `src/lib/geo.test.ts` (6 : distances, liens Google/Waze selon véhicule, échappement HTML, Nominatim/cache/gestion d'erreur HTTP, conversion OSRM)).
- `e2e/30-logistics.spec.ts` (7) : commande payée → colis/mission → affectation → console admin → parcours livreur (code de remise) → `DELIVERED` ; sécurité 401/403 ; axe WCAG A/AA et débordement horizontal (desktop + mobile).

## 11. Lancer
`pnpm dev` démarre l'API (:3000), la boutique (:5173), le vendeur (:5174), l'admin (:5175) et le **livreur (:5176)**. En `DEV_MODE=1`, un livreur d'essai est seedé : compte `DRIVER` `livreur@nakul.test` (mot de passe `dev-password-123`) relié à la fiche « Livreur Test » vérifiée et disponible. La console se connecte avec `logistique@nakul.test` (rôle LOGISTICS). Ajouter `PERSISTENCE=postgres` et `DATABASE_URL=...` pour activer la persistance PostgreSQL.
