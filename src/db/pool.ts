import { Pool } from 'pg';
import type { Config } from '../config';

/**
 * One pool for the whole process. Timeouts ride along in the connection
 * startup packet, so every connection has them from its very first statement:
 *
 * - `lock_timeout` bounds how long a transaction waits for a row lock, so a
 *   stuck client can never queue everyone behind it forever.
 * - `statement_timeout` bounds any single statement, including time spent
 *   waiting on locks, as a second line of defence.
 */
export function createPool(cfg: Config): Pool {
  return new Pool({
    connectionString: cfg.databaseUrl,
    max: cfg.poolSize,
    options: `-c statement_timeout=${cfg.statementTimeoutMs} -c lock_timeout=${cfg.lockTimeoutMs}`
  });
}
