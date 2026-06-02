import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { NotFound } from '../errors';

const UUID_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

/**
 * Exposes both the counter (`booked`) and the actual number of confirmed
 * booking rows. On a correct strategy they always agree; after a naive-strategy
 * stampede they visibly don't — which is the whole point of the lab.
 */
export function registerSlotRoutes(app: FastifyInstance, pool: Pool): void {
  app.get<{ Params: { id: string } }>(
    '/slots/:id',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', pattern: UUID_PATTERN } }
        }
      }
    },
    async (req) => {
      const { rows } = await pool.query(
        `SELECT s.id,
                s.resource_id,
                s.starts_at,
                s.ends_at,
                s.capacity,
                s.booked,
                (SELECT count(*)::int
                   FROM bookings b
                  WHERE b.slot_id = s.id AND b.status = 'confirmed') AS confirmed_bookings
           FROM slots s
          WHERE s.id = $1`,
        [req.params.id]
      );
      const slot = rows[0];
      if (!slot) throw new NotFound('slot');
      return {
        id: slot.id,
        resourceId: slot.resource_id,
        startsAt: slot.starts_at,
        endsAt: slot.ends_at,
        capacity: slot.capacity,
        booked: slot.booked,
        confirmedBookings: slot.confirmed_bookings
      };
    }
  );
}
