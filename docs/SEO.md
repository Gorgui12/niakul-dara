# SEO de la boutique ÑAKUL DARA (Next.js)

> Une implémentation technique SEO **n'est pas** un classement garanti. Ce document décrit ce qui est en place, ce qui a été vérifié, et ce qui reste à faire avec un vrai domaine.

## 1. Architecture

- `apps/storefront` : Next.js 14.2 (App Router, React 18, TypeScript strict). Rendu serveur par défaut ; composants clients uniquement pour l'interactif (achat, panier, paiement, compte).
- Le backend reste la source de vérité (prix, stock, commandes, paiements, droits). Le site ne calcule aucun montant : le panier local ne contient que des identifiants et des quantités, le serveur recalcule.
- Données publiques lues par le serveur Next via `src/lib/api.ts` (`server-only`), cache de données 60 s, étiquette `catalog`.
- **Fraîcheur prix/stock** : l'API notifie `POST /api/revalidate` (secret partagé, comparaison à temps constant) à chaque changement du catalogue (création, modération, modification, vente) → `revalidateTag("catalog")`. Le délai de 60 s sert de filet de sécurité. De plus, l'îlot client `ProductBuy` relit prix et stock en direct : l'acheteur ne voit jamais une valeur périmée au moment d'acheter, et le serveur revérifie de toute façon à la commande.
- Pages : produit, vendeur et guides en SSG/ISR (`generateStaticParams` vide, génération à la première visite) ; accueil, catégories, recherche et sitemap rendus à la demande (données en cache) pour ne pas dépendre de l'API au moment du build.

## 2. URL et redirections

| URL | Rôle |
|---|---|
| `/`, `/categories`, `/categories/[slug]`, `/produits/[slug]`, `/vendeurs/[slug]`, `/guides`, `/guides/[slug]`, `/aide`, `/aide/[slug]` | pages publiques indexables (le centre d'aide n'expose que les articles **publiés**) |
| `/livraison`, `/retours-remboursements`, `/a-propos`, `/contact`, `/faq` | pages d'information indexables |
| `/mentions-legales`, `/cgv`, `/confidentialite` | **noindex** tant que les textes ne sont pas rédigés par un juriste (placeholders « [À COMPLÉTER…] ») |
| `/recherche` | noindex,follow (recherche interne, espace infini de combinaisons) |
| `/panier`, `/commande`, `/commandes`, `/connexion`, `/inscription` | noindex, interdits dans robots.txt |

Slugs : générés depuis le nom (sans accents, minuscules, tirets), uniques, stables (ne changent pas si le prix ou la description change).
Redirections permanentes (308) : `/produits/<id>` → `/produits/<slug>` ; `/categories/Salon` → `/categories/salon` ; `/produits?search=x` → `/recherche?q=x` ; `/produits?category=x` → `/categories/x` ; `/produits` → `/categories`.

## 3. Canoniques, filtres, pagination (pas d'explosion de pages)

