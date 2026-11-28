# Audit initial de l'espace vendeur (avant la Mission 4)

État constaté au démarrage de la mission, sur le code réel du monorepo.

## Ce qui existait
- `apps/seller` : connexion/inscription, liste de produits (création simple), liste de commandes avec 4 actions, page Finances (3 soldes du registre).
- API : `GET/POST /seller/products`, `PATCH /seller/products/:id`, `GET /seller/orders`, `POST /seller/orders/:id/(accept|reject|prepare|ready)`, `GET /seller/finance`, `GET /seller/me`.
- Autorisations par la machine d'états `@nakul/domain` ; propriété vérifiée côté serveur (id étranger → 404).

## Manques constatés
| Domaine | Constat |
|---|---|
| Tableau de bord | Absent : aucune synthèse, aucune définition d'indicateur. |
| Profil / activation | Pas de profil boutique éditable ni de progression ; statut de validation seulement affiché. |
| Catalogue | Pas de recherche, filtres, tri, pagination, actions groupées, SKU, import/export. Pas de protection contre l'écrasement concurrent. |
| Stock | Pas de journal ; aucun ajustement motivé ; pas de seuil d'alerte. |
| Commandes | Pas de filtres, pas de détail, pas d'historique, pas de confirmation avant refus. Données client non masquées après clôture. |
| Finances | Soldes seuls ; pas de transactions, pas de distinction brut / commission / net, pas de distinction enregistré vs estimé. |
| Réclamations | Invisibles pour le vendeur. |
| Analyses | Absentes. |
| Qualité | Pas de tests de l'app vendeur, pas de parcours E2E, pas d'audit d'accessibilité. |

## Décisions
Données réelles uniquement ; ce que le backend ne sait pas faire est listé sur `/bientot` avec ce qui manque (voir `SELLER-CENTER.md`, section « Contrats manquants »). Aucun paiement, versement, avis ou message n'est simulé.
