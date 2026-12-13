-- Alignement du schéma sur le comportement réel des services (paiements, expéditions, retours,
-- litiges, cas). Complète 002/003 sans les modifier : on ajoute, on ne réécrit pas l'historique.
-- Les invariants restent imposés par la base ; l'application ne fait que produire de bonnes erreurs.

-- ───────────────────────────── Sous-commandes vendeur ─────────────────────────────
-- La base doit connaître TOUS les états de la machine @nakul/domain (sinon un état légitime est rejeté).
ALTER TABLE seller_orders DROP CONSTRAINT IF EXISTS seller_orders_state_check;
ALTER TABLE seller_orders ADD CONSTRAINT seller_orders_state_check CHECK (state IN (
  'CREATED','EXPIRED','PAID','ACCEPTED','REJECTED','REFUND_PENDING','REFUNDED','PREPARING','READY_FOR_PICKUP',
  'PICKUP_ASSIGNED','PICKED_UP','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','DELIVERY_FAILED','RETURN_TO_SELLER',
  'RETURN_REQUESTED','COMPLETED','CANCELLED'));

-- Les acteurs du domaine incluent BUYER et SUPPORT (et non CUSTOMER) : on accepte les deux vocabulaires.
ALTER TABLE seller_order_transitions DROP CONSTRAINT IF EXISTS seller_order_transitions_actor_check;
ALTER TABLE seller_order_transitions ADD CONSTRAINT seller_order_transitions_actor_check
  CHECK (actor IN ('BUYER','CUSTOMER','SELLER','CARRIER','OPERATOR','SUPPORT','SYSTEM'));

-- ───────────────────────────── Paiements ─────────────────────────────
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_payment_url text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS last_success_sequence int;

-- Métadonnées nécessaires au rejeu ordonné des événements différés.
ALTER TABLE provider_events ADD COLUMN IF NOT EXISTS type text;
ALTER TABLE provider_events ADD COLUMN IF NOT EXISTS sequence_number int;
ALTER TABLE provider_events ADD COLUMN IF NOT EXISTS amount bigint;
ALTER TABLE provider_events ADD COLUMN IF NOT EXISTS currency char(3);
ALTER TABLE provider_events ADD COLUMN IF NOT EXISTS occurred_at timestamptz;
ALTER TABLE provider_events ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PROCESSED';

CREATE TABLE IF NOT EXISTS payment_anomalies (
  id                text PRIMARY KEY,
  kind              text NOT NULL,
  payment_id        text REFERENCES payments(id),
  provider_event_id text,
  detail            text NOT NULL,
  status            text NOT NULL DEFAULT 'OPEN',
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_anomalies_payment ON payment_anomalies (payment_id);

-- ───────────────────────────── Expéditions ─────────────────────────────
-- Une seule source de vérité pour l'état : seller_orders. `shipments` porte le suivi transporteur.
CREATE TABLE IF NOT EXISTS shipments (
  id                 text PRIMARY KEY,
  seller_order_id    text NOT NULL REFERENCES seller_orders(id),
  carrier_id         text NOT NULL,
  tracking_number    text NOT NULL UNIQUE,
  order_state        text NOT NULL,
  delivery_code_hash text NOT NULL,
  failed_attempts    int  NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  max_attempts       int  NOT NULL DEFAULT 2 CHECK (max_attempts > 0),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shipments_seller_order ON shipments (seller_order_id);

-- Dédoublonnage des événements transporteur (rejeu = conflit, jamais un second effet).
CREATE TABLE IF NOT EXISTS carrier_events (
  carrier          text        NOT NULL,
  carrier_event_id text        NOT NULL,
  tracking_number  text        NOT NULL,
  payload          jsonb       NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (carrier, carrier_event_id)
);

CREATE TABLE IF NOT EXISTS shipment_anomalies (
  id               text PRIMARY KEY,
  kind             text NOT NULL,
  shipment_id      text REFERENCES shipments(id),
  carrier_event_id text NOT NULL,
  detail           text NOT NULL,
  status           text NOT NULL DEFAULT 'OPEN',
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── Litiges ─────────────────────────────
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS linked_return_id text;
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS appeal_decided_at timestamptz;
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS appeal_approved_by text;
-- Les rôles des réviseurs doivent être conservés : le dossier doit rester vérifiable après rechargement.
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS opened_at timestamptz;
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS approver_role text CHECK (approver_role IN ('AGENT','SENIOR','ADMIN'));
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS appeal_reviewer_role text CHECK (appeal_reviewer_role IN ('AGENT','SENIOR','ADMIN'));
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS appeal_approver_role text CHECK (appeal_approver_role IN ('AGENT','SENIOR','ADMIN'));
UPDATE disputes SET opened_at = coalesce(opened_at, decided_at, now()) WHERE opened_at IS NULL;
ALTER TABLE disputes ALTER COLUMN opened_at SET DEFAULT now();

-- L'IA ne décide jamais : ses propositions vivent dans une table séparée, sans effet décisionnel.
CREATE TABLE IF NOT EXISTS dispute_ai_proposals (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispute_id text   NOT NULL REFERENCES disputes(id),
  outcome    text   NOT NULL CHECK (outcome IN ('CUSTOMER_FAVOR','SELLER_FAVOR','SPLIT')),
  refund     bigint NOT NULL CHECK (refund >= 0),
  rationale  text   NOT NULL CHECK (length(trim(rationale)) > 0),
  at         timestamptz NOT NULL
);
CREATE TRIGGER dispute_ai_proposals_immutable BEFORE UPDATE OR DELETE ON dispute_ai_proposals
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────────────────────── Cas d'opérations ─────────────────────────────
-- Le support ingère des cas MANUAL : la contrainte de 003 les refusait.
ALTER TABLE ops_cases DROP CONSTRAINT IF EXISTS ops_cases_source_check;
ALTER TABLE ops_cases ADD CONSTRAINT ops_cases_source_check
  CHECK (source IN ('PAYMENT','SHIPMENT','RETURN','DISPUTE','RECONCILIATION','RECOVERY','MANUAL'));
ALTER TABLE ops_cases ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
