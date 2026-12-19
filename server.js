import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';
import { createGeminiClient, missingCredentialsClient } from './src/services/gemini.js';

const config = loadConfig();
const hasCredentials = Boolean(config.apiKey) || config.useVertex;
if (!hasCredentials) console.warn('No GEMINI_API_KEY set: AI features will return a configuration error.');

const app = createApp({
  ai: hasCredentials ? createGeminiClient(config) : missingCredentialsClient,
  rateLimitPerMinute: config.rateLimitPerMinute,
});

const server = app.listen(config.port, () => {
  console.log(`Year-in-Review Analyst listening on :${config.port} (model ${config.model})`);
});

// Cloud Run sends SIGTERM before stopping an instance.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
