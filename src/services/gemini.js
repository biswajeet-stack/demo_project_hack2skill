/**
 * Thin wrapper around the Gemini SDK that always returns parsed JSON.
 * Other modules depend only on the `generateJson` interface, so tests can
 * inject a fake model.
 *
 * @typedef {Object} AiClient
 * @property {(req: {system: string, prompt: string, schema: object, temperature?: number}) => Promise<any>} generateJson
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

  async function callOnce({ system, prompt, schema, temperature }) {
    const response = await sdk.models.generateContent({
      model: config.model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature,
        maxOutputTokens: 8192,
      },
    });
    return JSON.parse(response.text ?? '');
  }

  return {
    async generateJson({ system, prompt, schema, temperature = 0.4 }) {
      // One retry covers the occasional truncated or malformed JSON response.
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          return await callOnce({ system, prompt, schema, temperature });
        } catch (err) {
          const retryable = err instanceof SyntaxError || err?.status === 429 || err?.status >= 500;
          if (attempt === 2 || !retryable) {
            console.error('Gemini call failed:', err?.status ?? '', err?.message);
            throw new HttpError(502, 'The AI service could not complete this request. Please try again.');
          }
        }
      }
      throw new HttpError(502, 'The AI service could not complete this request.');
    },
  };
}

/** Used when no credentials are configured: every AI call fails with a clear message. */
export const missingCredentialsClient = {
  async generateJson() {
    throw new HttpError(503, 'The AI engine is not configured. Set GEMINI_API_KEY (or USE_VERTEX_AI=true on Google Cloud).');
  },
};
