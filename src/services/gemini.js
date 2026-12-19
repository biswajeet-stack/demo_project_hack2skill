/**
 * Thin wrapper around the Gemini SDK that always returns parsed JSON.
 * Other modules depend only on the `generateJson` interface, so tests can
 * inject a fake model.
 *
 * @typedef {Object} AiClient
 * @property {(req: {system: string, prompt: string, schema: object, temperature?: number, maxOutputTokens?: number}) => Promise<any>} generateJson
 */
import { GoogleGenAI } from '@google/genai';
import { HttpError } from '../lib/errors.js';

/**
 * @param {{apiKey?: string, useVertex?: boolean, project?: string, location?: string, model: string, timeoutMs: number}} config
 * @returns {AiClient}
 */
export function createGeminiClient(config) {
  const sdk = config.useVertex
    ? new GoogleGenAI({ vertexai: true, project: config.project, location: config.location, httpOptions: { timeout: config.timeoutMs } })
    : new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { timeout: config.timeoutMs } });

  const fallbackModels = ['gemini-3.1-flash-lite'].filter((m) => m !== config.model);

  async function callOnce({ system, prompt, schema, temperature, maxOutputTokens, model }) {
    const response = await sdk.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature,
        maxOutputTokens,
      },
    });
    return JSON.parse(response.text ?? '');
  }

  return {
    async generateJson({ system, prompt, schema, temperature = 0.4, maxOutputTokens = 8192 }) {
      const candidates = [config.model, ...fallbackModels];
      for (const model of candidates) {
        try {
          return await callOnce({ system, prompt, schema, temperature, maxOutputTokens, model });
        } catch (err) {
          // 404 = model id not found or retired: fall back instead of failing every request.
          const retryable = err instanceof SyntaxError || err?.status === 404 || err?.status === 429 || err?.status >= 500;
          if (!retryable) {
            console.error('Gemini call failed:', model, err?.status ?? '', err?.message);
            throw new HttpError(502, 'The AI service could not complete this request. Please try again.');
          }
          console.warn('Gemini retrying with fallback after:', model, err?.status ?? err?.message);
        }
      }
      throw new HttpError(502, 'The AI service could not complete this request. Please try again.');
    },
  };
}

/** Used when no credentials are configured: every AI call fails with a clear message. */
export const missingCredentialsClient = {
  async generateJson() {
    throw new HttpError(503, 'The AI engine is not configured. Set GEMINI_API_KEY (or USE_VERTEX_AI=true on Google Cloud).');
  },
};
