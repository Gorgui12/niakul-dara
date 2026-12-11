# UnitechPay : Wave et Orange Money

Prestataire d'encaissement retenu pour le lancement au Sénégal. Il agrège **Wave** et **Orange Money**.
Le code vit dans `packages/payments/src/providers/unitechpay.ts`.

## Flux

1. L'acheteur valide la commande. `Marketplace.checkout` crée le paiement (état `PENDING`) de façon synchrone.
2. `createPaymentInitiation` (dans `packages/api/src/payment-runtime.ts`) appelle `initiatePayment` :
   `POST {UNITECHPAY_BASE_URL}?action=create_wave_payment` avec le montant, la devise, le téléphone, la description
   et les URLs de retour.
3. La réponse fournit un `transaction_id` et une `payment_url`. `PaymentService.bindInitiation` remplace la référence
   provisoire par le `transaction_id` et enregistre l'URL.
4. L'API renvoie `paymentUrl` ; la boutique redirige l'acheteur vers la page Wave/Orange Money.
5. UnitechPay notifie `/webhooks/payments`. `verifyAndParse` vérifie la signature HMAC puis traduit l'événement.
6. Filet de sécurité : au retour de l'acheteur, `GET /api/v1/orders/:id` interroge `?action=transactions` et
   applique un éventuel succès manqué. Le webhook reste la voie nominale.

## Signature des webhooks

- Chaîne canonique signée : `event|reference|amount|status|signed_at`, HMAC-SHA256 avec `UNITECHPAY_API_KEY`.
- La signature arrive dans le corps JSON (`signature`), pas dans un en-tête.
- Le montant est couvert par la signature : il est fiable.
- Le `transaction_id` n'est **pas** couvert ; on s'appuie sur le HMAC lié au corps et `fetchStatus` pour confirmer.

## Événements

| `event` UnitechPay | Effet |
|---|---|
| `payment_completed` | `payment.succeeded` |
| `payment_failed` | `payment.failed` |
| `payment_expired` | `payment.failed` |
| inconnu | rejeté (`MALFORMED_EVENT`) |

## Variables d'environnement

```dotenv
PAYMENT_PROVIDER=unitechpay   # obligatoire en production
UNITECHPAY_API_KEY=...        # clé API + secret de signature
UNITECHPAY_BASE_URL=https://api.unitech.sn/api.php
PAYMENT_CURRENCY=XOF
STOREFRONT_URL=https://...    # retour acheteur après paiement
```

En production, `PAYMENT_PROVIDER=fake` est refusé au démarrage. En développement, laissez `fake` et `DEV_MODE=1`
pour le paiement simulé (`/dev/payments/:id/simulate`).

## Points à revérifier en sandbox (hypothèses)

- Libellés exacts de `status` renvoyés par `?action=transactions` (mapping tolérant : `completed`/`success`,
  `pending`/`processing`, tout le reste = échec).
- Filtrage/paramétrage de la requête `transactions` (aujourd'hui la liste complète est parcourue par `transaction_id`).
- Présence systématique de `amount` et `currency` sur une transaction réussie ; sinon l'état reste `PENDING` (on ne
  confirme jamais un succès sans montant).
- Ordre et unicité des notifications ; le dédoublonnage repose sur `providerEventId = transaction_id-event`.

## Tests

`packages/payments/src/providers/unitechpay.test.ts` couvre l'initiation, la signature (valide/altérée), les
événements et l'interrogation des transactions, sans appel réseau réel (fetch injecté).
