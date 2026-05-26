import { buildApp } from './app';
import { loadConfig } from './config';
import { runMigrations } from './db/migrate';
import { createPool } from './db/pool';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const pool = createPool(cfg);

  const applied = await runMigrations(pool);
  const app = buildApp(pool, { logger: { level: cfg.logLevel } });
  if (applied.length) app.log.info({ applied }, 'migrations applied');

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: cfg.port, host: cfg.host });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
