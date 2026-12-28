# UnitechPay : page de paiement, Wave, Orange Money et autres pays

Prestataire d'encaissement retenu : **https://api.unitech.sn/api**. Le code vit dans
`packages/payments/src/providers/unitechpay.ts`.

## Mode par défaut : page de paiement hébergée (`create_checkout`)

Aucune interface de paiement à développer : un seul appel `POST ?action=create_checkout` avec le montant,
`order_reference`, `success_url`, `cancel_url` et les informations client crée une page UnitechPay où l'acheteur
choisit son pays (SN, CI, TG, BF, BJ), son opérateur (Wave, Orange Money, MTN MoMo, Moov Money, T-Money), saisit
son numéro et valide (OTP, QR code et erreurs gérés par UnitechPay). La liste des pays n'est pas encore restreinte côté application : au lancement, le périmètre servi reste la région de Dakar (`config-country`).

1. `POST /api/v1/orders` crée la commande et son paiement (`PENDING`) puis appelle `create_checkout` via
   `createPaymentInitiation` (`packages/api/src/payment-runtime.ts`).
2. La réponse fournit `checkout_id` et `checkout_url` ; `PaymentService.bindInitiation` rattache `checkout_id`
   au paiement et l'API renvoie `paymentUrl` à la boutique, qui redirige l'acheteur.
3. UnitechPay notifie `POST /webhooks/payments` (`payment_updated`, `status: completed`), puis redirige le client
   vers `success_url` avec `checkout_id`, `order_reference`, `transaction_reference`, `status`.
4. Au retour, `GET /api/v1/orders/:id` interroge `?action=checkout&checkout_id=…` si le webhook s'est perdu.

Le mode `UNITECHPAY_MODE=direct` conserve l'ancien flux `create_wave_payment` (numéro obligatoire, Wave Sénégal).

## Vérification des notifications (double contrôle)

- Signature HMAC-SHA256 avec `UNITECHPAY_API_KEY` : en-tête `X-UnitechPay-Signature` (HMAC du corps brut) **ou**
  chaîne canonique du corps `event|reference|amount|status|signed_at` (méthode 2, derrière CDN). Seuls les champs
  couverts par la signature sont utilisés (montant, statut, référence).
- `requiresApiConfirmation = true` : avant d'appliquer un événement, `receiveNotification` interroge
  `?action=checkout&checkout_id=…` (ou `?action=transaction` / `?action=transactions`) et vérifie l'état réel,
  le montant et la devise (même principe que la double vérification PayDunya de `tekalis-corrige`).
  Une notification non confirmée ouvre une anomalie `NOTIFICATION_NOT_CONFIRMED` sans créditer la commande.
- Dédoublonnage par `providerEventId` (`checkout_id-event-status-signed_at`), stocké en base (`provider_events`).

Événements pris en charge : `payment_updated`, `payment_completed` (`status: completed` → succès ;
`failed`/`expired`/`cancelled` → échec), `payment_failed`, `payment_expired`. Les statuts non terminaux
(`pending`) sont ignorés sans effet.

## Enregistrement automatique du webhook

Si `UNITECHPAY_WEBHOOK_URL` est définie (URL HTTPS publique de l'API, ex. `https://api.monsite.sn/webhooks/payments`),
le démarrage appelle `POST ?action=configure_webhook`. Un échec est journalisé sans empêcher le lancement : l'URL
peut aussi être configurée dans le tableau de bord UnitechPay (Paramètres → Webhooks / application).

## Variables d'environnement

```dotenv
PAYMENT_PROVIDER=unitechpay   # obligatoire en production
UNITECHPAY_API_KEY=sk_test_…  # clé API + secret de signature (sk_test_… en sandbox)
UNITECHPAY_BASE_URL=https://api.unitech.sn/api
UNITECHPAY_MODE=checkout      # checkout (défaut) ou direct
UNITECHPAY_FEES_PAYER=merchant # merchant (défaut) ou customer
UNITECHPAY_WEBHOOK_URL=https://api.monsite.sn/webhooks/payments
PAYMENT_CURRENCY=XOF
STOREFRONT_URL=https://monsite.sn
```

En production, `PAYMENT_PROVIDER=fake` et `PERSISTENCE=memory` sont refusés au démarrage. En développement,
`PAYMENT_PROVIDER=fake` + `DEV_MODE=1` active le paiement simulé (`/dev/payments/:id/simulate`).

## Tests

`packages/payments/src/providers/unitechpay.test.ts` couvre `create_checkout`, `create_wave_payment`,
`configure_webhook`, les deux méthodes de signature (avec tentatives de falsification), les événements
`payment_updated` / `payment_completed` et les interrogations `checkout` / `transactions` (fetch injecté).
