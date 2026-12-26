# Déploiement de la boutique Next.js et bascule

## Variables d'environnement

| Variable | Où | Rôle |
|---|---|---|
| `API_URL` | boutique (serveur) | URL **interne** de l'API ; sert aux rewrites `/api/v1/*` et aux lectures serveur |
| `NEXT_PUBLIC_SITE_URL` | boutique (build) | URL publique (canoniques, sitemap, Open Graph). **Obligatoire en production** |
| `REVALIDATE_SECRET` | boutique ET API | même valeur, ≥ 16 caractères |
| `REVALIDATE_URL` | API | `https://<boutique>/api/revalidate` |
| `IMAGE_HOSTS` | boutique | hôtes d'images autorisés (`res.cloudinary.com` par défaut) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | API | credentials d'upload signé vers Cloudinary ; obligatoires ensemble, sinon upload désactivé |
| `CLOUDINARY_FOLDER` | API | dossier Cloudinary (défaut `nakul/products`) |
| `NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_CONTACT_PHONE` | boutique | coordonnées de `/contact` |
| `NEXT_PUBLIC_GA_ID` | boutique | GA4, chargé après consentement uniquement |
| `NEXT_PUBLIC_GSC_VERIFICATION` | boutique | balise de vérification Search Console |
| `CORS_ORIGINS` | API | doit contenir l'origine publique de la boutique (contrôle d'origine des écritures) |

Les `NEXT_PUBLIC_*` sont figées **au build** : changer l'une d'elles demande un nouveau build.

## Build et démarrage

```bash
pnpm install --frozen-lockfile
pnpm --filter @nakul/storefront build
API_URL=... NEXT_PUBLIC_SITE_URL=... REVALIDATE_SECRET=... pnpm --filter @nakul/storefront start   # port 3000 par défaut, -p pour changer
```
Node ≥ 22. Le serveur Next doit tourner en continu (rendu à la demande, ISR, revalidation) : un hébergement purement statique ne convient pas. Le cache ISR est local à l'instance ; avec plusieurs instances il faut un cache partagé (non configuré) ou accepter le délai de 60 s.

## Contrôle SEO avant bascule

Une fois l'API et la boutique démarrées, vérifier le HTML réellement servi (et non seulement le build) :

```bash
pnpm seo:check http://localhost:5173
SEO_BASE_URL=http://localhost:5173 SEO_CANONICAL_HOST=https://exemple.sn pnpm seo:check
```

Le script parcourt les pages publiques, 40 URL du sitemap et les pages privées, puis affiche le nombre d'erreurs et d'avertissements ; la bascule exige `0 erreur(s)`. `SEO_CANONICAL_HOST` (sinon `NEXT_PUBLIC_SITE_URL`, sinon l'URL de base) doit être le domaine final même pendant un contrôle en préproduction. Détail des règles : `docs/SEO.md` §10.

## Cookies de session

Le navigateur appelle `/api/v1/*` sur le domaine de la boutique ; Next le réécrit vers l'API. Le cookie `nd_session` reste donc « first-party ». En production, mettre l'API derrière le même domaine ou garder cette réécriture.

## Plan de bascule (de la SPA Vite vers Next)

1. Déployer l'API et la boutique Next sur un domaine de préproduction avec `NEXT_PUBLIC_SITE_URL` = ce domaine ; `X-Robots-Tag: noindex` côté proxy pour la préproduction.
2. Dérouler `pnpm e2e` et `pnpm seo:check` contre la préproduction (adapter les URL, `0 erreur(s)`) et ouvrir à la main un produit, le panier et un paiement test.
3. Basculer le DNS/proxy du domaine final. Les anciennes URL de la SPA (`/produits?search=`, `/produits?category=`, `/produits/<id>`) redirigent en 308.
4. Vérifier `robots.txt`, `sitemap.xml`, la canonique d'un produit et une page 404, puis relancer `pnpm seo:check https://<domaine-final>` (`0 erreur(s)`, canoniques sur le domaine final).
5. Soumettre le sitemap dans Search Console (voir `docs/SEO.md` §11).
6. Retour arrière : l'ancienne SPA n'existe plus dans le dépôt ; conserver l'ancien déploiement ou l'étiquette de version jusqu'à validation.

## Avant le lancement public

Contrôles SEO/UX ci-dessus validés ; jeu d'essai fictif à retirer ; pages légales à faire rédiger (`docs/NOTE-AVOCAT.md`) puis à passer en indexables ; coordonnées de contact ; images produit (variables `CLOUDINARY_*` sur l'API + `IMAGE_HOSTS` + photos téléversées) ; UnitechPay réel (`docs/UNITECHPAY.md`, `docs/MISE-EN-PRODUCTION.md`). La Poste et PayDunya sont reportés en v2.
