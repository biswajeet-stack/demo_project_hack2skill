/**
 * Express app factory. Dependencies are injected so tests can run the full
 * HTTP stack against a fake model.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import { createApiRouter } from './routes/api.js';
import { createAnalyst } from './services/analyst.js';
import { missingFirebaseStore } from './services/reviews.js';
import { missingAuthClient, withSessionCache } from './services/auth.js';
import { HttpError } from './lib/errors.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

/**
 * @param {{
 *   ai: import('./services/gemini.js').AiClient,
 *   reviewStore?: import('./services/reviews.js').ReviewStore & {isConfigured?: boolean},
 *   authClient?: import('./services/auth.js').AuthClient,
 *   aiConfigured?: boolean,
 *   model?: string,
 *   rateLimitPerMinute?: number,
 * }} deps
 */
export function createApp({
  ai,
  reviewStore = missingFirebaseStore,
  authClient = missingAuthClient,
  aiConfigured = true,
  model = '',
  rateLimitPerMinute = 30,
}) {
  authClient = withSessionCache(authClient);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Cloud Run sits behind one proxy hop.

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));

  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));

  app.use('/api', rateLimit({
    windowMs: 60_000,
    limit: rateLimitPerMinute,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a minute and try again.' },
  }));
  app.use('/api', createApiRouter(createAnalyst({ ai }), reviewStore, { aiConfigured, model, authClient }));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));

  // Server-side auth gate: redirect unauthenticated visitors straight to /auth.html
  // before any app HTML is sent (zero flash of the dashboard).
  const authGate = async (req, res, next) => {
    if (!authClient?.isConfigured) return next();
    const match = String(req.headers.cookie ?? '').match(/(?:^|;\s*)yr_token=([^;]+)/);
    const token = match ? decodeURIComponent(match[1]) : '';
    const user = token ? await authClient.verifyToken(token) : null;
    if (!user) return res.redirect(302, '/auth.html');
    return next();
  };
  app.get(['/', '/index.html'], (req, res, next) => {
    authGate(req, res, next).catch(next);
  });

  app.use(express.static(PUBLIC_DIR, { maxAge: '1h', index: 'index.html' }));

  // Central error handler: user-safe messages only, never stack traces.
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Upload is too large (max 2 MB of parsed data).' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON.' });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('Unexpected error:', err);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
}
