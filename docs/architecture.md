# Architecture

Deliberately small: one Fastify service, one Postgres, three tables of domain.
All of the interesting engineering lives in how `POST /bookings` talks to the
database.

```
                 ┌────────────────────────────────────────────────┐
                 │                 Fastify app                    │
                 │                                                │
 POST /bookings ─┼─► idempotency claim ──► strategy (the dial)    │
 (Idempotency-   │      │                    ├─ naive        ─────┼──► read, check,
  Key required)  │      │ claimed?           ├─ pessimistic  ─────┼──► FOR UPDATE,     ┌──────────────┐
                 │      │ no → replay /      └─ optimistic   ─────┼──► version CAS     │ PostgreSQL 16 │
                 │      │      409 in-flight        │             │                    │              │
                 │      │                           ▼             │                    │  resources   │
                 │      └────────── beforeCommit hook ────────────┼──► key completed   │  slots       │
                 │                 (same transaction!)            │    + booking, one  │  bookings    │
 GET /slots/:id ─┼─► counter + count(confirmed) in one query      │    atomic commit   │  idempotency │
 DELETE          │                                                │                    │  _keys       │
 /bookings/:id ──┼─► lock slot → cancel → decrement, one txn      │                    └──────────────┘
                 └────────────────────────────────────────────────┘
```

## The pieces

- **`src/services/booking-*.ts`** — the three strategies behind
  `?strategy=`. Same signature, same tests, radically different behavior
  under contention. `strategy.ts` defines the shared shape plus the
  `beforeCommit` hook that lets the idempotency layer join the booking
  transaction.
- **`src/services/idempotency.ts`** — claim / replay / release around any
  strategy. Completion is written inside the booking transaction (ADR 0003).
- **`src/db/`** — pg pool with `statement_timeout` / `lock_timeout` in the
  connection startup packet, and a forward-only .sql migration runner.
- **Schema as backstop** — `CHECK (booked <= capacity)` (ADR 0002) and a
  partial unique index on confirmed bookings (ADR 0005) hold even if every
  line of application code is wrong.

## Trust boundaries

The API trusts nothing about concurrent callers: every correctness property
is enforced in Postgres (row lock, CAS, unique index, CHECK), never in
process memory — so N app replicas behave exactly like one. Nothing here
assumes a single instance.

## What the tests pin down

- `race.spec.ts` — 200 parallel attempts vs capacity 1 → exactly one 201,
  db state consistent; the naive strategy demonstrably loses updates.
- `idempotency.spec.ts` — replay, concurrent duplicates on one key, payload
  mismatch, stored business rejections.
- `optimistic.spec.ts` — the CAS path under the same stampede.
- `load/` — the same claims at 500 VUs against the real HTTP stack, with
  thresholds as executable assertions (see load/report.md).
