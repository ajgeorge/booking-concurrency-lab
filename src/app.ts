import fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { HttpError } from './errors';
import { registerAdminRoutes } from './routes/admin';
import { registerBookingRoutes } from './routes/bookings';
import { registerSlotRoutes } from './routes/slots';

export interface BuildAppOptions {
  logger?: boolean | { level: string };
}

export function buildApp(pool: Pool, opts: BuildAppOptions = {}): FastifyInstance {
  const app = fastify({ logger: opts.logger ?? { level: 'info' } });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    const fastifyErr = err as FastifyError;
    if (fastifyErr.validation) {
      return reply.code(400).send({ error: fastifyErr.message });
    }
    req.log.error(err);
    return reply.code(500).send({ error: 'internal server error' });
  });

  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  });

  registerBookingRoutes(app, pool);
  registerSlotRoutes(app, pool);
  registerAdminRoutes(app, pool);

  return app;
}
