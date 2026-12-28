# Note pour un juriste : ÑAKUL DARA détient les fonds des clients

*Document de travail préparé par l'équipe technique. Il formule des questions et ne contient aucune conclusion
juridique. Tout ce qui touche à la réglementation est à **vérifier** par un professionnel.*

## 1. Contexte factuel

- ÑAKUL DARA est une marketplace multi-vendeurs, basée à Dakar, lancée dans la **région de Dakar** avant extension à tout le Sénégal, puis l'Afrique de l'Ouest, l'Afrique et le monde.
- Le client paie en ligne via **UnitechPay** (agrégateur Wave/Orange Money ; PayDunya est une alternative étudiée en v2). Le paiement à la livraison n'existe pas au lancement.
- **ÑAKUL DARA encaisse et détient les fonds** du client (décision de l'entrepreneur). Les fonds restent en attente
  jusqu'à la livraison confirmée, puis la plateforme prélève sa commission (10 % dans la configuration actuelle,
  modifiable) et crédite le vendeur.
- Le vendeur voit un solde « en attente » puis « disponible » après un délai de rétractation, et demande un retrait.
  Les retraits sont **manuels** pour l'instant.
- Les fonds peuvent être gelés en cas de retour, de litige ou d'écart de réconciliation, puis remboursés au client
  ou reversés au vendeur selon la décision.
- Livraison par l'**application livreur interne** au lancement ; automatisation **La Poste Sénégal** prévue en v2. Montants en francs CFA (XOF).
- Le système tient un registre comptable en partie double de ces mouvements (immuable, avec journal d'audit).

## 2. Questions à trancher

### Statut et agrément
1. Détenir des fonds de clients pour le compte de vendeurs, puis les reverser, relève-t-il d'une activité de
   service de paiement ou de monnaie électronique dans l'espace UEMOA ? Quelle autorité (BCEAO, ministère des
   Finances, autre) et quel régime s'appliquent ? [À VÉRIFIER]
2. Un agrément, une autorisation ou une licence est-il requis avant le lancement ? Quels délais et quel capital minimum ?
3. Existe-t-il un régime d'exemption pour les places de marché qui encaissent pour le compte de tiers
   (agent de paiement, mandat d'encaissement) ? À quelles conditions ?
4. Alternative : faire détenir les fonds par un établissement agréé (UnitechPay, PayDunya ou une banque partenaire) via un compte
   de cantonnement ou un paiement fractionné. Quelles structures contractuelles sont acceptables ?

### Protection des fonds
5. Les fonds clients doivent-ils être cantonnés sur un compte séparé des fonds propres de la société ? Dans quelle banque ?
6. Que se passe-t-il pour ces fonds en cas de défaillance de la société ?
7. Quelles obligations de réconciliation, de conservation des écritures et d'audit s'appliquent ?

### Lutte contre le blanchiment et connaissance client
8. Quelles vérifications d'identité (KYC) sont exigées pour les vendeurs avant un reversement ? Seuils éventuels ?
9. Quelles obligations de déclaration de soupçon et de conservation des pièces ?

### Consommateurs et contrats
10. Quel droit de rétractation ou de retour s'applique aux ventes à distance au Sénégal ? Quels biens en sont exclus ?
11. Quelles mentions sont obligatoires dans les conditions générales (CGV/CGU), pour la plateforme et pour les vendeurs ?
12. La plateforme est-elle responsable des défauts, contrefaçons ou non-livraisons d'un vendeur ? Comment limiter cette responsabilité ?
13. Le remboursement automatique après un litige tranché par la plateforme est-il opposable aux parties ? Comment formaliser la procédure d'appel ?

### Données personnelles
14. Quelles formalités auprès de l'autorité de protection des données (déclaration, autorisation) et quelles
    obligations de conservation et de transfert ? [À VÉRIFIER : loi sénégalaise applicable]

### Fiscalité
15. Traitement de la TVA et de l'impôt sur la commission de la plateforme et sur les ventes des vendeurs ?
16. Obligations de facturation et de reporting fiscal des vendeurs ?

### Extension régionale
17. Ce qui est vrai au Sénégal l'est-il dans les autres pays de l'UEMOA ? Que faut-il revoir hors UEMOA ?

## 3. Ce que l'équipe technique a déjà prévu (sans valeur juridique)

- Retraits vendeurs manuels, avec approbation à deux personnes au-dessus d'un seuil.
- Registre comptable immuable et journal d'audit à chaîne de hachage vérifiable.
- Gel automatique des fonds en cas de retour, litige ou écart de réconciliation.
- Aucun remboursement ne dépasse le montant payé, imposé par la base de données.
- Configuration par pays (`config-country`) : le statut juridique est marqué « à revoir » (`legalReview: PENDING`).

## 4. Livrables attendus du juriste

- Avis sur le statut et l'agrément nécessaires, avec calendrier.
- Structure recommandée pour la détention des fonds (ou alternative sans détention).
- Modèle de CGV/CGU plateforme et contrat vendeur.
- Liste des obligations KYC/LAB pour les vendeurs.
