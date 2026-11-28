# Seller Center — ÑAKUL DARA

Application `apps/seller` (Vite, React 18, react-query, react-hook-form + zod, Tailwind), mobile-first. Toutes les données viennent de l'API ; aucune valeur n'est inventée.

## Modules disponibles
Tableau de bord · Profil boutique · Catalogue (liste, filtres, actions groupées, fiche, import/export CSV, **import Jumia .xlsx/.csv**) · Stock (ajustements motivés, historique) · Commandes (liste, détail, actions) · Finances (soldes, transactions) · Réclamations et support (dossiers liés à ses colis : lecture, réponse, demande d'intervention) · Analyses · `/bientot` (fonctions indisponibles).

## Définitions
- **Montants** : entiers en unité mineure (FCFA), devise fournie par l'API.
- **Chiffre d'affaires (période)** : somme des sous-totaux des colis payés non remboursés dans la période, fuseau Africa/Dakar. Ce n'est **pas** un solde.
- **En attente (`SELLER_PENDING`)** / **Disponible (`SELLER_AVAILABLE`)** : lus dans le registre, jamais recalculés côté client.
- **Réglé** : colis dont le règlement est posté au registre (clé d'idempotence `settle:<colis>`).
- **Gains** : `RECORDED` (lus au registre, commission du jour du règlement), `ESTIMATE` (provisoire, taux actuel de 10 %), `NONE`. Les estimations sont signalées « provisoires ».
- **Taux** : `null` affiché « — » si le dénominateur est nul. Pas de variation inventée (la période précédente est fournie telle quelle).
- **Versé** : colis dont le lot de reversement est `PAID` (référence prestataire enregistrée). Une **demande** de reversement crée un lot `DRAFT` ; la transmission par l'admin **n'est pas** un paiement, et rien n'est confondu avec « disponible ».

## « À traiter maintenant » — règles de priorité fixes
1. Priorité 1 (un client ou de l'argent attend) : commandes à accepter/refuser, livraisons en difficulté, réclamations.
2. Priorité 2 (bloque des ventes) : commandes à préparer, produits en rupture, produits rejetés.
3. Priorité 3 (amélioration) : stocks faibles (≤ seuil du produit), fiches à enrichir (< 20 caractères), profil incomplet.
Tri : priorité, puis nombre décroissant. Un élément à zéro n'apparaît pas.

## Contrats API (rôle SELLER, boutique validée sauf `me`/`store`)
| Route | Rôle |
|---|---|
| GET `/seller/me` · PATCH `/seller/store` | boutique, étapes de profil ; la validation reste décidée par l'admin |
| GET `/seller/summary?from&to` | KPI, série par jour, répartition, top produits, « À traiter » |
| GET `/seller/catalog` | `q, status, stock, sort, limit, offset` |
| POST `/seller/products` · PATCH `/seller/products/:id` | création / édition ; `expectedUpdatedAt` → 409 en cas de conflit ; SKU unique par boutique |
| POST `/seller/products/bulk` | publier / dépublier groupé, résultat par ligne |
| POST `/seller/products/import` | CSV, `dryRun` possible, import partiel signalé ligne par ligne |
| GET `/seller/stock` · GET `/seller/stock/moves` · POST `/seller/products/:id/stock` | niveaux, journal en ajout seul, ajustement avec motif obligatoire |
| GET `/seller/orders` · GET `/seller/orders/:id` · POST `/seller/orders/:id/(accept\|reject\|prepare\|ready)` | filtres, détail avec historique, actions validées par la machine d'états |
| GET `/seller/finance` · GET `/seller/finance/transactions` | soldes du registre ; mouvements |
| GET `/seller/payouts` · POST `/seller/payouts` | colis éligibles (avec motifs de blocage) ; demande de reversement (`{itemIds}`) créant un lot `DRAFT` |
| GET `/seller/claims` | réclamations de ses colis, lecture seule |
| GET `/seller/support` · GET `/seller/support/tickets`(+`:id`) | dossiers de support rattachés à ses colis (filtrés par boutique) |
| POST `/seller/support/tickets/:id/messages` · `/:id/escalate` | répondre à un dossier · demander une intervention du support (motif obligatoire) |

## Import depuis Jumia Vendor Center (JVC)
« Produits → Importer depuis Jumia » (`/produits/import-jumia`) lit un export JVC **`.xlsx` ou `.csv` tel quel** (sans conversion préalable), dans le navigateur : rien n'est envoyé avant l'étape finale.
1. Détection des colonnes JVC (`Name_FR` prioritaire sur `Name`, `SellerSKU`, `PrimaryCategory`, `Brand`, `storage_capacity`, `system_memory`, `display_size`, `variation`, `color_FR`…). Un fichier sans titre ni référence/catégorie/marque est refusé.
2. Rapprochement des catégories : chaque catégorie Jumia reçoit une proposition parmi la taxonomie de la plateforme (mots-clés, alias, recouvrement de tokens) ; le vendeur peut la changer. Un produit sans catégorie bloque la vérification.
3. Caractéristiques converties **seulement si le libellé JVC existe dans les options de la catégorie cible** : couleur, stockage, RAM, taille d'écran, état ; unités normalisées (`GB`→`Go`, `TB`→`To`) ; valeurs non valides ignorées, jamais inventées.
4. Prix et stock : **absents de l'export JVC**, saisis par le vendeur (valeurs par défaut appliquées puis ajustement ligne par ligne). La vérification (dryRun) reste bloquée tant qu'une ligne manque de titre, catégorie, prix ou stock.
5. Vérification puis import réel (`POST /seller/products/import`), 500 lignes maximum, références en double refusées ; rapport ligne par ligne téléchargeable. La plateforme n'ayant pas encore de variantes, **chaque ligne JVC devient un produit** (variantes aplaties).
Le même rapprochement est utilisable hors ligne pour de gros catalogues : `pnpm tsx scripts/jvc-convert.ts <fichier.xlsx|csv> [sortie.csv] [--sheet "Nom"] [--all]` produit un CSV au format d'import classique (prix/stock vides à compléter) et un rapport des lignes à corriger. Le package partagé `@nakul/jumia-import` (CSV, ZIP/XLSX minimal, lecture JVC) est sans dépendance externe.

## Sécurité
Toute ressource est filtrée par la boutique de l'utilisateur côté serveur (id étranger → 404) ; rôle BUYER → 403 ; boutique non validée → blocage explicite. Coordonnées client masquées une fois la commande close. Export CSV neutralisant les formules (`=`, `+`, `-`, `@`). Session expirée gérée par un composant commun.

## Accessibilité et performance
Navigation clavier, `<dialog>` pour confirmations, graphiques SVG avec résumé texte et tableau de données, filtres dans l'URL. axe-core : aucune violation grave ou critique (desktop et mobile, toutes les pages). Aucun défilement horizontal à 393 px.

## Contrats manquants (non simulés)
| Fonction | Ce qu'il faut côté plateforme |
|---|---|
| Photos produit | stockage média, upload sécurisé, ordre/image principale |
| Variantes | modèle avec SKU, prix, stock, image par variante |
| Promotions / prix barrés | moteur de promotions validé serveur |
| Avis clients | collecte après livraison, modération, droit de réponse |
| Messagerie | conversations liées aux commandes |
| Retours/litiges détaillés | **dossiers de support disponibles** (messages, pièces, décision côté plateforme) ; le vendeur répond et demande une intervention, il ne décide pas |
| Versements | demande de retrait (colis éligibles/motifs), lots avec statuts et échecs ; **moyens de paiement vérifiés à venir**, aucun prestataire réel |
| KYC | dépôt de justificatifs, statuts, motifs |
| Équipe et rôles | membres, permissions serveur, multi-boutiques |
| Transporteur | étiquettes, suivi, incidents (collecte simulée en test) |
| Notifications | canal e-mail/SMS/push, préférences |
| Assistant IA | service backend à droits stricts par vendeur |

## Tests
`npx vitest run` (marketplace : 18 tests Seller Center), `pnpm test:web` (seller : 45), E2E `e2e/20-seller-center.spec.ts` (parcours A–F, mobile, axe). Voir le README pour les commandes.
