# Avant d'accepter un vrai paiement

Cochez chaque point. Tant qu'un point bloquant est ouvert, le serveur refuse de démarrer en production (par conception).

## Bloquants externes
- [ ] Revue juridique conclue (`docs/NOTE-AVOCAT.md`), `legalReview` passé à `APPROVED` dans `config-country`.
- [ ] Compte UnitechPay activé et clé API de production obtenue (`UNITECHPAY_API_KEY`), voir `docs/UNITECHPAY.md`.
- [ ] Webhook UnitechPay configuré vers `/webhooks/payments` et signature vérifiée en sandbox puis en production.
- [ ] *(v2, non bloquant au lancement)* Adaptateur PayDunya (`docs/CHECKLIST-PAYDUNYA.md`) et automatisation La Poste (`docs/QUESTIONS-LA-POSTE.md`) : reportés.
- [ ] CGV/CGU plateforme et contrat vendeur validés.

## Bloquants techniques
- [ ] Services branchés sur PostgreSQL : ledger, paiements, commandes, noyau boutique et cas/audit sont câblés ;
      restent les expéditions, retours et litiges. Le registre de remboursements et le verrou de reversement ont
      un équivalent persistant, mais ne sont pas encore branchés aux endpoints concernés.
- [ ] Hébergement et base managée (sauvegardes quotidiennes, restauration testée, chiffrement au repos, région choisie
      selon la protection des données).
- [ ] Gestion des secrets (coffre, pas de fichiers `.env` en production), rotation prévue.
- [ ] HTTPS de bout en bout, proxy de confiance configuré pour transmettre l'IP réelle (limitation de débit).
- [ ] Authentification des opérateurs : aujourd'hui des jetons signés ; il faut un fournisseur d'identité, une
      authentification à deux facteurs pour FINANCE et ADMIN, et la révocation de jetons.
- [ ] Limitation de débit partagée entre instances (aujourd'hui en mémoire d'un seul processus).
- [ ] Supervision : journaux centralisés, alertes sur les anomalies P1, sur les échecs de webhook et sur un écart de
      réconciliation.
- [ ] Tâche planifiée quotidienne : réconciliation, escalade des cas en retard, expiration des paiements après
      interrogation de l'API.
- [ ] Test de charge sur les webhooks et test de concurrence en base réelle PostgreSQL (les tests actuels utilisent PGlite).

## Bloquants SEO/UX avant bascule
- [ ] `pnpm e2e` passe sur la préproduction, dont les 30 tests des suites `00-seo` et `10-storefront-ux` (axe WCAG 2.1 A/AA, hiérarchie Hn sans saut, titre produit prix-first).
- [ ] `pnpm seo:check <URL de préproduction>` affiche `0 erreur(s)` (voir `docs/SEO.md` §10) ; le relancer après bascule avec le domaine final.
- [ ] `NEXT_PUBLIC_SITE_URL` pointe sur le domaine final : canoniques, sitemap et Open Graph ne doivent jamais contenir `localhost`.
- [ ] `og:image` par défaut présent sur les pages publiques et `og:image:alt` produit égal au titre réel de l'API.
- [ ] Jeu d'essai fictif retiré avant indexation publique.

## Configuration d'encaissement
- `PAYMENT_PROVIDER=unitechpay` (le défaut `fake` est refusé en production).
- `UNITECHPAY_API_KEY` : clé API, sert aussi de secret de signature des webhooks.
- `UNITECHPAY_BASE_URL` : `https://api.unitech.sn/api` ; `UNITECHPAY_MODE=checkout` (page de paiement hébergée),
  `UNITECHPAY_FEES_PAYER=merchant`.
- `UNITECHPAY_WEBHOOK_URL` : URL HTTPS publique de `/webhooks/payments` ; enregistrée via `configure_webhook`
  au démarrage, ou configurée manuellement dans le tableau de bord UnitechPay.
- `PAYMENT_CURRENCY=XOF` et `STOREFRONT_URL` (URL publique de retour après paiement).
- Wave et Orange Money sont alors exposés par `/api/v1/config` (`paymentMethods`).

## Opérations
- [ ] Équipes support et finance formées, procédure de recouvrement vendeur écrite.
- [ ] Procédure de retrait vendeur manuel (deux personnes au-dessus du seuil), journal conservé.
- [ ] Plan d'incident : fuite de clé UnitechPay, doublons de remboursement, indisponibilité du prestataire ou des livreurs.
- [ ] Déclaration auprès de l'autorité de protection des données si requise.

## Lancement progressif recommandé
1. Sandbox complète, paiements de test.
2. Quelques vendeurs et clients connus, plafonds bas, retraits revus à la main.
3. Montée en charge après deux semaines sans écart de réconciliation.
