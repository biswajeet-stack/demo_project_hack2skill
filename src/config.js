/** Runtime configuration, read once from the environment. */
export function loadConfig(env = process.env) {
  return Object.freeze({
    port: Number(env.PORT) || 8080,
    apiKey: env.GEMINI_API_KEY ?? '',
    useVertex: env.USE_VERTEX_AI === 'true',
    project: env.GOOGLE_CLOUD_PROJECT ?? '',
    location: env.GOOGLE_CLOUD_LOCATION ?? 'us-central1',
    model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    timeoutMs: Number(env.AI_TIMEOUT_MS) || 60_000,
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE) || 30,
    firebaseProjectId: env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '',
    firebaseWebApiKey: env.FIREBASE_WEB_API_KEY || '',
  });
}
