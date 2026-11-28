-- Paiements, événements prestataire dédoublonnés, journal d'audit en ajout seul.

CREATE TABLE payments (
  id                 text PRIMARY KEY,
  order_id           text        NOT NULL,
  amount             bigint      NOT NULL CHECK (amount > 0),
  currency           char(3)     NOT NULL,
  provider_reference text        NOT NULL UNIQUE,
  status             text        NOT NULL CHECK (status IN ('INITIATED','PENDING','SUCCEEDED','FAILED','EXPIRED','PARTIALLY_REFUNDED','REFUNDED','DISPUTED')),
  captured_amount    bigint      CHECK (captured_amount IS NULL OR captured_amount = amount),
  refunded_amount    bigint      NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  expires_at         timestamptz NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- On ne rembourse jamais plus que ce qui a été capturé.
  CHECK (refunded_amount <= coalesce(captured_amount, 0))
);
CREATE INDEX payments_order ON payments (order_id);

-- Dédoublonnage des événements : la clé primaire fait foi (rejeu = conflit, jamais un second effet).
CREATE TABLE provider_events (
  provider           text        NOT NULL,
  provider_event_id  text        NOT NULL,
  payload            jsonb       NOT NULL,
  received_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_event_id)
);

CREATE TABLE seller_orders (
  id         text PRIMARY KEY,
  seller_id  text NOT NULL,
  order_id   text NOT NULL,
  state      text NOT NULL CHECK (state IN ('CREATED','PAID','ACCEPTED','PREPARING','READY_FOR_PICKUP','PICKED_UP','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','COMPLETED','CANCELLED','DELIVERY_FAILED','RETURNING')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Historique des transitions : ajout seul, avec acteur et preuves.
CREATE TABLE seller_order_transitions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_order_id text        NOT NULL REFERENCES seller_orders(id),
  from_state      text        NOT NULL,
  to_state        text        NOT NULL,
  event           text        NOT NULL,
  actor           text        NOT NULL CHECK (actor IN ('CUSTOMER','SELLER','CARRIER','OPERATOR','SYSTEM')),
  proofs          text[]      NOT NULL DEFAULT '{}',
  at              timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER seller_order_transitions_immutable BEFORE UPDATE OR DELETE ON seller_order_transitions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Journal d'audit chaîné par hachage (le calcul du hachage est fait par l'application, voir @nakul/operations).
CREATE TABLE audit_log (
  seq        bigint      PRIMARY KEY,
  at         timestamptz NOT NULL,
  actor      text        NOT NULL,
  action     text        NOT NULL,
  subject    text        NOT NULL,
  detail     text        NOT NULL DEFAULT '',
  prev_hash  char(64)    NOT NULL,
  hash       char(64)    NOT NULL UNIQUE
);
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
