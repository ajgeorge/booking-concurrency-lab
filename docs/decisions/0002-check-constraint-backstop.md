# ADR 0002: `CHECK (booked <= capacity)` as a schema-level backstop

**Status:** accepted

## Context

The application logic (ADR 0001) prevents overbooking. But application logic
gets rewritten, bypassed by ad-hoc scripts, and broken by well-meaning
refactors. The database schema is the last line that every write path must
cross.

## Decision

```sql
capacity INT NOT NULL CHECK (capacity > 0),
booked   INT NOT NULL DEFAULT 0 CHECK (booked >= 0),
CONSTRAINT slots_not_overbooked CHECK (booked <= capacity)
```

Even a buggy code path physically cannot push the counter past capacity: the
UPDATE aborts, the transaction rolls back, the booking insert goes with it.

## Consequences

- Defense in depth, not a substitute: the naive strategy demonstrates the
  limit. It writes a *stale-but-valid* value (`stale_read + 1`), so the
  constraint holds while the bookings table still overflows. A CHECK
  constraint can only guard what the row itself can see; the real invariant
  ("confirmed rows ≤ capacity") spans two tables and needs the locking
  strategy. Keeping both means each guards the other's blind spot.

- The constraint also converts "silent corruption" into "loud 500" for any
  future code path that increments correctly (`booked = booked + 1`) but
  forgets to lock or check: two such increments past capacity abort instead
  of committing. Loud beats silent.

- Cost: effectively zero — a comparison of two integers already in the row.
