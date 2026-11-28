-- Noyau financier : devises (précision déclarée), règles de commission VERSIONNÉES, instantanés de
-- commission, lots de reversement vendeurs, plans de remboursement, rapprochement prestataire.
-- Complète le ledger (001) sans le modifier : la précision monétaire n'est jamais supposée (XOF = 0 déc.).
-- Les invariants comptables restent imposés par l'application et par le ledger ; ici on ajoute la
-- gouvernance (aucun item reversé deux fois, commission + part vendeur = assiette, résolution tracée).

-- ───────────── Devises ─────────────
CREATE TABLE currencies (
  code            char(3)  PRIMARY KEY CHECK (code = upper(code)),
  minor_decimals  smallint NOT NULL CHECK (minor_decimals BETWEEN 0 AND 4),
  symbol          text,
  enabled         boolean  NOT NULL DEFAULT true
);
INSERT INTO currencies (code, minor_decimals, symbol, enabled) VALUES
  ('XOF', 0, 'FCFA', true),
  ('XAF', 0, 'FCFA', false),
  ('GNF', 0, 'FG',   false),
  ('GHS', 2, 'GH₵',  false),
  ('NGN', 2, '₦',    false),
  ('EUR', 2, '€',    false),
  ('USD', 2, '$',    false);

-- ───────────── Règles de commission versionnées ─────────────
CREATE TABLE commission_rules (
  id                            text    NOT NULL CHECK (length(trim(id)) > 0),
  version                       int     NOT NULL CHECK (version >= 1),
  effective_from                timestamptz NOT NULL,
  rate_bps                      int     NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  fixed_minor                   bigint  NOT NULL DEFAULT 0 CHECK (fixed_minor >= 0),
  currency                      char(3) NOT NULL REFERENCES currencies(code),
  basis                         text    NOT NULL CHECK (basis IN ('ITEM_SUBTOTAL','ITEM_PLUS_DELIVERY')),
  store_id                      text,
  category_id                   text,
  market                        text,
  requires_approval_above_minor bigint  CHECK (requires_approval_above_minor IS NULL OR requires_approval_above_minor >= 0),
  note                          text    NOT NULL DEFAULT '',
  created_at                    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);
CREATE INDEX commission_rules_lookup ON commission_rules (currency, store_id, category_id, market, effective_from);

-- Instantané appliqué à une commande vendeur : jamais recalculé après coup.
CREATE TABLE commission_snapshots (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_order_id    text    NOT NULL UNIQUE,
  rule_id            text    NOT NULL,
  rule_version       int     NOT NULL,
  rate_bps           int     NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  fixed_minor        bigint  NOT NULL CHECK (fixed_minor >= 0),
  basis              text    NOT NULL CHECK (basis IN ('ITEM_SUBTOTAL','ITEM_PLUS_DELIVERY')),
  currency           char(3) NOT NULL REFERENCES currencies(code),
  basis_minor        bigint  NOT NULL CHECK (basis_minor >= 0),
  commission_minor   bigint  NOT NULL CHECK (commission_minor >= 0),
  seller_share_minor bigint  NOT NULL CHECK (seller_share_minor >= 0),
  computed_at        timestamptz NOT NULL,
  FOREIGN KEY (rule_id, rule_version) REFERENCES commission_rules(id, version),
  -- La commission ne peut jamais dépasser l'assiette ni déséquilibrer la part vendeur.
  CHECK (commission_minor <= basis_minor),
  CHECK (commission_minor + seller_share_minor = basis_minor)
);

-- ───────────── Lots de reversement vendeurs ─────────────
CREATE TABLE settlement_batches (
  id                       text    PRIMARY KEY CHECK (length(trim(id)) > 0),
  seller_id                text    NOT NULL,
  currency                 char(3) NOT NULL REFERENCES currencies(code),
  status                   text    NOT NULL CHECK (status IN ('DRAFT','PENDING_APPROVAL','APPROVED','TRANSMITTED','PAID','FAILED','CANCELLED')),
  settlement_total_minor   bigint  NOT NULL CHECK (settlement_total_minor >= 0),
  deductions_minor         bigint  NOT NULL DEFAULT 0 CHECK (deductions_minor >= 0),
  net_minor                bigint  NOT NULL CHECK (net_minor >= 0),
  requires_approval        boolean NOT NULL DEFAULT false,
  created_by               text    NOT NULL CHECK (length(trim(created_by)) > 0),
  created_at               timestamptz NOT NULL,
  approved_by              text,
  approved_at              timestamptz,
  provider_reference       text,
  attempts                 int     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  failures                 jsonb   NOT NULL DEFAULT '[]'::jsonb,
  CHECK (deductions_minor <= settlement_total_minor),
  CHECK (net_minor = settlement_total_minor - deductions_minor),
  -- Un lot en attente d'approbation doit être marqué comme tel.
  CHECK (status <> 'PENDING_APPROVAL' OR requires_approval),
  -- Validation à quatre yeux : l'approbateur diffère du créateur.
  CHECK (status NOT IN ('APPROVED','TRANSMITTED','PAID') OR approved_by IS NULL OR approved_by <> created_by),
  -- Un lot marqué payé porte une référence prestataire : un paiement n'est jamais implicite.
  CHECK (status <> 'PAID' OR (provider_reference IS NOT NULL AND length(trim(provider_reference)) > 0))
);

