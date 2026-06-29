# booking-concurrency-lab

> 500 concurrent booking attempts on a slot with capacity 1. Exactly 1 succeeds, 499 fail cleanly, zero double-bookings, zero corrupted state. Measured, not claimed.

A small, deep lab on correctness under concurrency: a generic resource-booking
API (Node.js 22 + Fastify + raw SQL on PostgreSQL 16 — no ORM, the database
*is* the point) with three interchangeable booking strategies behind one query
param:

- `?strategy=naive` — read → check → write, no lock. **Deliberately broken and
  kept in the repo**, so the race is demonstrated live, not described.
- `?strategy=pessimistic` — `SELECT ... FOR UPDATE` on the slot row. The default.
- `?strategy=optimistic` — version-column compare-and-swap with bounded retries.

## The numbers

k6 stampede: 500 VUs, one slot, one attempt each ([full report](load/report.md)).

| capacity 10 | naive | pessimistic | optimistic |
|---|---|---|---|
| 201 Created | **277** | **10** (= capacity) | **10** (= capacity) |
| confirmed rows in db | **277** | 10 | 10 |
| overbooked by | **26.7×** | 0 | 0 |
| 5xx | 0 | 0 | 0 |
| p95 latency | 1.62 s | **685 ms** | 1.34 s |
| k6 verdict | ✗ thresholds crossed | ✓ | ✓ |

The naive strategy hands out 277 "successful" bookings on a slot with room
for 10 — and its `booked` counter still reads 10, so the dashboard looks
healthy while the table overflows. At capacity 1, it books 6 customers into
the same slot; the correct strategies book exactly one, 499 times a clean 409,
zero 5xx.

## Quick start

```bash
docker compose up -d --wait     # Postgres 16 + the API on :3000
./scripts/demo.sh               # stampede naive (watch it fail), then pessimistic
```

Or by hand:

```bash
curl -s -X POST localhost:3000/admin/seed -H 'content-type: application/json' -d '{"capacity":1}'
curl -s -X POST 'localhost:3000/bookings?strategy=pessimistic' \
  -H 'content-type: application/json' -H 'idempotency-key: demo-1' \
  -d '{"slotId":"<from seed>","customerId":"11111111-1111-4111-8111-111111111111"}'
```

## Architecture

One Fastify service, one Postgres, three tables of domain — all the attention
goes to the concurrency mechanics. Diagram and component map in
[docs/architecture.md](docs/architecture.md).

Every correctness property is enforced *in Postgres* (row lock / CAS, partial
unique index, CHECK constraint) — never in process memory — so N replicas
behave exactly like one.

## Design decisions (each one an ADR)

- [Lock the slot row, nothing more, nothing less](docs/decisions/0001-lock-the-slot-row.md) —
  why `FOR UPDATE` on `slots` is the exact granularity of the invariant, and
  the two rules that keep the lock cheap (3-statement transactions, bounded
  waits via `lock_timeout`).
- [`CHECK (booked <= capacity)` as a schema backstop](docs/decisions/0002-check-constraint-backstop.md) —
  defense in depth, and its honest limit: the naive strategy shows a CHECK
  can't guard an invariant that spans tables.
- [Closing the idempotency crash window](docs/decisions/0003-idempotency-crash-window.md) —
  the key completion commits *inside* the booking transaction. Both writes
  share one database, so they can share one transaction; no outbox, no
  reconciliation.
- [Pessimistic vs optimistic vs SERIALIZABLE](docs/decisions/0004-pessimistic-vs-optimistic.md) —
  when each wins, and why a booking hot spot picks pessimistic.
- [Partial unique index](docs/decisions/0005-partial-unique-index.md) —
  "one confirmed booking per customer per slot" without blocking
  cancel-then-rebook.

## Idempotency

`POST /bookings` requires an `Idempotency-Key`. Retries replay the stored
response (including stored business rejections); a concurrent duplicate gets
`409 + Retry-After`; key reuse with a different payload gets `422`; expired
keys are reclaimed atomically by the claim statement itself.

## Tests

```bash
npm test        # unit + integration (Testcontainers spins up real Postgres 16)
```

The money test: 200 parallel requests, capacity 1 — exactly one 201, database
state consistent. Plus: the naive strategy *provably* loses updates, idempotent
replay, concurrent duplicates on one key, cancel-then-rebook, parallel
double-booking by one customer. CI runs lint, typecheck, both test tiers, and
a 50-VU k6 smoke on every push; the 500-VU runs stay local with results
committed to [load/report.md](load/report.md).

## What I'd change at real scale

- **Multiple regions:** a single Postgres row lock stops working across
  regions. Options, in order of reach: pin a slot's writes to its home region
  (locality is natural — a service bay lives somewhere), a queue per hot
  resource serializing attempts, or fencing tokens if any external system
  must act on the booking.
- **Extreme hot spots** (ticket on-sales): stop fighting for row locks
  entirely — funnel attempts into a queue and drain it at capacity, turning a
  thundering herd into a line. The 409-with-Retry-After contract already
  points clients that way.
- **Idempotency key growth:** the 24 h expiry plus atomic reclaim keeps the
  table bounded without a correctness-critical cleanup job; at volume, add a
  cheap periodic prune of expired rows.
- **Observability:** the counter-vs-count drift check in `GET /slots/:id` is
  exactly the kind of invariant worth exporting as a metric and alerting on.
