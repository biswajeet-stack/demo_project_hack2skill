/**
 * Thin wrapper around the Firebase Auth Identity Toolkit REST API.
 * Keeps strict CSP (`script-src 'self'`, `connect-src 'self'`) and lets tests
 * inject a fake auth client offline.
 *
 * @typedef {Object} AuthUser
 * @property {string} uid
 * @property {string} email
 * @property {boolean} isAnonymous
 * @property {string} displayName
 *
 * @typedef {Object} AuthClient
 * @property {boolean} isConfigured
 * @property {(email: string, password: string, displayName?: string) => Promise<{user: AuthUser, idToken: string}>} signUp
 * @property {(email: string, password: string) => Promise<{user: AuthUser, idToken: string}>} signIn
 * @property {() => Promise<{user: AuthUser, idToken: string}>} signInGuest
 * @property {(idToken: string) => Promise<AuthUser|null>} verifyToken
 */
import crypto from 'node:crypto';
import { HttpError } from '../lib/errors.js';
import { LruCache } from '../lib/cache.js';

const TOOLKIT_BASE = 'https://identitytoolkit.googleapis.com/v1';

const ERROR_MESSAGES = {
  EMAIL_EXISTS: 'An account with that email already exists. Try signing in instead.',
  INVALID_LOGIN_CREDENTIALS: 'Invalid email or password.',
  EMAIL_NOT_FOUND: 'No account found with that email.',
  INVALID_PASSWORD: 'Incorrect password.',
  WEAK_PASSWORD: 'Password must be at least 6 characters.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many failed attempts. Please wait a minute and try again.',
  USER_DISABLED: 'This account has been disabled.',
  INVALID_EMAIL: 'Please enter a valid email address.',
  MISSING_PASSWORD: 'Please enter your password.',
};

/**
 * Setup problems: the user can't fix these, the app owner can. They return
 * 503 with a message that names the exact Firebase console setting.
 */
const SETUP_ERRORS = [
  [/^CONFIGURATION_NOT_FOUND/, 'Firebase Authentication is not set up for this project yet. In the Firebase console, open Authentication and click "Get started".'],
  [/^(OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED)/, 'Email/password sign-in is turned off. Enable it in Firebase console → Authentication → Sign-in method.'],
  [/^ADMIN_ONLY_OPERATION/, 'Guest sign-in is turned off. Enable "Anonymous" in Firebase console → Authentication → Sign-in method.'],
  [/API key not valid|API_KEY_INVALID/i, 'FIREBASE_WEB_API_KEY is not valid. Copy the Web API key from Firebase console → Project settings → General.'],
  [/referer|referrer|API_KEY_HTTP_REFERRER_BLOCKED/i, 'The Firebase Web API key only allows browser requests, but this app signs in from the server. In Google Cloud console → APIs & Services → Credentials, set the key\'s application restriction to "None" (keep the API restriction to Identity Toolkit).'],
  [/PERMISSION_DENIED|has not been used in project|SERVICE_DISABLED/i, 'The Identity Toolkit API is blocked for this key or project. Enable "Identity Toolkit API" in Google Cloud console and check the key\'s API restrictions.'],
];

/**
 * Map a Firebase Identity Toolkit error to {status, message}. Unknown errors
 * keep a generic message but include the Firebase code, so the cause is visible.
 */
export function describeAuthError(httpStatus, rawMessage) {
  const raw = String(rawMessage ?? '');
  for (const [pattern, message] of SETUP_ERRORS) {
    if (pattern.test(raw)) return { status: 503, message };
  }
  const key = raw.split(/[\s:]/)[0];
  if (ERROR_MESSAGES[key]) return { status: httpStatus === 400 ? 401 : httpStatus, message: ERROR_MESSAGES[key] };
  return {
    status: httpStatus === 400 ? 401 : (httpStatus || 502),
    message: `Sign-in failed${key ? ` (Firebase: ${key})` : ''}. Please try again.`,
  };
}

