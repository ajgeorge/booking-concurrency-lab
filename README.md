# booking-concurrency-lab

> 500 concurrent booking attempts on a slot with capacity 1. Exactly 1 succeeds, 499 fail cleanly, zero double-bookings, zero corrupted state.

A small, deep lab on correctness under concurrency: a generic resource-booking API (Node.js + Fastify + raw SQL on PostgreSQL 16) with interchangeable booking strategies — a deliberately broken naive one and a pessimistic `SELECT ... FOR UPDATE` one — plus the load tests that prove which one holds up. Measured, not claimed:

## The numbers (500 VUs, one slot, k6)

| capacity 10 | naive | pessimistic |
|---|---|---|
| 201 Created | **277** | **10** (exactly capacity) |
| confirmed rows in db | **277** | 10 |
| overbooked by | **26.7×** | 0 |
| 5xx | 0 | 0 |
| p95 latency | 1.62 s | 685 ms |

The naive strategy (read → check → write, no lock) hands out 277 "successful"
bookings on a slot with room for 10 — and its `booked` counter still reads 10,
so the dashboard looks healthy while the table overflows. Full results,
including the capacity-1 headline run and a mixed-traffic soak, in
[load/report.md](load/report.md).

## Quick start

```bash
docker compose up -d --wait     # Postgres 16 + the API on :3000
./scripts/demo.sh               # seed → stampede naive (watch it fail) → stampede pessimistic
```

## Status

Building in the open, one evening at a time:

- [x] Phase 0 — scaffold, docker-compose, migrations, health endpoint, CI green
- [x] Phase 1 — naive booking + seed endpoint + k6 stampede demonstrating the race
- [x] Phase 2 — pessimistic (`FOR UPDATE`) implementation + the money test
- [x] Phase 3 — idempotency layer + tests
- [x] Phase 4 — k6 comparison runs, results table, demo script
- [ ] Phase 5 — optimistic comparison + ADRs + README polish
