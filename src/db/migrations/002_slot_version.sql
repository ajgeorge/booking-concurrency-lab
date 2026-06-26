-- Optimistic concurrency control: a version column for compare-and-swap.
-- See src/services/booking-optimistic.ts and docs/decisions/0004.
ALTER TABLE slots ADD COLUMN version BIGINT NOT NULL DEFAULT 0;
