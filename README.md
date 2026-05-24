# booking-concurrency-lab

> 500 concurrent booking attempts on a slot with capacity 1. Exactly 1 succeeds, 499 fail cleanly, zero double-bookings, zero corrupted state.

A small, deep lab on correctness under concurrency: a generic resource-booking API (Node.js + Fastify + raw SQL on PostgreSQL 16) with three interchangeable booking strategies — a deliberately broken naive one, a pessimistic `SELECT ... FOR UPDATE` one, and an optimistic version-column one — plus the load tests that prove which ones hold up.

## Status

Building in the open, one evening at a time:

- [ ] Phase 0 — scaffold, docker-compose, migrations, health endpoint, CI green
- [ ] Phase 1 — naive booking + seed endpoint + k6 stampede demonstrating the race
- [ ] Phase 2 — pessimistic (`FOR UPDATE`) implementation + the money test
- [ ] Phase 3 — idempotency layer + tests
- [ ] Phase 4 — k6 comparison runs, results table, demo script
- [ ] Phase 5 — optimistic comparison + ADRs + README polish
