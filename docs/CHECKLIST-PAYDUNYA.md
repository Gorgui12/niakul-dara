# Checklist PayDunya : adaptateur de paiement

> **Reporté en v2.** Le prestataire retenu pour le lancement est **UnitechPay** (Wave/Orange Money), voir
> `docs/UNITECHPAY.md`. Ce document reste la référence pour une intégration PayDunya ultérieure.

État : le service de paiement est testé avec un **faux prestataire**. L'adaptateur réel n'est pas écrit : il manque des
informations que seule PayDunya peut fournir. Ne rien deviner : c'est de l'argent réel.

## Constat important sur les notifications (IPN)
D'après la documentation consultée, la notification est un POST `application/x-www-form-urlencoded` (champs `data[...]`)
et le hachage joint est un SHA-512 de la **clé principale (MasterKey)**, c'est-à-dire une valeur **statique**, non liée
au contenu. Quiconque la connaît (ou l'obtient d'une fuite) peut forger une notification valide.
→ Conséquence déjà implémentée : la notification n'est qu'un **signal**. Elle n'est appliquée que si l'API de
confirmation de PayDunya renvoie le même état et le même montant (`receiveNotification`). Remboursements et
contestations, non vérifiables ainsi, partent en revue humaine.
**À re-vérifier auprès de PayDunya** (la documentation peut avoir évolué) : existe-t-il une signature HMAC liée au corps ?

## À obtenir
1. Clés sandbox (clé publique, clé privée, jeton, clé principale) et accès au tableau de bord de test.
2. URL exactes et schémas de : création de facture, confirmation de statut, annulation.
3. **API de remboursement** : existe-t-elle ? Remboursement partiel ? Délais ? Frais ? Statuts renvoyés ?
4. Format exact de la notification (champs, encodage), IP sources éventuelles, politique de relance (nombre, délai).
5. Méthodes de paiement activables au Sénégal (Wave, Orange Money, cartes…) et leurs frais. Dans la configuration, les
   méthodes sont **désactivées** tant que non confirmées.
6. Durée de vie d'une facture non payée (pour `ttlMinutes` et la gestion « succès tardif après expiration »).
7. Plafonds par transaction et par jour. Règles de réserve et de décaissement vers le compte de la société.
8. Procédure de contestation (rétrofacturation) et délais.
9. Environnement de production : conditions de passage, vérifications demandées à la société.

## À implémenter une fois ces éléments reçus
- `PayDunyaProvider implements PaymentProvider` : `verifyAndParse`, `fetchStatus`, création de facture, remboursement.
- Tests de contrat avec des réponses réelles enregistrées (sandbox), y compris cas d'échec et de doublon.
- Test de bout en bout en sandbox : paiement, rejeu de notification, expiration, remboursement.
- Réconciliation quotidienne avec le relevé PayDunya (le module `reconcile` existe, à alimenter avec le vrai relevé).
