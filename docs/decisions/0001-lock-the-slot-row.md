# ADR 0001: Lock the slot row, nothing more, nothing less

**Status:** accepted

## Context

Overbooking is a check-then-act race: two transactions both read
`booked < capacity`, both insert. Something has to serialize the check
against the write. The candidates, coarse to fine:

- lock the whole `bookings` table (`LOCK TABLE`, or effectively via
  SERIALIZABLE with high conflict rates)
- lock the resource row
- lock the slot row (`SELECT ... FOR UPDATE` on `slots`)
- lock nothing and detect conflicts optimistically (see ADR 0004)

## Decision

`SELECT capacity, booked FROM slots WHERE id = $1 FOR UPDATE` inside the
booking transaction.

The invariant we protect is *per slot*: "at most `capacity` confirmed
bookings for this slot". The slot row is the exact unit of that invariant, so
it is the correct lock granularity — bookings for slot A queue behind each
other, bookings for slot B are completely unaffected. A table lock would
serialize the whole business; a resource lock would serialize sibling slots
for no benefit.

Two rules keep the lock cheap:

1. **The transaction is three statements long.** Lock-read, insert, update,
   commit. Nothing external (no HTTP, no email, no queue publish) ever runs
   while the lock is held.
2. **Waiting is bounded.** Every connection carries
   `lock_timeout` (2 s) and `statement_timeout` (5 s) from its startup packet,
   so a stuck client cannot queue everyone behind it forever.

## Consequences

- A hot slot serializes: the stampede shows ~500 transactions clearing a
  single row lock in under a second (p95 685 ms at 500 VUs). Acceptable for a
  booking hot spot; see ADR 0004 for when it isn't.
- Cancel must take the same lock in the same order (slot first, then
  booking) — otherwise booking and cancel could deadlock. `booking-cancel.ts`
  does exactly that.
