-- Noyau boutique (tranche 1) : comptes, sessions, boutiques, catalogue, stock.
-- Les utilisateurs/sessions étaient en mémoire : cette migration les rend durables.

CREATE TABLE IF NOT EXISTS marketplace_users (
  id         text PRIMARY KEY,
  email      text NOT NULL UNIQUE,
  name       text NOT NULL,
  role       text NOT NULL CHECK (role IN ('BUYER','SELLER','ADMIN')),
  staff_role text CHECK (staff_role IS NULL OR staff_role IN ('SUPER_ADMIN','CATALOG_MANAGER','OPERATIONS_MANAGER','FINANCE_MANAGER','SUPPORT_MANAGER')),
  disabled   boolean NOT NULL DEFAULT false,
  salt       text NOT NULL,
  hash       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS marketplace_sessions (
  token_hash text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES marketplace_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS marketplace_sessions_user_idx ON marketplace_sessions (user_id);
CREATE INDEX IF NOT EXISTS marketplace_sessions_expires_idx ON marketplace_sessions (expires_at);

CREATE TABLE IF NOT EXISTS marketplace_stores (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  owner_id    text NOT NULL REFERENCES marketplace_users(id),
  name        text NOT NULL,
  city        text NOT NULL DEFAULT '',
  status      text NOT NULL CHECK (status IN ('PENDING','APPROVED','SUSPENDED','REJECTED')),
  phone       text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  address     text NOT NULL DEFAULT '',
  pickup_note text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL,
  review_note text
);
CREATE INDEX IF NOT EXISTS marketplace_stores_owner_idx ON marketplace_stores (owner_id);

CREATE TABLE IF NOT EXISTS marketplace_store_events (
  id         text PRIMARY KEY,
  store_id   text NOT NULL REFERENCES marketplace_stores(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL,
  actor      text NOT NULL,
  actor_name text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('APPROVE','REJECT','SUSPEND','REACTIVATE','REQUEST_INFO')),
  from_status text NOT NULL,
  to_status   text NOT NULL,
  reason     text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS marketplace_store_events_store_idx ON marketplace_store_events (store_id, at DESC);

CREATE TABLE IF NOT EXISTS marketplace_categories (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  parent_id  text REFERENCES marketplace_categories(id),
  sort_order int NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  icon       text NOT NULL DEFAULT 'box',
  attributes jsonb NOT NULL DEFAULT '[]',
  capabilities text[] NOT NULL DEFAULT '{}',
  aliases    text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS marketplace_products (
  id              text PRIMARY KEY,
  slug            text NOT NULL UNIQUE,
  store_id        text NOT NULL REFERENCES marketplace_stores(id) ON DELETE CASCADE,
  title           text NOT NULL,
  description     text NOT NULL DEFAULT '',
  category_id     text NOT NULL,
  updated_at      timestamptz NOT NULL,
  brand           text NOT NULL DEFAULT '',
  attributes      jsonb NOT NULL DEFAULT '{}',
  price_minor     bigint NOT NULL CHECK (price_minor > 0),
  currency        char(3) NOT NULL,
  published       boolean NOT NULL DEFAULT false,
  moderation      text NOT NULL CHECK (moderation IN ('PENDING','APPROVED','REJECTED')),
  moderation_note text,
  dimensions_mm   jsonb,
  sku             text NOT NULL DEFAULT '',
  low_stock_at    int NOT NULL DEFAULT 3 CHECK (low_stock_at >= 0)
);
CREATE INDEX IF NOT EXISTS marketplace_products_store_idx ON marketplace_products (store_id);
CREATE INDEX IF NOT EXISTS marketplace_products_category_idx ON marketplace_products (category_id);

CREATE TABLE IF NOT EXISTS marketplace_stock_moves (
  id            text PRIMARY KEY,
  product_id    text NOT NULL REFERENCES marketplace_products(id) ON DELETE CASCADE,
  store_id      text NOT NULL,
  at            timestamptz NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('INITIAL','ADJUSTMENT','SALE')),
  delta         int NOT NULL,
  on_hand_after int NOT NULL,
  reason        text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS marketplace_stock_moves_product_idx ON marketplace_stock_moves (product_id, at DESC);

-- Stock courant (source de vérité pour l'inventaire). Les réservations restent en mémoire
-- (cohérentes avec le cycle de commande) et sont reconstruites via les flux de commande.
CREATE TABLE IF NOT EXISTS marketplace_stock (
  product_id text PRIMARY KEY REFERENCES marketplace_products(id) ON DELETE CASCADE,
  on_hand    int NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved   int NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  CHECK (on_hand >= reserved)
);

CREATE TABLE IF NOT EXISTS marketplace_moderation_events (
  id         text PRIMARY KEY,
  product_id text NOT NULL REFERENCES marketplace_products(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL,
  actor      text NOT NULL,
  actor_name text NOT NULL,
  decision   text NOT NULL CHECK (decision IN ('APPROVED','REJECTED')),
  note       text NOT NULL DEFAULT '',
  from_state text NOT NULL
);
CREATE INDEX IF NOT EXISTS marketplace_moderation_events_product_idx ON marketplace_moderation_events (product_id, at DESC);
