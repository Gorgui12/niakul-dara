# Audit du storefront (état au départ de la mission « Excellence »)

Base : Next.js 14.2.35 (App Router), monorepo pnpm, API framework-free, 253 tests cœur + 32 tests apps + 19 E2E verts.

## Ce qui fonctionne et est protégé (non régressif)
Parcours achat complet (catalogue → panier → commande → paiement test → suivi), sessions cookie first-party, idempotence, SEO technique (métadonnées, JSON-LD, sitemap, robots, redirections), isolation acheteur/vendeur, modération admin avec invalidation du cache. Les contrats API existants sont conservés ; les extensions sont additives.

## Problèmes, par impact
1. **Blocages fonctionnels** : aucun. Limites du backend : pas d'images produit, pas de carnet d'adresses, pas de favoris serveur, pas d'avis, pas de sous-catégories ni de marques, frais de livraison forfaitaires (pas de zones).
2. **Confiance / conversion** : réassurance absente de la fiche produit (livraison, retours, paiement), pas de rappel du vendeur ni du délai ; panier sans message clair sur les montants provisoires ; checkout sans sélecteur de quartier/repère ; pas de validation souple du téléphone.
3. **Navigation** : header unique sans menu mobile ni catégories ; recherche sans suggestions ; pas de filtres (prix, vendeur, disponibilité) ni de tri « nouveautés » ; pas de favoris.
4. **Faiblesses visuelles** : look « dashboard SaaS » (cartes blanches bordées, bleu Tailwind par défaut, police Inter par défaut), pas de tokens centralisés, pas d'identité propre.
5. **SEO** : base solide ; manque de maillage depuis l'accueil, pas de contenu éditorial en vitrine.
6. **Performance** : bonne en laboratoire (voir docs/SEO.md §9) ; aucune image à optimiser ; composants clients à garder minces.
7. **Accessibilité** : pas de lien d'évitement, focus par défaut navigateur, pas de tiroir/modale accessible, pas d'`aria-live` pour les messages d'erreur dynamiques, `prefers-reduced-motion` non traité.
8. **Maintenabilité** : composants UI partagés dans `@nakul/ui` mélangés avec ceux du back-office ; pas de bibliothèque propre au storefront ; tests de composants limités au panier/analytics.

## Décisions
- Identité propre au storefront dans `apps/storefront/src/ui` (tokens CSS + Tailwind), sans casser `@nakul/ui` utilisé par vendeur/admin.
- Extension additive de l'API : filtres (prix, vendeur, disponibilité), tri nouveautés, suggestions, facettes. Pas de contrat existant modifié.
- Favoris : stockés **sur l'appareil** (identifiants seulement), annoncés comme tels ; pas de favoris serveur simulés.
- Pas d'avis, de promotions, de compteurs ni de popularité : le modèle n'en contient pas.
