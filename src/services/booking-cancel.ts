import type { Pool } from 'pg';
import { Conflict, NotFound } from '../errors';

/**
 * Cancel in the same transactional style as booking: lock the slot row FIRST
 * (the same order the booking paths take their locks, so booking and cancel
 * can never deadlock each other), then flip the booking to cancelled and
 * decrement the counter — all or nothing.
 */
export async function cancelBooking(pool: Pool, bookingId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const found = await client.query<{ slot_id: string }>(
      'SELECT slot_id FROM bookings WHERE id = $1',
      [bookingId]
    );
    const row = found.rows[0];
    if (!row) throw new NotFound('booking');

    await client.query('SELECT 1 FROM slots WHERE id = $1 FOR UPDATE', [row.slot_id]);

    const updated = await client.query(
      `UPDATE bookings SET status = 'cancelled'
        WHERE id = $1 AND status = 'confirmed'`,
      [bookingId]
    );
    if (updated.rowCount === 0) throw new Conflict('booking is already cancelled');

    await client.query('UPDATE slots SET booked = booked - 1 WHERE id = $1', [row.slot_id]);

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
