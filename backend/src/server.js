// Starts the backend:  npm start   (or  npm run dev:memory  for a zero-setup demo)
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createContainer } from './container.js';
import { createDatabase } from './database/pool.js';
import { runMigrations } from './database/migrate.js';
import { createLogger } from './utils/logger.js';

dotenv.config();
// "npm run dev:memory" passes --memory: a zero-setup fake database (works on Windows, macOS and Linux).
if (process.argv.includes('--memory')) process.env.DB_MODE = 'memory';
const config = loadConfig();
const logger = createLogger({ level: config.logLevel, secrets: config.secrets });

const db = await createDatabase(config, logger);
if (process.env.AUTO_MIGRATE !== 'false') await runMigrations(db, undefined, logger);
const container = createContainer({ config, db, logger });
const stale = await container.store.failStaleRuns();
if (stale) logger.warn('marked unfinished analyses as failed after restart', { count: stale });
if (!config.apiToken) logger.warn('API_TOKEN is not set: the API is open. Fine for local use, never for a public server.');

const app = createApp(container);
const server = app.listen(config.port, () => {
  logger.info('server started', {
    port: config.port, env: config.nodeEnv, database: db.kind, gemini: config.gemini.apiKey ? config.gemini.model : 'not configured',
    github: container.github.method || 'not configured',
  });
});

// Shut down politely: stop taking requests, let running analyses finish (up to 15s), close the database.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info('shutting down', { signal });
  server.close();
  await Promise.race([container.analysisService.idle(), new Promise((r) => setTimeout(r, 15000))]);
  await db.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
