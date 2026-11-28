# Audit initial de l'administration (avant la mission 5)

**Existant** : `apps/admin` ne contenait que la file de cas (`/cas`) et trois routes API (`/admin/stores`, `/admin/products`, `/admin/orders`) protégées par le seul rôle ADMIN ; le journal d'audit existait (chaîne SHA-256) mais n'était pas exposé ; un compte admin avait tous les droits.
**Réutilisé** : `OperationsCenter` (cas, SLA, quatre yeux, rôles), `AuditLog`, grand livre, sessions par cookie, composants `@nakul/ui`, client API, configuration Tailwind du vendeur.
**Écarts constatés** : pas de permissions fines ; décisions boutique/produit sans historique ni motif ; commandes visibles sans masquage ; aucun indicateur ; aucun journal consultable ; aucune gestion des accès.
**Traitement** : voir `docs/ADMIN-CENTER.md`.
