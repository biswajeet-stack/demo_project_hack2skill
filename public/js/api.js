/** Client for the server API with timeouts and readable errors. */

const TIMEOUT_MS = 90_000;

/**
 * POST JSON and return the parsed response, throwing an Error whose message
 * is safe to show the user.
 * @param {string} path
 * @param {object} body
 */
export async function postJson(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('The analysis took too long. Try again, or with fewer files.', { cause: err });
    if (err instanceof TypeError) throw new Error('Network error. Check your connection and try again.', { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
