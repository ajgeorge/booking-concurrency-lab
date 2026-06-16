import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { HttpError, UnprocessableEntity, translateDbError } from '../errors';
import { DEFAULT_STRATEGY, STRATEGY_NAMES, strategies } from '../services';
import { cancelBooking } from '../services/booking-cancel';
import {
  claimKey,
  completeKey,
  readKey,
  releaseKey,
  requestHash
} from '../services/idempotency';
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
        headers: {
          type: 'object',
          required: ['idempotency-key'],
          properties: {
            'idempotency-key': { type: 'string', minLength: 1, maxLength: 200 }
          }
        },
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
      const key = req.headers['idempotency-key'] as string;
      const hash = requestHash({ slotId, customerId });

      const claimed = await claimKey(pool, key, hash);
      if (!claimed) {
        const existing = await readKey(pool, key);
        if (!existing || existing.status === 'in_progress') {
          // A concurrent request with the same key is mid-flight. Don't book
          // twice, don't guess its outcome — tell the client to come back.
          return reply
            .code(409)
            .header('retry-after', '1')
            .send({ error: 'a request with this idempotency key is already in progress' });
        }
        if (existing.request_hash !== hash) {
          throw new UnprocessableEntity(
            'idempotency key was already used with a different payload'
          );
        }
        // True retry: replay the stored response verbatim.
        return reply
          .code(existing.response_code ?? 500)
          .header('idempotent-replay', 'true')
          .send(existing.response_body);
      }

      try {
        const booking = await strategy(pool, slotId, customerId, async (client, b) => {
          // Same transaction as the booking itself: both commit or neither.
          await completeKey(client, key, 201, serializeBooking(b));
        });
        return reply.code(201).send(serializeBooking(booking));
      } catch (raw) {
        const e = translateDbError(raw);
        if (e instanceof HttpError) {
          // A business rejection (full, not found, duplicate) is a final
          // answer: store it so a retry with this key replays the same result.
          await completeKey(pool, key, e.statusCode, { error: e.message });
          throw e;
        }
        // Unexpected failure: free the key so the client's retry gets a
        // genuine new attempt rather than a stuck in_progress row.
        await releaseKey(pool, key);
        throw e;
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
