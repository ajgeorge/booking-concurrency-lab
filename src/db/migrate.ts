import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { Pool } from 'pg';

/**
 * Dead-simple forward-only migrations: numbered .sql files applied in order,
 * each inside its own transaction, tracked in schema_migrations. No down
 * migrations — this is a lab, and rollbacks in production are new forward
 * migrations anyway.
 */
export async function runMigrations(
  pool: Pool,
  dir: string = join(__dirname, 'migrations')
): Promise<string[]> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       filename   TEXT PRIMARY KEY,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`
  );

  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied: string[] = [];
  for (const file of files) {
    const seen = await pool.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
    if (seen.rowCount) continue;

    const sql = readFileSync(join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      applied.push(file);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
  return applied;
}

if (require.main === module) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createPool } = require('./pool') as typeof import('./pool');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { loadConfig } = require('../config') as typeof import('../config');
  const pool = createPool(loadConfig());
  runMigrations(pool)
    .then((applied) => {
      console.log(applied.length ? `applied: ${applied.join(', ')}` : 'nothing to apply');
      return pool.end();
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
