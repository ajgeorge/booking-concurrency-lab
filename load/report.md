# Load test results

Full 500-VU runs, executed locally and committed here (CI runs a 50-VU smoke).

**Environment:** Windows 11 + Docker Desktop; app and Postgres 16 in docker-compose,
k6 (grafana/k6 image) on the same docker network. Single app instance,
pool of 20 connections, `statement_timeout=5s`, `lock_timeout=2s`.
Numbers are from one representative run each; re-run with `./scripts/demo.sh`.

## Scenario 1: stampede — 500 VUs, one slot, one attempt each

Every VU fires one `POST /bookings` at the same slot the moment the test
starts. Unique idempotency key and customer per VU. `load/stampede.js`
asserts: exactly `capacity` 201s, zero 5xx, zero overbookings, zero
counter drift.

### Capacity 10

| | naive | pessimistic | optimistic |
|---|---|---|---|
| 201 Created | **277** | **10** (exactly capacity) | **10** (exactly capacity) |
| 409 clean rejections | 223 | 490 | 490 |
| 5xx | 0 | 0 | 0 |
| confirmed rows in db | **277** | 10 | 10 |
| `slots.booked` counter | 10 | 10 | 10 |
| overbooked by | **267 (26.7×)** | 0 | 0 |
| p95 latency | 1.62 s | 685 ms | 1.34 s |
| p50 latency | 1.30 s | 576 ms | 1.28 s |
| k6 verdict | ✗ thresholds crossed | ✓ all thresholds pass | ✓ all thresholds pass |

The naive counter never violates its CHECK constraint — every writer wrote a
stale-but-valid `booked + 1` — so the slot *looks* fine while the bookings
table holds 277 confirmed rows. That's what makes the bug nasty in real
systems: the dashboard number stays green.

The pessimistic run is also *faster* here: naive burns time inserting and
committing 267 bookings that should never exist, while pessimistic's losers
fail fast on a cheap capacity check after the lock hand-off.

### Capacity 1 (the headline)

| | naive | pessimistic | optimistic |
|---|---|---|---|
| 201 Created | **6** | **1** | **1** |
| 409 clean rejections | 494 | 499 | 499 |
| 5xx | 0 | 0 | 0 |
| confirmed rows in db | **6** | 1 | 1 |
| p95 latency | 510 ms | 569 ms | 564 ms |
| k6 verdict | ✗ | ✓ | ✓ |

> 500 concurrent booking attempts on a slot with capacity 1. Exactly 1
> succeeds, 499 fail cleanly, zero double-bookings, zero corrupted state.

## Scenario 2: mixed traffic — 100 VUs, 3 minutes

80% slot reads / 15% bookings / 5% cancellations spread across 50 slots
(`load/mixed.js`), strategy = pessimistic. The point: row locks on a
contended slot are invisible to everyone not fighting over that slot.

| metric | pessimistic |
|---|---|
| requests | 415,096 |
| throughput | 2,305 req/s |
| p95 latency | 98 ms |
| p50 latency | 33 ms |
| 5xx | 0 |
| failed requests | 0 |

## Reading the numbers

- **Correctness is the headline, latency is the footnote.** Naive is not
  "faster but riskier" — under contention it was slower *and* wrong.
- **Pessimistic vs optimistic at max contention:** both are exactly correct,
  but optimistic pays ~2× the p95 at capacity 10. Every CAS loser burned an
  insert plus round trips and retried up to 5 times to land the same 10
  bookings pessimistic handed out by queueing on the row lock. Optimistic's
  home turf is *low* contention — where the two are indistinguishable anyway.
  See docs/decisions/0004.
- The stampede is a worst case by design: every request fights for one row
  lock, so pessimistic latency here is the price of a fully serialized hot
  spot (~1–1.4 ms per queued transaction), not typical booking latency —
  scenario 2 shows the uncontended profile.
- Throughput figures for the stampede are burst rates over a ~1–2 s test and
  shouldn't be read as sustained capacity.