async function callToolkit(endpoint, apiKey, payload) {
  let res;
  try {
    res = await fetch(`${TOOLKIT_BASE}/${endpoint}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('Firebase Auth unreachable:', endpoint, err?.message);
    throw new HttpError(502, 'Could not reach Firebase Authentication. Please try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const raw = data?.error?.message ?? '';
    // Log the real Firebase code server-side (never the password or token).
    console.warn('Firebase Auth error:', endpoint, res.status, raw);
    const { status, message } = describeAuthError(res.status, raw);
    throw new HttpError(status, message);
  }
  return data;
}

/**
 * Create a Firebase Auth REST client using the project's Web API key.
 * @param {{apiKey: string}} config
 * @returns {AuthClient}
 */
export function createFirebaseAuthClient({ apiKey }) {
  const toUser = (data, fallbackEmail = '', isAnonymous = false) => ({
    uid: String(data.localId ?? ''),
    email: String(data.email ?? fallbackEmail),
    isAnonymous,
    displayName: String(data.displayName ?? ''),
  });

  return {
    isConfigured: true,

    async signUp(email, password, displayName = '') {
      const data = await callToolkit('accounts:signUp', apiKey, {
        email,
        password,
        returnSecureToken: true,
      });
      let finalDisplayName = '';
      if (displayName) {
        try {
          const updated = await callToolkit('accounts:update', apiKey, {
            idToken: data.idToken,
            displayName,
            returnSecureToken: false,
          });
          finalDisplayName = String(updated.displayName ?? displayName);
        } catch {
          finalDisplayName = '';
        }
      }
      return {
        user: { ...toUser(data, email, false), displayName: finalDisplayName },
        idToken: String(data.idToken),
      };
    },

    async signIn(email, password) {
      const data = await callToolkit('accounts:signInWithPassword', apiKey, {
        email,
        password,
        returnSecureToken: true,
      });
      return { user: toUser(data, email, false), idToken: String(data.idToken) };
    },

    async signInGuest() {
      const data = await callToolkit('accounts:signUp', apiKey, { returnSecureToken: true });
      return { user: toUser(data, '', true), idToken: String(data.idToken) };
    },

    async verifyToken(idToken) {
      if (!idToken) return null;
      try {
        const data = await callToolkit('accounts:lookup', apiKey, { idToken });
        const u = data?.users?.[0];
        if (!u?.localId) return null;
        return {
          uid: String(u.localId),
          email: String(u.email ?? ''),
          isAnonymous: !u.email,
          displayName: String(u.displayName ?? ''),
        };
      } catch {
        // Expired/invalid token → signed out. callToolkit already logged the
        // Firebase code, so setup problems are visible in the server logs.
        return null;
      }
    },
  };
}

/** Used when FIREBASE_WEB_API_KEY is not configured. */
export const missingAuthClient = {
  isConfigured: false,
  async signUp() {
    throw new HttpError(503, 'Firebase Authentication is not configured. Set FIREBASE_WEB_API_KEY.');
  },
  async signIn() {
    throw new HttpError(503, 'Firebase Authentication is not configured. Set FIREBASE_WEB_API_KEY.');
  },
  async signInGuest() {
    throw new HttpError(503, 'Firebase Authentication is not configured. Set FIREBASE_WEB_API_KEY.');
  },
  async verifyToken() {
    return null;
  },
};

/** In-memory AuthClient for offline tests. */
export function createMemoryAuthClient() {
  const usersByEmail = new Map();
  const tokens = new Map();

  return {
    isConfigured: true,
    async signUp(email, password, displayName = '') {
      const key = email.toLowerCase();
      if (usersByEmail.has(key)) throw new HttpError(409, ERROR_MESSAGES.EMAIL_EXISTS);
      const user = { uid: `u_${crypto.randomBytes(4).toString('hex')}`, email: key, isAnonymous: false, displayName };
      usersByEmail.set(key, { user, password });
      const idToken = `tok_${crypto.randomBytes(8).toString('hex')}`;
      tokens.set(idToken, user);
      return { user, idToken };
    },
    async signIn(email, password) {
      const rec = usersByEmail.get(email.toLowerCase());
      if (!rec || rec.password !== password) throw new HttpError(401, ERROR_MESSAGES.INVALID_LOGIN_CREDENTIALS);
      const idToken = `tok_${crypto.randomBytes(8).toString('hex')}`;
      tokens.set(idToken, rec.user);
      return { user: rec.user, idToken };
    },
    async signInGuest() {
      const user = { uid: `g_${crypto.randomBytes(4).toString('hex')}`, email: '', isAnonymous: true, displayName: 'Guest' };
      const idToken = `tok_${crypto.randomBytes(8).toString('hex')}`;
      tokens.set(idToken, user);
      return { user, idToken };
    },
    async verifyToken(idToken) {
      return tokens.get(idToken) ?? null;
    },
  };
}

/**
 * Remember verified sessions for a few minutes, so page loads and API calls
 * don't each make a network round trip to Firebase to re-check the same token.
 * Only successful checks are cached; the cache is bounded (LRU + TTL).
 * @param {AuthClient} client
 * @param {{ttlMs?: number, maxEntries?: number}} [opts]
 * @returns {AuthClient}
 */
export function withSessionCache(client, { ttlMs = 5 * 60 * 1000, maxEntries = 500 } = {}) {
  if (!client?.isConfigured) return client;
  const cache = new LruCache({ ttlMs, maxEntries });
  return {
    ...client,
    async verifyToken(idToken) {
      if (!idToken) return null;
      const key = crypto.createHash('sha256').update(String(idToken)).digest('hex');
      const hit = cache.get(key);
      if (hit) return hit;
      const user = await client.verifyToken(idToken);
      if (user) cache.set(key, user);
      return user;
    },
  };
}