-- Un item de vente appartient à AU PLUS un lot : jamais de double reversement.
CREATE TABLE settlement_items (
  item_id  text PRIMARY KEY,
  batch_id text NOT NULL REFERENCES settlement_batches(id) ON DELETE CASCADE,
  UNIQUE (batch_id, item_id)
);

-- ───────────── Plans de remboursement ─────────────
CREATE TABLE refund_plans (
  id                        text    PRIMARY KEY,
  order_id                  text,
  seller_order_id           text,
  currency                  char(3) NOT NULL REFERENCES currencies(code),
  captured_minor            bigint  NOT NULL CHECK (captured_minor >= 0),
  gross_minor               bigint  NOT NULL CHECK (gross_minor >= 0),
  commission_minor          bigint  NOT NULL CHECK (commission_minor >= 0),
  requested_minor           bigint  NOT NULL CHECK (requested_minor >= 0),
  approved_refund_minor     bigint  NOT NULL CHECK (approved_refund_minor >= 0),
  commission_reversed_minor bigint  NOT NULL CHECK (commission_reversed_minor >= 0),
  capped                    boolean NOT NULL DEFAULT false,
  decision_by               text,
  created_at                timestamptz NOT NULL,
  -- On ne rembourse jamais plus que l'encaissé ni plus de commission qu'encaissée.
  CHECK (approved_refund_minor <= captured_minor),
  CHECK (commission_reversed_minor <= commission_minor)
);

-- ───────────── Rapprochement prestataire ─────────────
CREATE TABLE reconciliation_runs (
  id           text    PRIMARY KEY,
  provider     text    NOT NULL CHECK (length(trim(provider)) > 0),
  period_start timestamptz NOT NULL,
  period_end   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL,
  CHECK (period_end >= period_start)
);

CREATE TABLE reconciliation_items (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id                text    NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  provider_reference    text    NOT NULL CHECK (length(trim(provider_reference)) > 0),
  kind                  text    NOT NULL CHECK (kind IN ('CAPTURE','REFUND','PAYOUT','FEE','CHARGEBACK')),
  currency              char(3) NOT NULL REFERENCES currencies(code),
  status                text    NOT NULL CHECK (status IN ('MATCHED','INTERNAL_ONLY','PROVIDER_ONLY','AMOUNT_MISMATCH','CURRENCY_MISMATCH','STATUS_MISMATCH','DUPLICATE_SUSPECTED','RESOLVED')),
  internal_amount_minor bigint  CHECK (internal_amount_minor IS NULL OR internal_amount_minor >= 0),
  provider_amount_minor bigint  CHECK (provider_amount_minor IS NULL OR provider_amount_minor >= 0),
  difference_minor      bigint,
  fee_minor             bigint  CHECK (fee_minor IS NULL OR fee_minor >= 0),
  notes                 jsonb   NOT NULL DEFAULT '[]'::jsonb,
  resolved_by           text,
  resolved_at           timestamptz,
  resolution_action     text    CHECK (resolution_action IS NULL OR resolution_action IN ('ACCEPT_PROVIDER','ACCEPT_INTERNAL','MANUAL_ADJUSTMENT','ESCALATED')),
  resolution_note       text,
  UNIQUE (run_id, provider_reference, kind),
  -- Une anomalie n'est « résolue » que par une décision humaine tracée.
  CHECK (status <> 'RESOLVED' OR (resolved_by IS NOT NULL AND resolution_action IS NOT NULL))
);
CREATE INDEX reconciliation_items_run ON reconciliation_items (run_id, status);

-- ───────────── Soldes du ledger ventilés par devise ─────────────
-- La vue d'origine (001) agrège toutes devises ; celle-ci ne mélange jamais deux devises.
CREATE VIEW ledger_balances_by_currency AS
SELECT t.currency,
       p.account,
       coalesce(p.owner_id, '') AS owner_id,
       sum(CASE WHEN p.account IN ('CUSTOMER_FUNDS_HELD','SELLER_PENDING','SELLER_AVAILABLE','PLATFORM_COMMISSION','DELIVERY_REVENUE','REFUND_RESERVE')
                THEN CASE p.side WHEN 'CREDIT' THEN p.amount ELSE -p.amount END
                ELSE CASE p.side WHEN 'DEBIT' THEN p.amount ELSE -p.amount END END)::bigint AS balance
FROM ledger_postings p
JOIN ledger_transactions t ON t.id = p.transaction_id
GROUP BY t.currency, p.account, coalesce(p.owner_id, '');
