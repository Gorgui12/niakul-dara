# Repositionnement : marketplace généraliste

ÑAKUL DARA est une marketplace généraliste multi-vendeurs. L'ameublement, la décoration et le placement dans une pièce sont des **domaines possibles parmi d'autres**, pas l'identité du produit.

## 1. Audit initial (avant correction)
**Déjà cohérent** : commandes multi-vendeurs, stock, paiement, livraison, après-vente, administration, boutiques ; `dimensionsMm` déjà facultatif ; filtres prix/vendeur/stock génériques ; recherche et catégories servies par l'API.
**Ce qui enfermait dans l'ameublement** (cause, pas symptôme) :
1. Catégorie = **texte libre** sur le produit : aucune taxonomie, aucun sous-niveau, aucun attribut ; les catégories n'existaient que par les produits.
2. **Aucun modèle d'attributs** : la seule caractéristique structurée était les dimensions (un concept de meuble), affichée partout.
3. Jeu de démonstration **100 % ameublement** (Salon, Chambre, Cuisine, Rangement, Bureau).
4. Accueil, titres SEO, `layout`, pied de page, À propos, FAQ, recherche (« canapé, table, lit »), guides : tous orientés « meubles / intérieur / dimensions ».
5. Composants : `ProductVisual` devinait une silhouette de meuble **par expression régulière sur le nom du produit** ; `HeroArt` dessinait un canapé coté ; JSON-LD publiait toujours « état neuf ».
6. Formulaire vendeur : catégorie en texte libre, dimensions proposées à tous, texte « matériaux ».
7. Fiche produit : conseil « mesurez votre pièce » dès qu'il y avait des dimensions.
**Réutilisable** : paquets `catalog` et `spatial` (placement dimensionnel déterministe) conservés comme **module spécialisé**, non touchés.
**À préserver et préservé** : toute la chaîne commande/paiement/livraison/SAV, l'espace vendeur, l'admin, les URL `/categories/salon` etc.

