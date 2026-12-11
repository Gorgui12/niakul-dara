# Questions à poser à La Poste Sénégal

> **Reporté en v2.** Au lancement, la livraison du dernier kilomètre passe par l'application livreur interne
> (`@nakul/delivery`, voir `docs/LOGISTICS.md`). Ce document reste la référence pour l'automatisation La Poste ultérieure.

Objectif : écrire l'adaptateur de transport (`fulfillment`) sans hypothèse. Le suivi doit être **entièrement automatisé par API**.

## API et accès
1. Existe-t-il une API (REST, SOAP, autre) pour créer des envois et suivre les colis ? Documentation et environnement de test (sandbox) ?
2. Authentification : clé, OAuth, certificat ? Durée de validité, rotation ?
3. Limites de débit, disponibilité garantie, support technique et contact en cas d'incident ?

## Création d'envoi
4. Champs obligatoires (expéditeur, destinataire, adresse, téléphone, poids, dimensions, valeur déclarée) ?
5. Format des adresses au Sénégal : y a-t-il un référentiel (régions, communes, boîtes postales, points de retrait) ? Les adresses sans numéro de rue sont-elles livrables ?
6. Un numéro de suivi est-il renvoyé immédiatement ? Étiquette imprimable (format, taille) ?
7. Le dépôt se fait-il par collecte chez le vendeur ou dépôt en bureau ? Délais de collecte ?
8. Limites de poids et de dimensions, objets interdits (liquides, fragiles, volumineux : meubles) ?

## Suivi
9. Notifications poussées (webhook) ou interrogation périodique uniquement ? Si webhook : signature, rejeu, ordre garanti ?
10. Liste exacte des statuts et leur signification (pris en charge, en transit, en tournée, tentative échouée, livré, retourné, etc.). Peut-on en obtenir la table complète ?
11. Fréquence de mise à jour des statuts. Les statuts intermédiaires peuvent-ils être sautés ?
12. Un statut a-t-il un horodatage fiable, avec fuseau ?

## Preuve de livraison (point critique)
13. À la livraison, quelle preuve est disponible par API : signature, photo, code de livraison, pièce d'identité, nom du réceptionnaire ?
14. Peut-on faire remettre le colis **contre un code à 6 chiffres** communiqué par la plateforme au client ? Le transporteur peut-il le saisir et nous renvoyer la confirmation ?
15. Sinon, une attestation du transporteur suffit-elle, et quelle valeur contractuelle a-t-elle en cas de litige ?

## Échecs et retours
16. Nombre de tentatives de livraison, délai entre tentatives, délai de garde en bureau ?
17. Procédure et coût de retour au vendeur. Le statut de retour est-il renvoyé par API ?
18. Colis perdu ou endommagé : délais de déclaration, indemnisation, assurance, preuve demandée ?

## Tarifs
19. Grille tarifaire par zone et par poids, frais de retour, frais de tentative supplémentaire ?
20. Paiement : facturation mensuelle, prépaiement ? Possibilité de contre-remboursement à terme (non utilisé au lancement) ?

## Contrat
21. Engagements de délai par zone (Dakar, régions) ? Pénalités ?
22. Possibilité d'un compte entreprise dédié avec interlocuteur ?
