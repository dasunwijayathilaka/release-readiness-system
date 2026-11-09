import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { config } from './config';
import { attachUser } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error';
import { apiLimiter, cookieParser, corsPolicy, csrfGuard, loginLimiter, securityHeaders } from './middleware/security';
import { authRouter } from './modules/auth/routes';
import { blockersRouter } from './modules/blockers/routes';
import { dashboardRouter } from './modules/dashboard/routes';
import { releasesRouter } from './modules/releases/routes';

export interface CreateAppOptions {
  rateLimitAuth?: number;
  rateLimitApi?: number;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(securityHeaders);
  app.use(corsPolicy);
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(csrfGuard);
  app.use('/api', apiLimiter(options.rateLimitApi));

  app.use(attachUser);

  app.get('/api/health', (_req, res) => {
    res.json({ data: { status: 'ok', service: 'release-readiness' } });
  });

  app.use('/api/auth', authRouter({ loginLimiter: loginLimiter(options.rateLimitAuth) }));
  app.use('/api', releasesRouter);
  app.use('/api', blockersRouter);
  app.use('/api', dashboardRouter);

  // Serve the built SPA when client/dist exists (production or preview).
  // dev run: <project>/server -> ../client/dist; compiled run: <project>/dist/server -> ../../client/dist
  const distCandidates = [path.resolve(__dirname, '../client/dist'), path.resolve(__dirname, '../../client/dist')];
  const distDir = distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));
  if (distDir) {
    app.use(express.static(distDir, { index: false, maxAge: config.isProd ? '1h' : 0 }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api')) return next();
      if (!req.accepts('html')) return next();
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
