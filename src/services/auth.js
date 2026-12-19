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

const TOOLKIT_BASE = 'https://identitytoolkit.googleapis.com/v1';

const ERROR_MESSAGES = {
  EMAIL_EXISTS: 'An account with that email already exists. Try signing in instead.',
  INVALID_LOGIN_CREDENTIALS: 'Invalid email or password.',
  EMAIL_NOT_FOUND: 'No account found with that email.',
  INVALID_PASSWORD: 'Incorrect password.',
  WEAK_PASSWORD: 'Password must be at least 6 characters.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many failed attempts. Please wait a minute and try again.',
  USER_DISABLED: 'This account has been disabled.',
  OPERATION_NOT_ALLOWED: 'This sign-in method is not enabled in Firebase.',
};

function friendlyAuthError(code) {
  const key = String(code ?? '').split(' ')[0];
  return ERROR_MESSAGES[key] || 'Authentication failed. Please check your details and try again.';
}

async function callToolkit(endpoint, apiKey, payload) {
  const res = await fetch(`${TOOLKIT_BASE}/${endpoint}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new HttpError(res.status === 400 ? 401 : res.status, friendlyAuthError(data?.error?.message));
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
