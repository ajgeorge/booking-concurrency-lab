# ADR 0004: Pessimistic vs optimistic vs SERIALIZABLE for the booking hot spot

**Status:** accepted (pessimistic as default; optimistic kept for comparison)

## Context

Three defensible ways to make check-then-act safe in Postgres:

- **Pessimistic** (`FOR UPDATE`): serialize contenders up front on a row lock.
- **Optimistic** (version-column compare-and-swap): do the work, detect that
  someone got there first, retry from a fresh read.
- **SERIALIZABLE isolation:** let Postgres detect dangerous interleavings and
  abort with 40001; the application retries whole transactions.

## Decision

Pessimistic is the default. The deciding axes:

| axis | pessimistic wins when… | optimistic wins when… |
|---|---|---|
| contention | high — a hot slot during an on-sale | low — conflicts are rare |
| wasted work on conflict | none: losers wait, then see fresh data | every conflict throws away an insert + round trips |
| transaction length | must stay short (lock held) | can tolerate longer reads before the CAS |
| retry cost | no application retries | needs a retry loop, bounded attempts, jitter at scale |
| latency shape | predictable queue (fair-ish FIFO) | fast until contention, then retry storms |

A booking system's defining moment is precisely the high-contention one —
everyone wants the same Saturday-morning slot. The measured stampede
(load/report.md) makes the textbook trade-off concrete: at 500 VUs vs one
slot, optimistic burned up to 5 attempts per request to land the same 10
bookings pessimistic landed by queueing, with roughly 2× the p95. Under low
contention the two are indistinguishable — which is exactly why the
high-contention case should pick the winner.

SERIALIZABLE was rejected as the *mechanism* (though it's the right tool when
invariants span many rows and explicit locks get error-prone): for a
single-row invariant it's pessimistic locking with worse ergonomics — the
same serialization, plus mandatory retry handling for 40001 aborts across
every transaction in the system.

## Consequences

- `?strategy=optimistic` stays in the lab so the comparison is reproducible,
  and because "when would you switch?" has a real answer: if slots became
  low-contention (wide capacity, scattered demand) and the lock queue showed
  up in p99s, the CAS version is already written and tested.
- The version column costs one `BIGINT` per slot and one increment per write.
