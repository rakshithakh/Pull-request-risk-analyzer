// Applies the .sql files in /database/migrations in order, once each.
// Run it with:  npm run migrate
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = process.env.MIGRATIONS_DIR || path.resolve(here, '../../../database/migrations');

// Split a migration file into single statements (ignoring "--" comment lines).
export function splitSql(sql) {
  const withoutComments = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
  return withoutComments.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
}

export async function runMigrations(db, dir = DEFAULT_MIGRATIONS_DIR, logger) {
  // Read the list of applied migrations. If the bookkeeping table does not exist yet, create it.
  // (We avoid "CREATE TABLE IF NOT EXISTS" here because the in-memory test database mishandles it.)
  let done;
  try {
    done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  } catch (err) {
    if (err.code !== '42P01' && !/does not exist/i.test(err.message)) throw err;
    await db.query('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    done = new Set();
  }
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const applied = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    await db.tx(async (tx) => {
      for (const statement of splitSql(sql)) await tx.query(statement);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    applied.push(file);
    logger?.info('migration applied', { file });
  }
  return applied;
}

// Allow `node src/database/migrate.js` from the command line.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { default: dotenv } = await import('dotenv');
  dotenv.config();
  const { loadConfig } = await import('../config/env.js');
  const { createDatabase } = await import('./pool.js');
  const { createLogger } = await import('../utils/logger.js');
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, secrets: config.secrets });
  const db = await createDatabase(config, logger);
  try {
    const applied = await runMigrations(db, DEFAULT_MIGRATIONS_DIR, logger);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is already up to date.');
  } finally {
    await db.close();
  }
}
