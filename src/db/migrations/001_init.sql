CREATE TABLE resources (
  id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL
);

CREATE TABLE slots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id UUID NOT NULL REFERENCES resources(id),
  starts_at   TIMESTAMPTZ NOT NULL,
  ends_at     TIMESTAMPTZ NOT NULL,
  capacity    INT NOT NULL CHECK (capacity > 0),
  booked      INT NOT NULL DEFAULT 0 CHECK (booked >= 0),
  -- Defense in depth: even a buggy code path cannot push booked past capacity.
  CONSTRAINT slots_not_overbooked CHECK (booked <= capacity)
);

CREATE INDEX slots_resource_idx ON slots (resource_id);

CREATE TABLE bookings (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id     UUID NOT NULL REFERENCES slots(id),
  customer_id UUID NOT NULL,
  status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Same customer cannot hold two confirmed bookings on one slot, but may book
-- again after cancelling — hence a partial unique index rather than a plain
-- UNIQUE (slot_id, customer_id) constraint.
CREATE UNIQUE INDEX bookings_one_confirmed_per_customer
  ON bookings (slot_id, customer_id)
  WHERE status = 'confirmed';

CREATE INDEX bookings_slot_idx ON bookings (slot_id);

CREATE TABLE idempotency_keys (
  key           TEXT PRIMARY KEY,
  request_hash  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  response_code INT,
  response_body JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours'
);
