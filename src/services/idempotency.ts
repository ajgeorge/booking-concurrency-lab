import { createHash } from 'crypto';
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export interface IdempotencyKeyRow {
  key: string;
  request_hash: string;
  status: 'in_progress' | 'completed';
  response_code: number | null;
  response_body: unknown;
}

/** Deterministic hash of the request payload, insensitive to JSON key order. */
export function requestHash(payload: unknown): string {
  return createHash('sha256').update(canonicalize(payload)).digest('hex');
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonicalize(record[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

/**
 * Try to take ownership of the key. Returns true iff this request now owns it:
 * either the key is brand new, or a previous claim expired and is reclaimed
 * atomically by the same statement — expiry needs no background job to be
 * correct (though one can still prune dead rows for hygiene).
 */
export async function claimKey(db: Queryable, key: string, hash: string): Promise<boolean> {
  const res = await db.query(
    `INSERT INTO idempotency_keys (key, request_hash)
     VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE
       SET request_hash  = EXCLUDED.request_hash,
           status        = 'in_progress',
           response_code = NULL,
           response_body = NULL,
           created_at    = now(),
           expires_at    = now() + interval '24 hours'
       WHERE idempotency_keys.expires_at < now()
     RETURNING key`,
    [key, hash]
  );
  return (res.rowCount ?? 0) > 0;
}

export async function readKey(db: Queryable, key: string): Promise<IdempotencyKeyRow | null> {
  const res = await db.query<IdempotencyKeyRow>(
    'SELECT key, request_hash, status, response_code, response_body FROM idempotency_keys WHERE key = $1',
    [key]
  );
  return res.rows[0] ?? null;
}

/**
 * Record the response to replay for retries. For successful bookings this runs
 * INSIDE the booking transaction (the strategy's beforeCommit hook): booking
 * and idempotency record commit or roll back together, so there is no window
 * where one exists without the other. That closes the classic crash-between-
 * write-and-mark gap — see docs/decisions/0003.
 */
export async function completeKey(
  db: Queryable,
  key: string,
  code: number,
  body: unknown
): Promise<void> {
  await db.query(
    `UPDATE idempotency_keys
        SET status = 'completed', response_code = $2, response_body = $3
      WHERE key = $1`,
    [key, code, JSON.stringify(body)]
  );
}

/**
 * Give the key back after an unexpected (non-business) failure so the client's
 * retry gets a fresh attempt instead of a stuck in_progress row.
 */
export async function releaseKey(db: Queryable, key: string): Promise<void> {
  await db.query(`DELETE FROM idempotency_keys WHERE key = $1 AND status = 'in_progress'`, [
    key
  ]);
}
