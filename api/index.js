/**
 * Vercel serverless entry point wrapping the Express app.
 * Static assets in public/ are served by Vercel CDN; /api/* and /healthz
 * route here so GEMINI_API_KEY and Firebase credentials stay server-side.
 */
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createGeminiClient, missingCredentialsClient } from '../src/services/gemini.js';
import { missingFirebaseStore } from '../src/services/reviews.js';
import { createFirebaseAuthClient, missingAuthClient } from '../src/services/auth.js';

let cachedApp = null;

async function getApp() {
  if (cachedApp) return cachedApp;

  const config = loadConfig();
  const hasCredentials = Boolean(config.apiKey) || config.useVertex;

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '';
  const hasFirebaseCreds = Boolean(serviceAccountJson || process.env.GOOGLE_APPLICATION_CREDENTIALS);
  let reviewStore = missingFirebaseStore;
  if (hasFirebaseCreds) {
    try {
      const { createFirestoreReviewStore } = await import('../src/services/reviews.js');
      reviewStore = createFirestoreReviewStore({
        projectId: config.firebaseProjectId,
        serviceAccountJson: serviceAccountJson || undefined,
      });
    } catch (err) {
      console.warn('Could not initialize Firebase Firestore:', err?.message ?? err);
    }
  }

  const authClient = config.firebaseWebApiKey
    ? createFirebaseAuthClient({ apiKey: config.firebaseWebApiKey })
    : missingAuthClient;

  cachedApp = createApp({
    ai: hasCredentials ? createGeminiClient(config) : missingCredentialsClient,
    reviewStore,
    authClient,
    aiConfigured: hasCredentials,
    model: config.model,
    rateLimitPerMinute: config.rateLimitPerMinute,
  });
  return cachedApp;
}

export default async function handler(req, res) {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (err) {
    console.error('Vercel function error:', err);
    return res.status(500).json({ error: 'Server initialization error. Check Vercel logs and environment variables.' });
  }
}
