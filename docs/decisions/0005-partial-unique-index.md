# ADR 0005: Partial unique index instead of UNIQUE (slot_id, customer_id)

**Status:** accepted

## Context

"The same customer can't double-book a slot" wants a unique constraint on
`(slot_id, customer_id)`. But bookings are soft-deleted (status flips to
`cancelled`, the row stays for audit), and a plain unique constraint would
then block a customer from ever rebooking a slot they cancelled.

## Decision

```sql
CREATE UNIQUE INDEX bookings_one_confirmed_per_customer
  ON bookings (slot_id, customer_id)
  WHERE status = 'confirmed';
```

The uniqueness rule only ever applied to *live* bookings, so the index should
only cover live bookings. Cancel-then-rebook works; two confirmed bookings
never coexist — enforced by the database even if two requests race (the
second insert fails with a unique violation, which the API translates to a
clean 409).

## Consequences

- The race test proves the parallel case: 20 concurrent attempts by one
  customer on one slot yield exactly one 201.
- Anyone adding a new status value must ask "does this count as live?" —
  the index predicate is now part of the domain rules.
- A customer *can* hold multiple cancelled rows for one slot; that's history,
  not state.
