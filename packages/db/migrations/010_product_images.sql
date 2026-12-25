-- Images produit (Cloudinary). Ordre stable ; position 0 = image principale.
CREATE TABLE IF NOT EXISTS marketplace_product_images (
  product_id text NOT NULL REFERENCES marketplace_products(id) ON DELETE CASCADE,
  position   int NOT NULL CHECK (position >= 0),
  url        text NOT NULL,
  alt        text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, position),
  UNIQUE (product_id, url)
);
CREATE INDEX IF NOT EXISTS marketplace_product_images_product_idx ON marketplace_product_images (product_id, position);
