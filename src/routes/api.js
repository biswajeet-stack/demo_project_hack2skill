/**
 * HTTP layer: validate input, call the analyst, return JSON. No business
 * logic lives here.
 */
import { Router } from 'express';
import { HttpError } from '../lib/errors.js';
import {
  LIMITS, cleanString, validateHistory, validateInsights, validateRecords, validateTerms,
} from '../lib/validate.js';
import { DatasetStore } from '../lib/datasets.js';
import { lensOrDefault } from '../../public/js/lenses.js';

const REVIEW_ID_PATTERN = /^[A-Za-z0-9_-]{4,64}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_COOKIE = 'yr_token';
// Firestore documents are capped at 1 MiB; leave headroom for metadata.
const MAX_REVIEW_BYTES = 900_000;

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try { out[key] = decodeURIComponent(val); } catch { out[key] = val; }
  }
  return out;
}

/**
 * Mark the cookie Secure only when the request really arrived over HTTPS
 * (directly or via Render/Cloud Run's proxy). Browsers silently drop Secure
 * cookies on plain http, which caused a sign-in loop when NODE_ENV=production
 * was used without HTTPS.
 */
function isHttps(req) {
  return req.secure || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
}

function setAuthCookie(req, res, token) {
  const isSecure = isHttps(req);
  const attrs = [
    `${AUTH_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=3600',
    ...(isSecure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearAuthCookie(req, res) {
  const isSecure = isHttps(req);
  const attrs = [
    `${AUTH_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...(isSecure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

/** Forward async errors to the error middleware. */
const handle = (fn) => (req, res, next) => fn(req, res).then((body) => res.json(body)).catch(next);

/**
 * @param {ReturnType<import('../services/analyst.js').createAnalyst>} analyst
 * @param {import('../services/reviews.js').ReviewStore & {isConfigured?: boolean}} [reviewStore]
 * @param {{aiConfigured?: boolean, model?: string, authClient?: import('../services/auth.js').AuthClient}} [meta]
 */
export function createApiRouter(analyst, reviewStore, meta = {}) {
  const router = Router();
  const authClient = meta.authClient;
  const datasets = meta.datasets ?? new DatasetStore();

  /**
   * Records for a request: by registered dataset id (cheap, preferred) or sent
   * inline (still supported). An unknown/expired id → 409 so the client re-registers.
   */
  function recordsFor(body) {
    if (body?.datasetId !== undefined) {
      const records = datasets.get(body.datasetId);
      if (!records) throw new HttpError(409, 'Your data session expired. Please try again.');
      return records;
    }
    return validateRecords(body?.records);
  }
  const lensFrom = (body) => lensOrDefault(typeof body?.lens === 'string' ? body.lens : '');

  /** Resolve the signed-in user from the HttpOnly cookie, or throw 401/503. */
  async function requireUser(req) {
    if (!authClient?.isConfigured) {
      throw new HttpError(503, 'Saving reviews needs Firebase Authentication. Set FIREBASE_WEB_API_KEY.');
    }
    const token = parseCookies(req.headers.cookie)[AUTH_COOKIE];
    const user = token ? await authClient.verifyToken(token) : null;
    if (!user?.uid) throw new HttpError(401, 'Sign in to save or load reviews.');
    return user;
  }

  /**
   * Load a review only if the caller owns it. "Missing" and "someone else's"
   * both return 404 so review ids cannot be probed.
   */
  async function ownedReview(id, uid) {
    if (!REVIEW_ID_PATTERN.test(id)) throw new HttpError(400, 'Invalid review id.');
    const review = await reviewStore.get(id);
    if (!review || review.ownerUid !== uid) throw new HttpError(404, 'Review not found.');
    return review;
  }

  router.get('/status', (_req, res) => {
    res.json({
      aiConfigured: Boolean(meta.aiConfigured),
      firebaseConfigured: Boolean(reviewStore?.isConfigured),
      authConfigured: Boolean(authClient?.isConfigured),
      model: meta.model ?? '',
    });
  });

  router.get('/auth/me', handle(async (req) => {
    if (!authClient) return { user: null };
    const token = parseCookies(req.headers.cookie)[AUTH_COOKIE];
    const user = token ? await authClient.verifyToken(token) : null;
    return { user };
  }));

  router.post('/auth/signup', handle(async (req, res) => {
    if (!authClient) throw new HttpError(503, 'Authentication is not configured.');
    const email = cleanString(req.body?.email, 'email', { max: 160, required: true });
    if (!EMAIL_PATTERN.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
    const password = String(req.body?.password ?? '');
    if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
    const displayName = cleanString(req.body?.displayName, 'name', { max: 80 });
    const { user, idToken } = await authClient.signUp(email, password, displayName);
    setAuthCookie(req, res, idToken);
    return { user };
  }));

  router.post('/auth/login', handle(async (req, res) => {
    if (!authClient) throw new HttpError(503, 'Authentication is not configured.');
    const email = cleanString(req.body?.email, 'email', { max: 160, required: true });
    const password = String(req.body?.password ?? '');
    if (!password) throw new HttpError(400, 'Please enter your password.');
    const { user, idToken } = await authClient.signIn(email, password);
    setAuthCookie(req, res, idToken);
    return { user };
  }));

  router.post('/auth/guest', handle(async (req, res) => {
    if (!authClient) throw new HttpError(503, 'Authentication is not configured.');
    const { user, idToken } = await authClient.signInGuest();
    setAuthCookie(req, res, idToken);
    return { user };
  }));

  router.post('/auth/logout', (req, res) => {
    clearAuthCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/reviews', handle(async (req) => {
    if (!reviewStore) throw new HttpError(503, 'Firebase Firestore is not configured.');
    const user = await requireUser(req);
    const reviews = await reviewStore.list(user.uid);
    return { reviews };
  }));

  router.get('/reviews/:id', handle(async (req) => {
    if (!reviewStore) throw new HttpError(503, 'Firebase Firestore is not configured.');
    const user = await requireUser(req);
    return ownedReview(req.params.id, user.uid);
  }));

  router.post('/reviews', handle(async (req) => {
    if (!reviewStore) throw new HttpError(503, 'Firebase Firestore is not configured.');
    const user = await requireUser(req);
    const title = cleanString(req.body?.title, 'title', { max: 120 }) || 'My Year in Review';
    const analysis = req.body?.analysis;
    if (!analysis || typeof analysis !== 'object' || !Array.isArray(analysis.insights)) {
      throw new HttpError(400, 'Run an analysis before saving a review.');
    }
    const id = req.body?.id ? cleanString(req.body.id, 'id', { max: 64 }) : undefined;
    // Updating an existing review is only allowed for its owner.
    const existing = id ? await ownedReview(id, user.uid) : null;
    const sources = Array.isArray(req.body?.sources) ? req.body.sources.slice(0, 50) : [];
    const plan = req.body?.plan && typeof req.body.plan === 'object' ? req.body.plan : null;
    const story = req.body?.story && typeof req.body.story === 'object' ? req.body.story : null;
    const chat = Array.isArray(req.body?.chat) ? req.body.chat.slice(-40) : [];
    if (JSON.stringify({ sources, analysis, plan, story, chat }).length > MAX_REVIEW_BYTES) {
      throw new HttpError(413, 'This review is too large to save (Firestore limit is 1 MB). Remove some sources and try again.');
    }
    const saved = await reviewStore.save({
      id, ownerUid: user.uid, createdAt: existing?.createdAt, title, sources, analysis, plan, story, chat,
    });
    return {
      id: saved.id,
      title: saved.title,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
      insightCount: saved.insightCount,
      sourceCount: saved.sourceCount,
      hasPlan: Boolean(saved.plan),
      hasStory: Boolean(saved.story),
    };
  }));

  router.delete('/reviews/:id', handle(async (req) => {
    if (!reviewStore) throw new HttpError(503, 'Firebase Firestore is not configured.');
    const user = await requireUser(req);
    await ownedReview(req.params.id, user.uid);
    const deleted = await reviewStore.remove(req.params.id);
    if (!deleted) throw new HttpError(404, 'Review not found.');
    return { deleted: true, id: req.params.id };
  }));

  /** Upload records once; later requests send only the returned datasetId. */
  router.post('/dataset', handle(async (req) => {
    const records = validateRecords(req.body?.records);
    return { datasetId: datasets.register(records), records: records.length };
  }));

  router.post('/analyze', handle(async (req) => {
    const records = recordsFor(req.body);
    const focus = cleanString(req.body?.focus, 'focus', { max: LIMITS.maxQuestion });
    const memory = cleanString(req.body?.memory, 'memory', { max: LIMITS.maxMemory });
    return analyst.analyze(records, focus, { lens: lensFrom(req.body), memory });
  }));

  router.post('/ask', handle(async (req) => {
    const records = recordsFor(req.body);
    const question = cleanString(req.body?.question, 'question', { max: LIMITS.maxQuestion, required: true });
    return analyst.ask(records, validateInsights(req.body?.insights), validateHistory(req.body?.history), question, lensFrom(req.body));
  }));

  router.post('/challenge', handle(async (req) => {
    const records = recordsFor(req.body);
    const [insight] = validateInsights([req.body?.insight]);
    if (!insight?.title) throw new HttpError(400, 'Choose an insight to challenge.');
    const objection = cleanString(req.body?.objection, 'objection', { max: LIMITS.maxObjection, required: true });
    return analyst.challenge(records, insight, objection);
  }));

  router.post('/plan', handle(async (req) => {
    const records = recordsFor(req.body);
    const goals = cleanString(req.body?.goals, 'goals', { max: LIMITS.maxGoals });
    return analyst.plan(records, validateInsights(req.body?.insights), goals, lensFrom(req.body));
  }));

  router.post('/story', handle(async (req) => {
    const records = recordsFor(req.body);
    const tone = cleanString(req.body?.tone, 'tone', { max: 20 });
    return analyst.story(records, validateInsights(req.body?.insights), tone, validateTerms(req.body?.privateTerms), lensFrom(req.body));
  }));

  return router;
}
