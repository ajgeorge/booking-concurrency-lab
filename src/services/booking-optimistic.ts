import { Conflict, NotFound } from '../errors';
import type { BookingRow } from '../types';
import type { BookingStrategy } from './strategy';

const MAX_ATTEMPTS = 5;

/**
 * Phase 5: optimistic locking for comparison.
 *
 * No lock is taken. Read the slot (including its version), check capacity,
 * then attempt a compare-and-swap: the UPDATE only lands if the version is
 * still the one we read. If another transaction got there first the UPDATE
 * matches zero rows, we roll back the booking insert and retry from a fresh
 * read.
 *
 * Great under low contention (no lock queue, no waiting); increasingly wasteful
 * as contention rises — every loser did real work (a round trip, an insert)
 * that gets thrown away. The stampede numbers in load/report.md make that
 * trade-off concrete.
 */
export const bookOptimistic: BookingStrategy = async (
  pool,
  slotId,
  customerId,
  beforeCommit
) => {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const { rows } = await pool.query<{ capacity: number; booked: number; version: string }>(
      'SELECT capacity, booked, version FROM slots WHERE id = $1',
      [slotId]
    );
    const slot = rows[0];
    if (!slot) throw new NotFound('slot');
    if (slot.booked >= slot.capacity) throw new Conflict('slot is fully booked');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const inserted = await client.query<BookingRow>(
        'INSERT INTO bookings (slot_id, customer_id) VALUES ($1, $2) RETURNING *',
        [slotId, customerId]
      );
      const booking = inserted.rows[0] as BookingRow;

      const cas = await client.query(
        `UPDATE slots
            SET booked = booked + 1, version = version + 1
          WHERE id = $1 AND version = $2`,
        [slotId, slot.version]
      );
      if (cas.rowCount === 0) {
        // Someone else moved the version between our read and our write:
        // throw this attempt away and try again from a fresh read.
        await client.query('ROLLBACK');
        continue;
      }

      if (beforeCommit) await beforeCommit(client, booking);
      await client.query('COMMIT');
      return booking;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  throw new Conflict('slot is under heavy contention, please retry');
};
