-- Ledger en partie double : les invariants sont imposés par la base elle-même (dernière ligne de défense).
-- 1. Σ débits = Σ crédits par transaction, au moins deux écritures (vérifié au COMMIT).
-- 2. Montants entiers > 0 en unité mineure, comptes connus, une transaction n'est jamais modifiée ni supprimée.
-- 3. Une clé d'idempotence = une seule transaction.
-- 4. Une contre-passation reflète exactement l'original (côtés inversés) et ne peut exister qu'une fois.

CREATE TABLE ledger_transactions (
  id                        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  idempotency_key           text        NOT NULL UNIQUE CHECK (length(idempotency_key) > 0),
  currency                  char(3)     NOT NULL,
  description               text        NOT NULL,
  reference                 text,
  reverses_transaction_id   bigint      REFERENCES ledger_transactions(id),
  created_at                timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ledger_one_reversal_per_tx ON ledger_transactions (reverses_transaction_id)
  WHERE reverses_transaction_id IS NOT NULL;

CREATE TABLE ledger_postings (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id  bigint NOT NULL REFERENCES ledger_transactions(id),
  account         text   NOT NULL CHECK (account IN (
    'PSP_CLEARING','PLATFORM_CASH','CUSTOMER_FUNDS_HELD','SELLER_PENDING','SELLER_AVAILABLE',
    'PLATFORM_COMMISSION','DELIVERY_REVENUE','DELIVERY_COST','REFUND_RESERVE','PSP_FEES','ADJUSTMENTS')),
  side            text   NOT NULL CHECK (side IN ('DEBIT','CREDIT')),
  amount          bigint NOT NULL CHECK (amount > 0),
  owner_id        text,
  -- Les comptes par propriétaire exigent un propriétaire.
  CHECK (account NOT IN ('CUSTOMER_FUNDS_HELD','SELLER_PENDING','SELLER_AVAILABLE') OR owner_id IS NOT NULL)
);
CREATE INDEX ledger_postings_tx ON ledger_postings (transaction_id);
CREATE INDEX ledger_postings_account ON ledger_postings (account, owner_id);

CREATE FUNCTION ledger_check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tid bigint; d numeric; c numeric; n int;
BEGIN
  IF TG_TABLE_NAME = 'ledger_transactions' THEN tid := NEW.id; ELSE tid := NEW.transaction_id; END IF;
  SELECT coalesce(sum(amount) FILTER (WHERE side='DEBIT'),0), coalesce(sum(amount) FILTER (WHERE side='CREDIT'),0), count(*)
    INTO d, c, n FROM ledger_postings WHERE transaction_id = tid;
  IF n < 2 THEN RAISE EXCEPTION 'LEDGER_EMPTY: transaction % : au moins deux écritures', tid USING ERRCODE = '23514'; END IF;
  IF d <> c THEN RAISE EXCEPTION 'LEDGER_UNBALANCED: transaction % : débits % <> crédits %', tid, d, c USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_tx_balanced AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();
CREATE CONSTRAINT TRIGGER ledger_posting_balanced AFTER INSERT ON ledger_postings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();

-- Une contre-passation est le miroir exact de l'original (même devise, mêmes montants, côtés inversés).
CREATE FUNCTION ledger_check_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE orig_currency char(3); diff int;
BEGIN
  IF NEW.reverses_transaction_id IS NULL THEN RETURN NULL; END IF;
  SELECT currency INTO orig_currency FROM ledger_transactions WHERE id = NEW.reverses_transaction_id;
  IF orig_currency <> NEW.currency THEN RAISE EXCEPTION 'LEDGER_BAD_REVERSAL: devise différente' USING ERRCODE = '23514'; END IF;
  SELECT count(*) INTO diff FROM (
    (SELECT account, coalesce(owner_id,''), CASE side WHEN 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END, amount
       FROM ledger_postings WHERE transaction_id = NEW.reverses_transaction_id
     EXCEPT ALL
     SELECT account, coalesce(owner_id,''), side, amount FROM ledger_postings WHERE transaction_id = NEW.id)
    UNION ALL
    (SELECT account, coalesce(owner_id,''), side, amount FROM ledger_postings WHERE transaction_id = NEW.id
     EXCEPT ALL
     SELECT account, coalesce(owner_id,''), CASE side WHEN 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END, amount
       FROM ledger_postings WHERE transaction_id = NEW.reverses_transaction_id)
  ) t;
  IF diff <> 0 THEN RAISE EXCEPTION 'LEDGER_BAD_REVERSAL: la contre-passation ne reflète pas l''original' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_reversal_mirror AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_reversal();

-- Immuable : ni UPDATE, ni DELETE, ni TRUNCATE.
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'IMMUTABLE: % sur % interdit (contre-passer à la place)', TG_OP, TG_TABLE_NAME USING ERRCODE = '55000'; END $$;
CREATE TRIGGER ledger_tx_immutable BEFORE UPDATE OR DELETE ON ledger_transactions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ledger_posting_immutable BEFORE UPDATE OR DELETE ON ledger_postings FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ledger_tx_no_truncate BEFORE TRUNCATE ON ledger_transactions FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ledger_posting_no_truncate BEFORE TRUNCATE ON ledger_postings FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Soldes dérivés, jamais stockés. Positif dans le sens normal du compte (passifs/produits : crédit).
CREATE VIEW ledger_balances AS
SELECT account, coalesce(owner_id,'') AS owner_id,
  sum(CASE WHEN account IN ('CUSTOMER_FUNDS_HELD','SELLER_PENDING','SELLER_AVAILABLE','PLATFORM_COMMISSION','DELIVERY_REVENUE','REFUND_RESERVE')
           THEN CASE side WHEN 'CREDIT' THEN amount ELSE -amount END
           ELSE CASE side WHEN 'DEBIT' THEN amount ELSE -amount END END)::bigint AS balance
FROM ledger_postings GROUP BY account, coalesce(owner_id,'');
