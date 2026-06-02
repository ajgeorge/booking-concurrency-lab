import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

interface SeedBody {
  name?: string;
  capacity?: number;
  slots?: number;
}

/**
 * Test/demo support: create a fresh resource with N slots so every load-test
 * run starts from clean state. Not part of the "product" API.
 */
export function registerAdminRoutes(app: FastifyInstance, pool: Pool): void {
  app.post<{ Body: SeedBody }>(
    '/admin/seed',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', maxLength: 200 },
            capacity: { type: 'integer', minimum: 1, maximum: 100000 },
            slots: { type: 'integer', minimum: 1, maximum: 1000 }
          }
        }
      }
    },
    async (req, reply) => {
      const name = req.body?.name ?? 'load-test resource';
      const capacity = req.body?.capacity ?? 10;
      const slotCount = req.body?.slots ?? 1;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const resource = await client.query<{ id: string }>(
          'INSERT INTO resources (name) VALUES ($1) RETURNING id',
          [name]
        );
        const resourceId = (resource.rows[0] as { id: string }).id;

        const slotIds: string[] = [];
        for (let i = 0; i < slotCount; i++) {
          const slot = await client.query<{ id: string }>(
            `INSERT INTO slots (resource_id, starts_at, ends_at, capacity)
             VALUES ($1,
                     now() + interval '1 day' + ($2 * interval '1 hour'),
                     now() + interval '1 day' + (($2 + 1) * interval '1 hour'),
                     $3)
             RETURNING id`,
            [resourceId, i, capacity]
          );
          slotIds.push((slot.rows[0] as { id: string }).id);
        }
        await client.query('COMMIT');
        return reply.code(201).send({ resourceId, slotIds, capacity });
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    }
  );
}
