# ÑAKUL DARA

Marketplace généraliste multi-vendeurs lancée dans la **région de Dakar** (Sénégal) (téléphones, informatique, mode, beauté, maison, électroménager, sport…), construite sur un noyau indépendant du pays
(principe **CORE ≠ COUNTRY** : tout ce qui est propre au Sénégal vit dans `config-country`).

## État du projet

Logique métier de référence **en mémoire**, testée , avec le schéma PostgreSQL qui impose les mêmes
invariants. L'encaissement réel passe par **UnitechPay** (Wave + Orange Money) ; la livraison du dernier
kilomètre par l'**application livreur interne**. L'automatisation La Poste et PayDunya sont reportées en v2 ; la
revue juridique est en attente et les services ne sont pas encore branchés sur la base.
Voir `docs/MISE-EN-PRODUCTION.md`.

## Packages

| Package | Rôle |
|---|---|
| `config-country` | Configuration Sénégal : périmètre de lancement (région de Dakar) et feuille de route d'extension, XOF, fuseau, commission, délais, moyens de paiement UnitechPay, retraits |
| `domain` | Machine à états de la sous-commande vendeur, acteurs et preuves exigées |
| `ledger` | Comptabilité en partie double : immuable, idempotente, soldes dérivés (ventilés par devise) |
| `finance` | Noyau financier : devises/précision, commissions versionnées, lots de reversement, remboursements plafonnés, rapprochement |
| `catalog` / `inventory` | Modèle dimensionné (mm) pour le module spécialisé de placement dans une pièce ; stock sans survente |
| `spatial` | Géométrie de pièce, compatibilité dimensionnelle déterministe, budget indicatif |
| `payments` | Prestataires : adaptateur UnitechPay (Wave/Orange Money), webhooks signés, dédoublonnage, anomalies, réconciliation |
| `fulfillment` | Suivi transporteur, code de livraison (haché), 2 tentatives puis retour vendeur |
| `delivery` | Logistique du dernier kilomètre : livreurs, colis, missions, preuve par code, incidents |
| `aftersales` | Retours, remboursements (réserve), litiges, verrou de reversement |
| `operations` | Centre d'opérations : file de cas, SLA, rôles, quatre yeux, audit chaîné |
| `support` | Centre de support : dossiers client/vendeur, cycle de vie, priorités, SLA, médiation (décision + quatre yeux + exécution), base d'aide |
| `db` | Migrations PostgreSQL, ledger et registres persistants (testés sur PGlite) |
| `api` | Serveur HTTP : webhooks, jetons signés, endpoints d'opérations, limitation de débit |

## Principes qui ne se négocient pas

1. **Argent en entiers** (unité mineure), jamais de flottants.
2. **Ledger immuable** : on contre-passe, on ne corrige jamais. Soldes dérivés des écritures.
3. **Idempotence partout** : un événement rejoué ne produit jamais un second effet.
4. **Aucune IA ne décide d'un litige ni d'un mouvement d'argent** : elle propose, un humain décide.
5. **Quatre yeux** au-dessus d'un seuil, avec un approbateur différent (imposé aussi par la base).
6. **Preuves avant transitions** : une livraison sans preuve valide ne passe pas.
7. **Défense en profondeur** : les invariants sont dans le code ET dans la base.

## Démarrer

```bash
pnpm install
npx tsc -b          # vérification de types de tout le monorepo
npx vitest run      # tous les tests
```

### Lancer en local (API + boutique + vendeur + admin + livreur)

Prérequis : Node 22 ou plus et pnpm.

```bash
pnpm install
pnpm dev            # API :3000, boutique (Next.js) :5173, vendeur (Vite) :5174, admin (Vite) :5175, livreur (Vite) :5176
```

| Application | URL | Compte de test (mot de passe `dev-password-123`) |
|---|---|---|
| Boutique (acheteur) | http://localhost:5173 | `acheteur@nakul.test` (ou créer un compte) |
| Espace vendeur | http://localhost:5174 | `vendeur1@nakul.test`, `vendeur2@nakul.test`, `vendeur3@nakul.test` (boutique en attente) |
| Administration | http://localhost:5175 | `admin@nakul.test` (Centre logistique : `logistique@nakul.test`) |
| Application livreur | http://localhost:5176 | `livreur@nakul.test` (compte `DRIVER` relié à la fiche « Livreur Test ») |

`pnpm dev` démarre en **mode test** (`DEV_MODE=1`) : jeu d'essai **fictif** (produits, prix, boutiques), faux prestataire
de paiement et livraison simplifiée. Sur la page d'une commande, les boutons « Simuler un paiement réussi / un échec »
envoient au serveur une notification signée par le faux prestataire (même chemin que le vrai webhook : signature,
dédoublonnage). La **logistique du dernier kilomètre est réelle** (voir `docs/LOGISTICS.md`) : le Centre logistique
(`/repartition`) crée colis et missions, l'application livreur (:5176) exécute les transitions avec validation serveur du
code de remise ; le bouton admin « Avancer le colis » ne subsiste que pour l'ancien flux de colis simplifié du noyau
marketplace. Rien des routes `/dev/*` n'existe hors mode test (404 sinon). Tout est en mémoire : un redémarrage efface les
données.

