export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  poolSize: number;
  statementTimeoutMs: number;
  lockTimeoutMs: number;
  logLevel: string;
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    port: intFromEnv('PORT', 3000),
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl:
      process.env.DATABASE_URL ?? 'postgres://booking:booking@localhost:5432/booking',
    poolSize: intFromEnv('PG_POOL_SIZE', 20),
    statementTimeoutMs: intFromEnv('PG_STATEMENT_TIMEOUT_MS', 5000),
    lockTimeoutMs: intFromEnv('PG_LOCK_TIMEOUT_MS', 2000),
    logLevel: process.env.LOG_LEVEL ?? 'info'
  };
}
