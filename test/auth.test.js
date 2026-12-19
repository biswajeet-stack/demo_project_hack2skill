/**
 * Sign-in diagnostics: Firebase setup errors must name the fix, and the
 * session cookie must only be Secure over real HTTPS (else browsers drop it
 * and the login gate loops back to /auth.html).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createMemoryAuthClient, describeAuthError } from '../src/services/auth.js';

test('Firebase setup errors become 503s that name the console setting', () => {
  assert.deepEqual(describeAuthError(400, 'CONFIGURATION_NOT_FOUND').status, 503);
  assert.match(describeAuthError(400, 'CONFIGURATION_NOT_FOUND').message, /Get started/);
  assert.match(describeAuthError(400, 'ADMIN_ONLY_OPERATION').message, /Anonymous/);
  assert.match(describeAuthError(400, 'OPERATION_NOT_ALLOWED').message, /Email\/password/);
  assert.match(describeAuthError(400, 'API key not valid. Please pass a valid API key.').message, /FIREBASE_WEB_API_KEY/);
  assert.match(describeAuthError(403, 'Requests from referer <empty> are blocked.').message, /restriction/);
});

test('user errors stay 401 with friendly text; unknown codes are shown, not hidden', () => {
  assert.deepEqual(describeAuthError(400, 'INVALID_LOGIN_CREDENTIALS'), { status: 401, message: 'Invalid email or password.' });
  assert.equal(describeAuthError(400, 'WEAK_PASSWORD : Password should be at least 6 characters').message, 'Password must be at least 6 characters.');
  assert.match(describeAuthError(400, 'SOMETHING_NEW').message, /Firebase: SOMETHING_NEW/);
});

test('session cookie is Secure only over HTTPS, even with NODE_ENV=production', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const server = createApp({ ai: { generateJson: async () => ({}) }, authClient: createMemoryAuthClient() }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/auth/guest`;
  try {
    const plain = await fetch(url, { method: 'POST' });
    assert.doesNotMatch(plain.headers.get('set-cookie'), /Secure/);
    const proxied = await fetch(url, { method: 'POST', headers: { 'X-Forwarded-Proto': 'https' } });
    assert.match(proxied.headers.get('set-cookie'), /Secure/);

    // Signed-in visitors reach the app; signed-out ones are sent to the login page.
    const cookie = proxied.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(url.replace('/api/auth/guest', '/'), { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(url.replace('/api/auth/guest', '/'), { redirect: 'manual' })).headers.get('location'), '/auth.html');
  } finally {
    server.close();
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});
