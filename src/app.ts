import fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export interface BuildAppOptions {
  logger?: boolean | { level: string };
}

export function buildApp(pool: Pool, opts: BuildAppOptions = {}): FastifyInstance {
  const app = fastify({ logger: opts.logger ?? { level: 'info' } });

  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  });

  return app;
}
