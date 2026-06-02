import { Conflict, NotFound } from '../errors';
import type { BookingRow } from '../types';
import type { BookingStrategy } from './strategy';

/**
 * Phase 1: the broken version, kept on purpose.
 *
 * Read-check-write with no lock. Under READ COMMITTED every concurrent
 * transaction can read the same `booked` value, pass the capacity check, and
 * write back the same `booked + 1` — the classic lost update. The slots CHECK
 * constraint still holds (`booked` itself never exceeds capacity because each
 * writer writes a stale-but-valid value), but the bookings table tells the
 * truth: far more confirmed rows than the slot has capacity.
 *
 * Point `load/stampede.js` at `?strategy=naive` to watch it happen live.
 */
export const bookNaive: BookingStrategy = async (pool, slotId, customerId, beforeCommit) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{ capacity: number; booked: number }>(
      'SELECT capacity, booked FROM slots WHERE id = $1',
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

    // The lost update: writes back a value computed from the stale read.
    await client.query('UPDATE slots SET booked = $2 WHERE id = $1', [
      slotId,
      slot.booked + 1
    ]);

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
