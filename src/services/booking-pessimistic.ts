import { Conflict, NotFound } from '../errors';
import type { BookingRow } from '../types';
import type { BookingStrategy } from './strategy';

/**
 * Phase 2: pessimistic locking — the core of the repo.
 *
 * `SELECT ... FOR UPDATE` takes a row lock on THIS slot only. Concurrent
 * transactions targeting the same slot queue behind the lock and each sees the
 * committed result of the previous one, so the capacity check is always made
 * against fresh data. Transactions on other slots are untouched — locking the
 * slot row (not the bookings table, not the resource) is exactly the right
 * granularity for "no more than `capacity` bookings per slot".
 *
 * The transaction stays deliberately short: three statements, no external
 * calls, nothing that can stall while holding the lock. `lock_timeout` and
 * `statement_timeout` (set per connection in db/pool.ts) bound the damage if a
 * client dies mid-transaction anyway.
 */
export const bookPessimistic: BookingStrategy = async (
  pool,
  slotId,
  customerId,
  beforeCommit
) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{ capacity: number; booked: number }>(
      'SELECT capacity, booked FROM slots WHERE id = $1 FOR UPDATE',
      [slotId]
    );
    const slot = rows[0];
    if (!slot) throw new NotFound('slot');
    if (slot.booked >= slot.capacity) throw new Conflict('slot is fully booked');

    const inserted = await client.query<BookingRow>(
      'INSERT INTO bookings (slot_id, customer_id) VALUES ($1, $2) RETURNING *',
      [slotId, customerId]
    );
    const booking = inserted.rows[0] as BookingRow;

    await client.query('UPDATE slots SET booked = booked + 1 WHERE id = $1', [slotId]);

    if (beforeCommit) await beforeCommit(client, booking);
    await client.query('COMMIT');
    return booking;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
};
