import fs from 'node:fs';
import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';
import { createGeminiClient, missingCredentialsClient } from './src/services/gemini.js';
import { createFirestoreReviewStore, missingFirebaseStore } from './src/services/reviews.js';
import { createFirebaseAuthClient, missingAuthClient } from './src/services/auth.js';

if (fs.existsSync('.env') && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile('.env');
}

const config = loadConfig();
const hasCredentials = Boolean(config.apiKey) || config.useVertex;
if (!hasCredentials) console.warn('No GEMINI_API_KEY set: AI features will return a configuration error.');

const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '';
const onGcp = Boolean(process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT);
const hasFirebase = Boolean(serviceAccountJson || process.env.GOOGLE_APPLICATION_CREDENTIALS || (onGcp && config.firebaseProjectId));
let reviewStore = missingFirebaseStore;
if (hasFirebase) {
  try {
    reviewStore = createFirestoreReviewStore({
      projectId: config.firebaseProjectId,
      serviceAccountJson: serviceAccountJson || undefined,
    });
    console.log(`Firebase Firestore enabled (project ${config.firebaseProjectId || 'default'}).`);
  } catch (err) {
    console.warn('Could not initialize Firebase Firestore:', err?.message ?? err);
  }
} else {
  console.warn('No Firebase Admin credentials set: Cloud Firestore save/load is disabled on this host.');
}

const authClient = config.firebaseWebApiKey
  ? createFirebaseAuthClient({ apiKey: config.firebaseWebApiKey })
  : missingAuthClient;
if (authClient.isConfigured) console.log('Firebase Auth enabled (email/password + guest).');

const app = createApp({
  ai: hasCredentials ? createGeminiClient(config) : missingCredentialsClient,
  reviewStore,
  authClient,
  aiConfigured: hasCredentials,
  model: config.model,
  rateLimitPerMinute: config.rateLimitPerMinute,
});

const server = app.listen(config.port, () => {
  console.log(`Year-in-Review Analyst listening on :${config.port} (model ${config.model})`);
});

// Cloud Run / Render send SIGTERM before stopping an instance.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