La boutique (Next.js, `API_URL`) et les apps vendeur/admin/livreur (`VITE_API_URL`) proxifient `/api` et `/dev` vers l'API (voir `apps/*/.env.example`) : le cookie de session
reste « first-party ». Variables de l'API : `.env.example` à la racine. En `NODE_ENV=production` le serveur
**refuse le prestataire factice** : il faut `PAYMENT_PROVIDER=unitechpay` et `UNITECHPAY_API_KEY` (voir
`docs/UNITECHPAY.md`).

### Vérifier

```bash
npx tsc -b              # types du cœur et de l'API
pnpm typecheck:web      # types des apps
npx vitest run          # tests du cœur, de la couche boutique et de l'API (367)
pnpm test:web           # tests des apps et du client API (102)
pnpm build              # build de production des apps
# E2E (75 tests : 8 marketplace généraliste, 11 SEO sur HTML brut, 16 UX/accessibilité, 13 espace vendeur, 8 parcours d'achat, 12 administration, 7 logistique ; build de production de la boutique ; ports 3100/5173-5176 libres) :
pnpm exec playwright install chromium   # une fois
pnpm e2e
# Dans un environnement où Chromium est déjà installé : PLAYWRIGHT_CHROMIUM_PATH=/chemin/vers/chrome pnpm e2e
```

Écrans de démonstration autonomes (sans serveur) : `packages/spatial/demo/plan.html`, `packages/operations/demo/centre-operations.html`.

Contrat HTTP, audit des fonctionnalités et limites : `docs/API.md`. Espace vendeur : `docs/SELLER-CENTER.md` (définitions, contrats, manques) et `docs/AUDIT-SELLER.md`.

## Décisions confirmées

- Périmètre géographique : **région de Dakar uniquement au lancement** (`coverage.launch` dans `config-country`), avec extension progressive — tout le Sénégal → Afrique de l'Ouest → Afrique → monde (`coverage.roadmap`). Le périmètre est exposé par `GET /api/v1/config` ; aucun blocage des adresses hors Dakar n'est encore appliqué au checkout ni à la logistique.
- Logistique : **application livreur interne** (`@nakul/delivery`) au lancement ; automatisation **La Poste Sénégal reportée en v2**.
- Paiement à la livraison : **non disponible au lancement**.
- Prestataire de paiement : **UnitechPay** (Wave + Orange Money). **PayDunya reporté en v2**. **ÑAKUL DARA détient les fonds** (point juridique ouvert : `docs/NOTE-AVOCAT.md`).
- Reversements vendeurs : demandes gouvernées (lots, quatre yeux) ; la **transmission n'est pas un paiement** et la revue juridique n'est pas conclue.

## Documents

- `docs/SEO.md` : architecture SEO, limites, mesures, Search Console
- `docs/STOREFRONT-DEPLOIEMENT.md` : variables, déploiement, bascule
- `docs/NOTE-AVOCAT.md` : questions à soumettre à un juriste
- `docs/UNITECHPAY.md` : intégration Wave/Orange Money (initiation, webhook, signatures, limites)
- `docs/QUESTIONS-LA-POSTE.md` : informations à obtenir de La Poste (v2)
- `docs/CHECKLIST-PAYDUNYA.md` : préparation de PayDunya (v2)
- `docs/MISE-EN-PRODUCTION.md` : ce qui reste avant d'accepter un vrai paiement
- `docs/LOGISTICS.md` : logistique du dernier kilomètre (livreurs, colis, missions, pont, contrats, manques)
- `docs/FINANCIAL-CORE.md` : noyau financier (devises, commissions versionnées, lots de reversement, remboursements, rapprochement, décisions et limites)
- `docs/ADMIN-CENTER.md` : console support (dossiers, médiation, base d'aide) — section 4


## Administration
Voir `docs/ADMIN-CENTER.md` (permissions, indicateurs, contrats, sécurité, non branché) et `docs/AUDIT-ADMIN.md`. Comptes de test (`DEV_MODE=1`, mot de passe `dev-password-123`) : `admin@` (super admin), `auditeur@`, et les comptes de personnel `*@nakul.test` du seed.

## Marketplace généraliste
Voir `docs/MARKETPLACE-GENERALISTE.md` : audit du positionnement, taxonomie et attributs pilotés par les données, capacités IA/AR (ce qui existe et ce qui est préparé), migration, décisions métier à clarifier.

## Logistique du dernier kilomètre
Voir `docs/LOGISTICS.md` : module `@nakul/delivery` (livreurs, colis, missions, preuve par code), pont vers les commandes vendeur, Centre logistique (`/repartition`) et application livreur (:5176). Comptes de test : `logistique@nakul.test` (console), `livreur@nakul.test` (application livreur).
