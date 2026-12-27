-- Persistance du dernier kilomètre : rôle DRIVER, intégrité du rattachement et journal idempotent.

ALTER TABLE marketplace_users DROP CONSTRAINT IF EXISTS marketplace_users_role_check;
ALTER TABLE marketplace_users ADD CONSTRAINT marketplace_users_role_check CHECK (role IN ('BUYER','SELLER','ADMIN','DRIVER'));

-- Un compte rattaché doit exister ; NOT VALID évite de bloquer la migration sur d'éventuelles lignes historiques orphelines.
ALTER TABLE drivers ADD CONSTRAINT drivers_account_fk FOREIGN KEY (account_id) REFERENCES marketplace_users(id) ON DELETE SET NULL NOT VALID;

-- Journal complet du service (ajout seul, clé déterministe pour un rejeu idempotent).
CREATE TABLE IF NOT EXISTS delivery_events (
  event_key text PRIMARY KEY,
  at        timestamptz NOT NULL,
  actor     text NOT NULL,
  action    text NOT NULL,
  subject   text NOT NULL,
  detail    text NOT NULL DEFAULT ''
);

ALTER TABLE parcels ADD COLUMN IF NOT EXISTS instructions text NOT NULL DEFAULT '';

ALTER TABLE mission_events ADD COLUMN IF NOT EXISTS event_key text UNIQUE;
ALTER TABLE delivery_proofs ADD COLUMN IF NOT EXISTS proof_key text UNIQUE;
