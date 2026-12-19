/** Client for the server API with timeouts and readable errors. */

const TIMEOUT_MS = 90_000;

/**
 * Our server always answers with JSON {error}. A response without it came
 * from the hosting platform (server waking up, restarting or crashed), so
 * explain that in plain words instead of "Request failed (502)".
 */
function hostErrorMessage(status) {
  if (status === 502 || status === 503) {
    return `The server isn't responding right now (error ${status}). If the app was idle it may be waking up: wait about 30 seconds and try again.`;
  }
  if (status === 504) return 'The server took too long to answer (error 504). Try again, or use fewer files.';
  if (status === 413) return 'That upload is too large. Try fewer or smaller files.';
  return `Something went wrong (error ${status}). Please try again.`;
}

/**
 * Fetch JSON with timeout and readable errors.
 * @param {string} path
 * @param {RequestInit} [options]
 */
async function requestJson(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, { ...options, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || hostErrorMessage(res.status));
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('The request took too long. Please try again.', { cause: err });
    if (err instanceof TypeError) throw new Error('Network error. Check your connection and try again.', { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST JSON and return the parsed response.
 * @param {string} path
 * @param {object} body
 */
export function postJson(path, body) {
  return requestJson(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * GET JSON from the server API.
 * @param {string} path
 */
export function getJson(path) {
  return requestJson(path, { method: 'GET' });
}

/**
 * DELETE a resource and return the parsed JSON response.
 * @param {string} path
 */
export function deleteJson(path) {
  return requestJson(path, { method: 'DELETE' });
}
