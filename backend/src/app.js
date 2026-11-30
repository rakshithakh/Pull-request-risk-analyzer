import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { attachSession } from './middleware/auth.js';
import { createUserController } from './controllers/userController.js';
import { createAuthRouter } from './routes/auth.js';
import { createAnalysisController } from './controllers/analysisController.js';
import { createSystemController } from './controllers/systemController.js';
import { createWebhookController } from './controllers/webhookController.js';
import { asyncHandler, createLimiters, errorHandler, notFoundHandler, requestContext } from './middleware/index.js';
import { createRouter } from './routes/index.js';

export function createApp(container) {
  const { config, db, store, github, analysisService, publish, authService, logger } = container;
  const app = express();
  const limiters = createLimiters(config);

  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', 1); // we run behind the host's proxy (Render)
  app.use(requestContext(logger));
  // The dashboard itself can be served by this server (one address, so cookies just work). Its policy is strict:
  // scripts only from this site, and images only from this site plus GitHub's avatar host.
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: {
    'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:', 'https://avatars.githubusercontent.com'], 'connect-src': ["'self'"],
  } } }));
  app.use(cors({
    // Only the listed browser origins may call the API. Requests without an Origin (curl, servers) are fine.
    origin: (origin, callback) => callback(null, !origin || config.corsOrigins.includes(origin)),
    methods: ['GET', 'POST', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    credentials: config.auth.mode === 'github',
    maxAge: 600,
  }));
  app.use(limiters.general);

  // The webhook needs the RAW body to check GitHub's signature, so it is mounted before express.json().
  app.post('/api/webhooks/github', express.raw({ type: 'application/json', limit: '1mb' }),
    asyncHandler(createWebhookController({ config, analysisService, store, logger })));

  app.use(express.json({ limit: '100kb' }));
  app.use('/api', attachSession({ config, authService }));
  app.use('/api', createRouter({
    config, limiters,
    analysisController: createAnalysisController({ analysisService, publish }),
    systemController: createSystemController({ config, db, github, store }),
    userController: createUserController({ config, store, github }),
    authRouter: createAuthRouter({ config, authService, logger }),
  }));

  // Serve the built dashboard when it exists (npm run build in /frontend), with a fallback for client-side routes.
  const dist = path.resolve(process.env.FRONTEND_DIST || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist'));
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
