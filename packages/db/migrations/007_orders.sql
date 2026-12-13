-- Noyau boutique persisté (phase 2) : commandes + sous-commandes vendeur enrichies.
-- Les lignes et l'historique sont figés en JSON au moment de l'écriture (aucune jointure nécessaire).
-- Pas de FK seller_orders.order_id -> orders pour l'instant : les flux de test/expédition créent des
-- sous-commandes sans commande ; la cohérence est assurée par le repository et sera durcie ensuite.

CREATE TABLE IF NOT EXISTS orders (
  id               text        PRIMARY KEY,
  buyer_id         text        NOT NULL,
  address          jsonb       NOT NULL,
  total            bigint      NOT NULL CHECK (total >= 0),
  currency         char(3)     NOT NULL,
  payment_id       text        NOT NULL,
  seller_order_ids text[]      NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_buyer_idx ON orders (buyer_id, created_at DESC);

ALTER TABLE seller_orders
  ADD COLUMN IF NOT EXISTS lines           jsonb   NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS subtotal        bigint  NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  ADD COLUMN IF NOT EXISTS delivery        bigint  NOT NULL DEFAULT 0 CHECK (delivery >= 0),
  ADD COLUMN IF NOT EXISTS reservation_ids text[]  NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS settled         boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS history         jsonb   NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS seller_orders_order_idx ON seller_orders (order_id);
CREATE INDEX IF NOT EXISTS seller_orders_seller_idx ON seller_orders (seller_id, updated_at DESC);
