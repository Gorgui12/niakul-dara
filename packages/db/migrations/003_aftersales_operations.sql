-- Après-vente et Centre d'opérations : mêmes garanties que le code, imposées par la base.

-- Répartition des fonds d'une commande livrée (base de calcul des remboursements).
CREATE TABLE order_settlements (
  order_id    text PRIMARY KEY,
  seller_id   text    NOT NULL,
  currency    char(3) NOT NULL,
  gross       bigint  NOT NULL CHECK (gross > 0),
  commission  bigint  NOT NULL CHECK (commission >= 0 AND commission <= gross)
);

-- Remboursements autorisés : jamais plus que le montant payé, tous motifs confondus (retours ET litiges).
CREATE TABLE refund_allocations (
  key        text PRIMARY KEY,
  order_id   text   NOT NULL REFERENCES order_settlements(order_id),
  amount     bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION refund_cap() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE g bigint; used bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('refund:' || NEW.order_id));  -- sérialise les remboursements d'une commande
  -- Rejeu d'une clé déjà enregistrée : laissé à ON CONFLICT (idempotence), sans recompter le plafond.
  IF EXISTS (SELECT 1 FROM refund_allocations WHERE key = NEW.key) THEN RETURN NEW; END IF;
  SELECT gross INTO g FROM order_settlements WHERE order_id = NEW.order_id;
  SELECT coalesce(sum(amount),0) INTO used FROM refund_allocations WHERE order_id = NEW.order_id;
  IF used + NEW.amount > g THEN
    RAISE EXCEPTION 'REFUND_EXCEEDS_ORDER: % + % > %', used, NEW.amount, g USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER refund_allocations_cap BEFORE INSERT ON refund_allocations FOR EACH ROW EXECUTE FUNCTION refund_cap();
CREATE TRIGGER refund_allocations_immutable BEFORE UPDATE OR DELETE ON refund_allocations FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Verrous de reversement : tant qu'une ligne existe, les fonds du vendeur ne sont pas libérables.
CREATE TABLE payout_holds (
  order_id   text NOT NULL,
  reason     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, reason)
);

CREATE TABLE returns (
  id               text PRIMARY KEY,
  order_id         text NOT NULL REFERENCES order_settlements(order_id),
  state            text NOT NULL CHECK (state IN ('REQUESTED','APPROVED','REJECTED','IN_TRANSIT','RECEIVED','ACCEPTED','REFUSED','REFUND_PENDING','REFUNDED','DISPUTED','CLOSED')),
  reason           text NOT NULL CHECK (length(trim(reason)) > 0),
  refundable       bigint NOT NULL CHECK (refundable > 0),
  refund           bigint CHECK (refund IS NULL OR (refund > 0 AND refund <= refundable)),
  requested_at     timestamptz NOT NULL,
  state_changed_at timestamptz NOT NULL,
  -- Un remboursement n'existe qu'à partir de l'acceptation.
  CHECK (state NOT IN ('ACCEPTED','REFUND_PENDING','REFUNDED') OR refund IS NOT NULL)
);
CREATE TABLE return_events (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  return_id text NOT NULL REFERENCES returns(id),
  state     text NOT NULL,
  actor     text NOT NULL CHECK (actor IN ('CUSTOMER','SELLER','OPERATOR','CARRIER','SYSTEM')),
  note      text,
  at        timestamptz NOT NULL
);
CREATE TRIGGER return_events_immutable BEFORE UPDATE OR DELETE ON return_events FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE disputes (
  id              text PRIMARY KEY,
  order_id        text NOT NULL REFERENCES order_settlements(order_id),
  opened_by       text NOT NULL CHECK (opened_by IN ('CUSTOMER','SELLER')),
  claimed         bigint NOT NULL CHECK (claimed > 0),
  state           text NOT NULL CHECK (state IN ('EVIDENCE_COLLECTION','UNDER_REVIEW','DECIDED','APPEALED','CLOSED')),
  outcome         text CHECK (outcome IN ('CUSTOMER_FAVOR','SELLER_FAVOR','SPLIT')),
  refund          bigint CHECK (refund IS NULL OR (refund >= 0 AND refund <= claimed)),
  decided_by      text,
  decider_role    text CHECK (decider_role IN ('AGENT','SENIOR','ADMIN')),   -- jamais 'AI' : l'IA ne décide pas
  approved_by     text,
  appeal_outcome  text CHECK (appeal_outcome IN ('CUSTOMER_FAVOR','SELLER_FAVOR','SPLIT')),
  appeal_refund   bigint CHECK (appeal_refund IS NULL OR (appeal_refund >= 0 AND appeal_refund <= claimed)),
  appeal_by       text,
  decided_at      timestamptz,
  closed_at       timestamptz,
  -- Quatre yeux : l'approbateur n'est pas le décideur ; le réviseur d'appel n'est ni l'un ni l'autre.
  CHECK (approved_by IS NULL OR approved_by <> decided_by),
  CHECK (appeal_by IS NULL OR (appeal_by <> decided_by AND appeal_by <> coalesce(approved_by, ''))),
  -- Cohérence des décisions.
  CHECK (outcome <> 'SELLER_FAVOR' OR refund = 0),
  CHECK (outcome IS NULL OR outcome = 'SELLER_FAVOR' OR refund > 0),
  CHECK (state NOT IN ('DECIDED','APPEALED','CLOSED') OR (outcome IS NOT NULL AND decided_by IS NOT NULL))
);
CREATE TABLE dispute_evidence (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispute_id text NOT NULL REFERENCES disputes(id),
  by_party   text NOT NULL CHECK (by_party IN ('CUSTOMER','SELLER','OPERATOR')),
  kind       text NOT NULL CHECK (kind IN ('PHOTO','MESSAGE','TRACKING','DOCUMENT')),
  ref        text NOT NULL CHECK (length(trim(ref)) > 0),
  at         timestamptz NOT NULL
);
CREATE TRIGGER dispute_evidence_immutable BEFORE UPDATE OR DELETE ON dispute_evidence FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE ops_cases (
  id               text PRIMARY KEY,
  source           text NOT NULL CHECK (source IN ('PAYMENT','SHIPMENT','RETURN','DISPUTE','RECONCILIATION','RECOVERY')),
  kind             text NOT NULL,
  detail           text NOT NULL,
  order_id         text,
  amount_at_stake  bigint NOT NULL DEFAULT 0 CHECK (amount_at_stake >= 0),
  severity         text NOT NULL CHECK (severity IN ('P1','P2','P3')),
  status           text NOT NULL CHECK (status IN ('OPEN','IN_PROGRESS','WAITING','PENDING_APPROVAL','RESOLVED')),
  assignee         text,
  created_at       timestamptz NOT NULL,
  due_at           timestamptz NOT NULL,
  sla_ms           bigint NOT NULL CHECK (sla_ms > 0),
  escalation_level int NOT NULL DEFAULT 0 CHECK (escalation_level BETWEEN 0 AND 3),
  resolution_code  text,
  resolution_note  text,
  resolved_by      text,
  approved_by      text,
  CHECK (approved_by IS NULL OR approved_by <> resolved_by),
  CHECK (status NOT IN ('RESOLVED','PENDING_APPROVAL') OR (resolution_code IS NOT NULL AND length(trim(resolution_note)) > 0 AND resolved_by IS NOT NULL)),
  CHECK (status <> 'IN_PROGRESS' OR assignee IS NOT NULL)
);
CREATE INDEX ops_cases_open ON ops_cases (severity, due_at) WHERE status <> 'RESOLVED';
