// Loads the three demo analyses into the database so the dashboard is not empty:  npm run seed
// They are clearly labelled DEMO. The tools really run on the sample code; the AI steps are scripted.
import dotenv from 'dotenv';
import { loadConfig } from '../config/env.js';
import { createContainer } from '../container.js';
import { createLogger } from '../utils/logger.js';
import { demoFixtures } from '../demo/index.js';
import { runMigrations } from './migrate.js';
import { createDatabase } from './pool.js';

dotenv.config();
const config = loadConfig();
const logger = createLogger({ level: config.logLevel, secrets: config.secrets });
const db = await createDatabase(config, logger);
try {
  await runMigrations(db, undefined, logger);
  const { analysisService } = createContainer({ config, db, logger });
  for (const id of demoFixtures.keys()) {
    const { analysisId } = await analysisService.startDemo({ fixtureId: id });
    await analysisService.idle();
    const a = await analysisService.getAnalysis(analysisId);
    console.log(`${id}: ${a.status}, risk ${a.risk?.score} (${a.risk?.category})`);
  }
} finally {
  await db.close();
}