- Catégorie, page 1 : canonique sans paramètre. Page n : auto-canonique `?page=n` (indexable car le contenu diffère). Page au-delà de la dernière : 404.
- Tri et filtres (`sort`, `minPrice`, `maxPrice`, `store`, `inStock`) : toute variante filtrée ou triée est `noindex,follow` avec canonique vers la page de base ; liens de tri/filtre en `rel="nofollow"`. Les paramètres sont validés côté serveur (valeurs inconnues ignorées). La pagination seule reste indexable.
- `/favoris` (favoris stockés sur l'appareil) et `/compte` : `noindex` et `Disallow` dans robots.txt.
- Recherche interne : noindex. Aucune page SEO n'est créée pour un produit ou une catégorie inexistants (404 réel + noindex).
- Un produit inexistant, refusé en modération ou retiré renvoie **HTTP 404** avec `noindex`.

## 4. Métadonnées

`generateMetadata` produit titre, description, canonique, Open Graph et Twitter à partir des données réelles de l'API. Aucune donnée privée n'apparaît dans les métadonnées.

- Titre produit : `Prix <montant> FCFA — <titre du produit>` (`productTitle` dans `src/lib/seo.ts`) ; `og:image:alt` reprend le titre réel renvoyé par l'API.
- Image Open Graph par défaut : `src/app/opengraph-image.tsx`, reprise par les pages qui ne définissent pas la leur ; catégories et guides la déclarent explicitement.
- L'image Open Graph d'un produit utilise la photo principale si le vendeur en a téléversé une, recadrée en `1200×630` par transformation Cloudinary (`c_fill,g_auto,w_1200,h_630,q_auto,f_jpg`) pour correspondre aux dimensions déclarées ; sinon elle retombe sur l'image générée par `next/og` (titre, prix, vendeur). Les deux routes `opengraph-image` déclarent `runtime = "edge"` pour éviter un échec de chargement des polices au prerender sur Windows.

## 5. Données structurées (JSON-LD)

| Type | Où | Source |
|---|---|---|
| Organization, WebSite | toutes les pages | constantes du site (pas de `SearchAction`, que Google ne prend plus en charge) |
| BreadcrumbList | catégorie, produit, vendeur, guides | chemin réel affiché |
| Product + Offer | page produit | uniquement l'API : nom, description, SKU, catégorie, dimensions, prix en XOF, disponibilité (InStock/OutOfStock), vendeur |
| Article | guides | titre, dates de publication/mise à jour réelles |

**Jamais** : note, avis, marque, GTIN, image, livraison ou retours inventés. Sérialisation sûre (`<`, `>`, `&`, U+2028/2029 échappés), testée avec un contenu hostile.
**Limite d'éligibilité** : les résultats enrichis « produit/marchand » de Google demandent en pratique une image, souvent des informations de livraison et de retour structurées (OfferShippingDetails, MerchantReturnPolicy) et peuvent exiger un compte Merchant Center. `image` n'est publié que si une photo a été téléversée ; sans photo, la page reste valide pour Schema.org mais **n'est pas garantie** d'obtenir un résultat enrichi. Aucune FAQ en JSON-LD (Google a restreint ces résultats). À valider avec le Test des résultats enrichis une fois le domaine public (outil non exécutable ici).

## 6. robots.txt et sitemap

- `robots.txt` (natif Next) : interdit `/panier`, `/commande`, `/commandes`, `/connexion`, `/inscription`, `/api/`, `/dev/` ; **ne bloque pas** `/_next/` (rendu) ; annonce `/sitemap.xml`.
- `sitemap.xml` (natif) généré depuis `GET /api/v1/catalog/feed` et `GET /api/v1/help/articles` : accueil, pages d'information, guides, **centre d'aide (`/aide` et articles publiés)**, catégories (et leurs pages de pagination), vendeurs ayant au moins un produit visible, produits visibles avec `lastmod` = date de modification réelle. Exclut panier, compte, commande, recherche, pages légales provisoires, produits en attente/refusés, boutiques non validées. Garde-fou à 50 000 URL : au-delà il faut segmenter (`generateSitemaps`) — pas nécessaire au volume de lancement.
- Un produit ajouté, modifié ou retiré apparaît/disparaît via l'invalidation du tag `catalog`.

## 7. Stratégie de contenu (région de Dakar, français)

Principe : couvrir des intentions réelles avec de l'information vérifiable, sans pages creuses. Cibler le périmètre réellement servi au lancement (région de Dakar) ; ne pas revendiquer une couverture nationale ou continentale avant l'extension (`coverage.roadmap` dans `config-country`).
- **Hubs** : une page par catégorie réellement alimentée (texte généré depuis les données : nombre de produits, vendeurs, prix à partir de).
- **Guides** (4 publiés, rédigés réellement) : smartphone neuf ou reconditionné, choisir sa taille (vêtements, chaussures), mesurer sa pièce, choisir un canapé. Chaque guide renvoie vers de vraies catégories ; les catégories renvoient vers leurs guides.
- **À produire ensuite** (nécessite de vrais produits et savoir-faire local, pas du remplissage) : comparatifs (matériaux, tailles de lit), guide livraison selon la région, entretien du bois, budget d'aménagement. Chaque guide doit être publié seulement s'il apporte une information utile.
- Aucun faux avis, aucune note, aucune page « ville × produit » en masse.
- Les produits et vendeurs actuels sont un **jeu d'essai fictif** (« démo ») : ne rien indexer en production avant d'avoir de vrais produits.

## 8. Mesure (analytics)

`src/lib/analytics.ts` : rien n'est envoyé sans `NEXT_PUBLIC_GA_ID` ET sans consentement explicite (bandeau). Aucun identifiant fictif.
Événements : `view_item_list` (catégorie), `view_item` (produit), `search`, `add_to_cart`, `begin_checkout`, `purchase`.
Distinction : les quatre premiers sont des intentions de navigation côté navigateur. `purchase` n'est émis que lorsque le serveur a confirmé le paiement (`paymentStatus === "SUCCEEDED"` relu sur l'API), une seule fois par commande. La vérité comptable reste le ledger du backend. Sources de trafic, conversions par canal : natifs GA4 (UTM). Conversions par catégorie : `item_category` des événements.

## 9. Performance (mesures de laboratoire)

Build de production, Chromium local, émulation Pixel 5, **réseau non limité**, médiane de 5 chargements (`scripts/perf.mjs`) :

