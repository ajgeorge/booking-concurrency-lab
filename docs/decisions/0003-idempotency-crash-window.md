# ADR 0003: Closing the idempotency crash window with one transaction

**Status:** accepted

## Context

The idempotency flow is claim → execute → mark completed. The classic failure:
the process crashes *after* the booking commits but *before* the key row is
marked `completed`. A retry then sees an `in_progress` key for work that
actually finished — and either blocks forever or, worse, re-executes.

Options considered:

1. **Reconciliation on read.** When a retry finds a stale `in_progress` key,
   go look for evidence the work happened (a booking with matching slot +
   customer). Works, but every consumer of the key table inherits the
   look-aside logic, and "evidence" gets ambiguous the moment a customer may
   legitimately hold multiple bookings.
2. **Transactional outbox style: write the completion inside the booking
   transaction.** The strategy's `beforeCommit` hook runs
   `UPDATE idempotency_keys SET status='completed', response_...` on the same
   connection, inside the same transaction, as the booking insert.

## Decision

Option 2. It is strictly better here, and the reason is worth stating
plainly: **both writes share one database, so they can share one
transaction.** The booking and its completion record are atomic — there is no
state of the world where the booking exists but the key says `in_progress`.
Most idempotency guides assume the work and the key store live in different
systems and reach for outboxes and reconciliation; when they don't, the
boring local transaction is the correct answer.

What remains, and how it's handled:

- **Crash before COMMIT:** both the booking and the completion vanish; the
  key row stays `in_progress` until `expires_at`. Retries get 409 +
  `Retry-After` until then — conservative, never duplicating. Expired rows
  are reclaimed atomically by the claim statement itself
  (`ON CONFLICT ... DO UPDATE ... WHERE expires_at < now()`), so no cleanup
  job is needed for correctness.
- **Business rejections** (slot full, unknown slot, duplicate customer) are
  final answers: they're stored on the key (outside the rolled-back booking
  transaction) and replayed to retries.
- **Unexpected errors** release the key so a retry gets a genuine new attempt.

## Consequences

- The strategy signature grew a `beforeCommit` hook — a small seam that keeps
  the idempotency layer out of the locking code while still sharing its
  transaction.
- Replay responses come from the key row (JSONB), so replays cost one read.
