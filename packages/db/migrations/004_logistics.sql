-- Logistique du dernier kilomètre : colis, missions, livreurs, incidents, preuves.
-- Les invariants du code (@nakul/delivery) sont également imposés par la base (défense en profondeur).

CREATE TABLE drivers (
  id           text PRIMARY KEY,
  account_id   text UNIQUE,                -- compte de connexion (auth), nullable tant que le livreur n'a pas d'accès
  name         text NOT NULL CHECK (length(trim(name)) > 0),
  phone        text NOT NULL CHECK (length(trim(phone)) > 0),
  status       text NOT NULL CHECK (status IN ('AVAILABLE','UNAVAILABLE','ON_MISSION','SUSPENDED')),
  active       boolean NOT NULL DEFAULT true,
  vehicle      text NOT NULL CHECK (vehicle IN ('PIETON','VELO','MOTO','VOITURE','CAMIONNETTE')),
  capacity     int  NOT NULL CHECK (capacity > 0),
  zone_ids     text[] NOT NULL DEFAULT '{}',
  verification text NOT NULL DEFAULT 'PENDING' CHECK (verification IN ('PENDING','VERIFIED','REJECTED')),
  documents    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL
);

CREATE TABLE parcels (
  id              text PRIMARY KEY,
  reference       text NOT NULL UNIQUE,
  order_id        text NOT NULL,
  seller_order_id text NOT NULL,
  store_id        text NOT NULL,
  store_name      text NOT NULL,
  pickup          jsonb NOT NULL,
  destination     jsonb NOT NULL,
  state           text NOT NULL CHECK (state IN ('PENDING','READY_FOR_PICKUP','ASSIGNED','PICKED_UP','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','DELIVERY_FAILED','RETURNING','RETURNED','CANCELLED')),
  mission_id      text,
  description     text NOT NULL DEFAULT '',
  weight_grams    int CHECK (weight_grams IS NULL OR weight_grams > 0),
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL
);
CREATE INDEX parcels_state ON parcels (state);
CREATE INDEX parcels_mission ON parcels (mission_id);
CREATE INDEX parcels_seller_order ON parcels (seller_order_id);

CREATE TABLE missions (
  id                 text PRIMARY KEY,
  reference          text NOT NULL UNIQUE,
  type               text NOT NULL CHECK (type IN ('DELIVERY','RETURN_PICKUP')),
  state              text NOT NULL CHECK (state IN ('UNASSIGNED','ASSIGNED','ACCEPTED','AT_PICKUP','COLLECTED','OUT_FOR_DELIVERY','FAILED','COMPLETED','CANCELLED')),
  driver_id          text REFERENCES drivers(id),
  pickup             jsonb NOT NULL,
  destination        jsonb NOT NULL,
  zone               text NOT NULL,
  priority           int NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 2),
  created_at         timestamptz NOT NULL,
  due_at             timestamptz,
  assigned_at        timestamptz,
  accepted_at        timestamptz,
  collected_at       timestamptz,
  completed_at       timestamptz,
  attempts           int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  delivery_code_hash text NOT NULL,
  -- Une mission en cours d'exécution a nécessairement un livreur.
  CHECK (state = 'UNASSIGNED' OR driver_id IS NOT NULL)
);
-- Un livreur ne peut porter qu'une seule mission active à la fois (pas de double affectation).
CREATE UNIQUE INDEX missions_one_active_per_driver ON missions (driver_id)
  WHERE driver_id IS NOT NULL AND state NOT IN ('COMPLETED','CANCELLED','FAILED');

CREATE TABLE mission_events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mission_id text NOT NULL REFERENCES missions(id),
  event      text NOT NULL,
  from_state text,
  to_state   text NOT NULL,
  actor      text NOT NULL CHECK (actor IN ('SYSTEM','DRIVER','OPERATOR')),
  note       text NOT NULL DEFAULT '',
  at         timestamptz NOT NULL
);
-- Le livreur ne peut pas réécrire l'historique des événements passés.
CREATE TRIGGER mission_events_immutable BEFORE UPDATE OR DELETE ON mission_events FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE incidents (
  id           text PRIMARY KEY,
  mission_id   text NOT NULL REFERENCES missions(id),
  parcel_id    text REFERENCES parcels(id),
  kind         text NOT NULL CHECK (kind IN ('DELIVERY_FAILED','PARCEL_DAMAGED','PARCEL_MISSING','SAFETY','ACCESS','OTHER')),
  reason       text CHECK (reason IS NULL OR reason IN ('RECIPIENT_ABSENT','PHONE_UNREACHABLE','ADDRESS_NOT_FOUND','ADDRESS_INCORRECT','REFUSED','DAMAGED_PARCEL','MISSING_PARCEL','SECURITY_ISSUE','VEHICLE_BREAKDOWN','WEATHER','OTHER')),
  note         text NOT NULL CHECK (length(trim(note)) > 0),
  status       text NOT NULL CHECK (status IN ('OPEN','RESOLVED')),
  reported_by  text NOT NULL,
  at           timestamptz NOT NULL,
  resolution_by   text,
  resolution_note text,
  resolution_at   timestamptz,
  -- Un incident résolu porte une trace de résolution ; une preuve de remise n'est jamais un incident.
  CHECK (status <> 'RESOLVED' OR (resolution_by IS NOT NULL AND length(trim(resolution_note)) > 0))
);

CREATE TABLE delivery_proofs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mission_id   text NOT NULL REFERENCES missions(id),
  type         text NOT NULL CHECK (type IN ('DELIVERY_CODE','SIGNATURE','PHOTO','RECIPIENT_CONFIRMATION')),
  -- Référence de la preuve uniquement : le code de remise en clair n'est jamais conservé en base.
  reference    text NOT NULL CHECK (length(trim(reference)) > 0),
  at           timestamptz NOT NULL,
  captured_by  text NOT NULL
);
CREATE TRIGGER delivery_proofs_immutable BEFORE UPDATE OR DELETE ON delivery_proofs FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