| Page | LCP | CLS | TBT | JS transféré | HTML |
|---|---|---|---|---|---|
| Accueil | 140 ms | 0 | 0 ms | 119 ko | 80,2 ko |
| Catégorie | 132 ms | 0 | 0 ms | 53 ko | 48,2 ko |
| Produit | 128 ms | 0 | 0 ms | 29 ko | 54,3 ko |
| Recherche | 248 ms | 0 | 0 ms | 130 ko | 41,5 ko |
| Panier | 136 ms | 0 | 0 ms | 54 ko | 28,4 ko |

(Mesures refaites après la refonte de la boutique, avec le jeu d'essai de démonstration ; l'accueil et les listes sont plus riches qu'avant, d'où un HTML plus lourd.)

\* Chiffres variables d'un chargement à l'autre (préchargements et chunks partagés) : à lire comme un ordre de grandeur. JS partagé de première charge : 87 ko (rapport `next build`).
**Ce que ces chiffres ne prouvent pas** : ils ne sont pas des données terrain (CrUX), ne simulent ni réseau 3G/4G ni appareil modeste, et le jeu d'essai mesuré n'a pas de photos téléversées (placeholders). L'INP n'est pas mesuré de façon fiable par ce script (aucune valeur exploitable) : à mesurer en conditions réelles. Next/image est configuré (`IMAGE_HOSTS`, AVIF/WebP) et utilisé dès qu'une photo est présente. Deux polices variables auto-hébergées (`next/font/local`, `display: swap`, sous-ensemble latin) : aucun appel à un service tiers. Le tunnel de commande n'a pas été alourdi.

## 10. Vérifications automatiques

`e2e/10-storefront-ux.spec.ts` (19 tests : accessibilité axe WCAG 2.1 A/AA en mobile et desktop, **hiérarchie Hn sans saut** via `heading-order` sur catégorie/recherche/produit, recherche, filtres, tiroirs mobiles, favoris, panier, checkout, redirections sûres, lien d'évitement). `e2e/00-seo.spec.ts` (11 tests, lit le HTML brut sans JavaScript) : titre produit prix-first, `og:image:alt`, canonique/OG, JSON-LD cohérent avec l'API, absence de note/avis, 404+noindex, redirections 308, canoniques/tri/pagination, noindex des pages privées/légales, robots.txt, sitemap (contenu, exclusions, URL qui répondent 200), refus du webhook sans secret, guide, accueil. Lancer : `pnpm e2e`.

`pnpm seo:check` (`scripts/seo-check.mjs`) complète ces tests sur le **HTML servi**, API et boutique démarrées : statut HTTP, H1 unique, title et description (longueur, doublons), canonique, robots/noindex, absence de `keywords`, JSON-LD parsable, `og:image`, volume de texte et 404 noindex. Il parcourt les pages publiques, jusqu'à `SEO_SAMPLE` URL du sitemap (40 par défaut) et les pages privées, soit 60 pages sur le jeu d'essai. Doit afficher `0 erreur(s)`.

```bash
pnpm seo:check http://localhost:5173
SEO_BASE_URL=http://localhost:5173 SEO_CANONICAL_HOST=https://exemple.sn pnpm seo:check
```

`SEO_CANONICAL_HOST` (sinon `NEXT_PUBLIC_SITE_URL`, sinon l'URL de base) sert à vérifier les canoniques : utilisez le domaine final même quand le contrôle tourne en local ou en préproduction.

## 11. Google Search Console — à faire quand le domaine existe

1. Définir `NEXT_PUBLIC_SITE_URL=https://votre-domaine` (sinon canoniques et sitemap pointent vers localhost) puis redéployer.
2. Créer une propriété **Domaine** (validation DNS TXT) ou **Préfixe d'URL** avec `NEXT_PUBLIC_GSC_VERIFICATION` (balise meta).
3. Soumettre `https://votre-domaine/sitemap.xml` (Sitemaps).
4. Inspecter 3 URL (accueil, une catégorie, un produit) : « Tester l'URL en direct », vérifier le rendu et la canonique retenue.
5. Passer le **Test des résultats enrichis** sur une page produit ; lire les avertissements.
6. Suivre chaque semaine : Pages (indexées / exclues, motifs), Sitemaps, Core Web Vitals (données terrain après quelques semaines de trafic), Performances (requêtes, pages).
7. Vérifier qu'aucune page privée n'est indexée (rapport Pages).
8. Relancer `pnpm seo:check https://votre-domaine` après la bascule : `0 erreur(s)` et canoniques sur le domaine final.
9. Ne rien indexer de la démo : retirer le jeu d'essai avant la mise en ligne publique.
