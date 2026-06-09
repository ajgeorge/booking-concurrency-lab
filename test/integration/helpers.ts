import { randomUUID } from 'crypto';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer
} from '@testcontainers/postgresql';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { buildApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { runMigrations } from '../../src/db/migrate';
import { createPool } from '../../src/db/pool';

export interface TestContext {
  container: StartedPostgreSqlContainer;
  pool: Pool;
  app: FastifyInstance;
}

/** Real Postgres 16 in a container — the races under test are database races. */
export async function startTestApp(): Promise<TestContext> {
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const pool = createPool({ ...loadConfig(), databaseUrl: container.getConnectionUri() });
  await runMigrations(pool);
  const app = buildApp(pool, { logger: false });
  await app.ready();
  return { container, pool, app };
}

export async function stopTestApp(ctx: TestContext): Promise<void> {
  await ctx.app.close();
  await ctx.pool.end();
  await ctx.container.stop();
}

export function uuid(): string {
  return randomUUID();
}

export async function seedSlot(
  app: FastifyInstance,
  opts: { capacity?: number } = {}
): Promise<{ slotId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/admin/seed',
    payload: { capacity: opts.capacity ?? 1 }
  });
  if (res.statusCode !== 201) throw new Error(`seed failed: ${res.body}`);
  return { slotId: res.json().slotIds[0] };
}

export async function postBooking(
  app: FastifyInstance,
  opts: { slotId: string; customerId: string; key: string; strategy?: string }
): Promise<LightMyRequestResponse> {
  const qs = opts.strategy ? `?strategy=${opts.strategy}` : '';
  return app.inject({
    method: 'POST',
    url: `/bookings${qs}`,
    headers: { 'idempotency-key': opts.key },
    payload: { slotId: opts.slotId, customerId: opts.customerId }
  });
}

export async function getSlot(app: FastifyInstance, id: string) {
  const res = await app.inject({ method: 'GET', url: `/slots/${id}` });
  if (res.statusCode !== 200) throw new Error(`getSlot failed: ${res.body}`);
  return res.json();
}

export async function countBookings(pool: Pool, slotId: string): Promise<number> {
  const res = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM bookings WHERE slot_id = $1 AND status = 'confirmed'`,
    [slotId]
  );
  return (res.rows[0] as { n: number }).n;
}
