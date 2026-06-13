import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { translateDbError } from '../errors';
import { DEFAULT_STRATEGY, STRATEGY_NAMES, strategies } from '../services';
import { cancelBooking } from '../services/booking-cancel';
import { serializeBooking } from '../types';

const UUID_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

interface BookingBody {
  slotId: string;
  customerId: string;
}

export function registerBookingRoutes(app: FastifyInstance, pool: Pool): void {
  app.post<{ Body: BookingBody; Querystring: { strategy?: string } }>(
    '/bookings',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            strategy: { type: 'string', enum: STRATEGY_NAMES }
          }
        },
        body: {
          type: 'object',
          required: ['slotId', 'customerId'],
          additionalProperties: false,
          properties: {
            slotId: { type: 'string', pattern: UUID_PATTERN },
            customerId: { type: 'string', pattern: UUID_PATTERN }
          }
        }
      }
    },
    async (req, reply) => {
      const { slotId, customerId } = req.body;
      const strategy = strategies[req.query.strategy ?? DEFAULT_STRATEGY]!;
      try {
        const booking = await strategy(pool, slotId, customerId);
        return reply.code(201).send(serializeBooking(booking));
      } catch (raw) {
        throw translateDbError(raw);
      }
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/bookings/:id',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', pattern: UUID_PATTERN } }
        }
      }
    },
    async (req, reply) => {
      await cancelBooking(pool, req.params.id);
      return reply.code(204).send();
    }
  );
}