## 2. Ce qui a été changé dans le code
- `packages/marketplace/src/taxonomy.ts` : **taxonomie pilotée par les données** — 13 familles, sous-catégories (Smartphones, Audio, Mode femme/homme, Salon, Chambre…), attributs par catégorie avec héritage du parent, types `text | number | enum | boolean`, unité, options, `filterable`, `recommended`, alias pour les anciens libellés.
- `Product` : `categoryId` (au lieu du texte libre), `brand`, `attributes`. **Aucun attribut n'est obligatoire** ; « recommandé » sert seulement à signaler une fiche incomplète.
- Filtres **contextuels** : facettes d'attributs/marques calculées sur le périmètre de la catégorie (seulement des valeurs réellement présentes) ; un filtre d'attribut n'est appliqué que s'il appartient à la catégorie demandée.
- Recherche transverse : titre, marque, catégorie, description, attributs ; sans accents ; tous les mots doivent correspondre ; pertinence titre > marque/catégorie > reste. **Ce n'est pas une recherche sémantique** (voir §5).
- Gestion admin des catégories (permission `catalog.categories`, rôles SUPER_ADMIN et CATALOG_MODERATOR) : créer, renommer, réordonner, activer/désactiver ; motif obligatoire pour désactiver ; audit avant/après ; aucun produit supprimé ni déplacé.
- Boutique : accueil généraliste (recherche centrale, rayons issus du catalogue réel, nouveautés), catégories à deux niveaux, fiches avec tableau de caractéristiques, filtres par catégorie, SEO (fil d'Ariane complet, JSON-LD marque/propriétés/état **seulement si renseignés**), guides d'achat variés.
- Espace vendeur : catégorie par liste (serveur), caractéristiques selon la catégorie, dimensions **seulement** si la catégorie le permet, aide « attributs conseillés manquants » (contrôle automatique, **pas de l'IA**).
- Données de démonstration : 20 produits dans 13 familles, marques **fictives**, boutiques « (démo) », aucun avis ni statistique inventés.

## 3. Capacités enrichies (AR, essayage, configurateur)
Une catégorie déclare ce qu'elle **peut** accueillir (`capabilities`) ; un produit n'a l'expérience que si les **données exigées** existent.
| Capacité | Éligibilité | Donnée exigée | État |
|---|---|---|---|
| `spatial_placement` (placer dans une pièce) | Maison et ameublement, Électroménager | dimensions | **Calculée par le serveur** (`experiences`) ; le module de pièce lui-même est une bibliothèque + démo (`packages/spatial/demo`), pas branché à la boutique |
| `virtual_try_on`, `ar_view`, `color_preview`, `size_guide` | Mode, Chaussures, Maison, Téléphones | modèles 3D / médias / tableaux de tailles | **Préparées architecturalement seulement** : aucune donnée ni composant |
La réalité augmentée n'est jamais présumée : une image ne suffit pas, et aucun rendu n'est présenté comme fidèle sans dimensions.

## 4. IA : ce qui existe vraiment
| Niveau | Contenu |
|---|---|
| 1. Opérationnel | **Aucune fonction d'IA générative en service.** Existent des contrôles déterministes : attributs conseillés manquants, fiche incomplète (admin), détection de retards/anomalies (priorités du tableau de bord), filtres et suggestions réels |
| 2. Réalisable avec l'infrastructure actuelle | Classification des cas d'opérations par règles ; complétude de fiche ; comparaison structurée de produits d'une même catégorie (les attributs sont maintenant structurés) |
| 3. Nécessite un service externe / coûts | Recherche sémantique et multilingue (embeddings + index), rédaction de fiches, amélioration d'images, assistance conversationnelle, modération assistée, analyse d'incidents |
| 4. À préparer seulement | Points d'intégration : `Product.attributes` et la taxonomie sont la base de recommandations et de comparaisons ; toute IA devra passer par les **mêmes contrôles d'autorisation** que l'API (aucun contournement des droits ni des contrôles financiers) |
Principe : l'IA propose, un humain ou une règle serveur valide tout effet sur prix, stock, commandes, finances.

## 5. Recherche : ce qui fonctionne réellement
Mots-clés sur tout le catalogue (titre, marque, catégorie, description, attributs), insensible aux accents et à la casse, tous les mots requis. **Pas de tolérance aux fautes de frappe, pas de sémantique, pas de multilingue** : il n'existe ni moteur de recherche ni embeddings dans le dépôt.

## 6. Migration
Les produits sont en mémoire (aucune table produit dans `packages/db`) : **aucune migration de données de production n'est nécessaire**. Correspondance des anciens libellés (alias) : Salon, Chambre, Rangement, Bureau → sous-catégories de « Maison et ameublement » ; « Cuisine » → « Cuisine et salle à manger » ; « Déco » → « Décoration ». Un libellé inconnu est **refusé** (message clair) : l'import CSV du vendeur doit utiliser un nom ou alias connu. Lors du passage à PostgreSQL : table `categories` (id, parent_id, name, order, active), colonnes `category_id`, `brand`, `attributes jsonb` ; définitions d'attributs en table ou fichier versionné.

## 7. Décisions métier à clarifier (non inventées)
- Liste définitive des familles et sous-catégories pour le lancement, et vendeurs disponibles par famille.
- Produits soumis à conditions (alimentaire, cosmétiques, électronique : garanties, normes, conditions de retour par famille).
- Attributs réellement exigés par famille (aujourd'hui aucun n'est bloquant) et unités.
- Politique de livraison par famille (volume/poids : gros électroménager, meubles) : le modèle actuel a un tarif de livraison unique.
- Traduction des catégories (wolof/anglais) : non faite ; le modèle accepte un nom par catégorie.
- Variantes (taille, couleur) : non prises en charge par le système de commandes ; ce sont des attributs d'information, pas des variantes achetables.

## 8. Tests
`packages/marketplace/src/taxonomy.test.ts` (11) ; API `shop-api.test.ts` (+2) ; admin (+2) ; vendeur (+1) ; boutique (+1) ; `e2e/05-marketplace-generaliste.spec.ts` (8).
