import type { Pool, PoolClient } from 'pg';
import type { BookingRow } from '../types';

/**
 * Runs inside the booking transaction, just before COMMIT. The idempotency
 * layer uses this to write the key completion in the SAME transaction as the
 * booking — both land or neither does.
 */
export type CommitHook = (client: PoolClient, booking: BookingRow) => Promise<void>;

export type BookingStrategy = (
  pool: Pool,
  slotId: string,
  customerId: string,
  beforeCommit?: CommitHook
) => Promise<BookingRow>;
