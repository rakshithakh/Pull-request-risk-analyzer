// Wires the pieces together. Tests call this too, with fakes swapped in.
import { createToolRegistry } from './agent/tools/index.js';
import { createOrchestrator } from './agent/orchestrator.js';
import { demoFixtures } from './demo/index.js';
import { GeminiProvider } from './integrations/gemini.js';
import { GitHubClient } from './integrations/github.js';
import { createStore } from './database/store.js';
import { createAnalysisService } from './services/analysisService.js';
import { createPublishService } from './services/publishService.js';
import { createAuthService } from './services/authService.js';

export function createContainer({ config, db, logger, github, createProvider, eslintRunner, fetchImpl }) {
  const store = createStore(db);
  const registry = createToolRegistry({ config });
  const gh = github || new GitHubClient({ config, logger });
  const provider = createProvider || (() => (config.gemini.apiKey ? new GeminiProvider({ apiKey: config.gemini.apiKey, model: config.gemini.model }) : null));
  const orchestrator = createOrchestrator({ config, store, registry, logger });
  const analysisService = createAnalysisService({ config, store, logger, github: gh, orchestrator, createProvider: provider, demoFixtures, eslintRunner });
  const publish = createPublishService({ store, github: gh, logger, config });
  const authService = createAuthService({ config, store, logger, fetchImpl });
  return { config, db, store, registry, github: gh, orchestrator, analysisService, publish, authService, logger };
}
