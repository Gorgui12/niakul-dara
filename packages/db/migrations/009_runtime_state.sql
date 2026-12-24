CREATE TABLE IF NOT EXISTS runtime_state (
  id text PRIMARY KEY,
  state jsonb NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  updated_at_ms bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  key text PRIMARY KEY,
  tokens double precision NOT NULL,
  at_ms bigint NOT NULL
);
