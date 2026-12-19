/** Client controller for /auth.html (Firebase Auth via server endpoints). */
import { postJson, getJson } from './api.js';

const $ = (id) => document.getElementById(id);

function setStatus(message, isError = false) {
  const el = $('auth-status');
  el.textContent = message;
  el.classList.toggle('error', isError);
}

function setMode(mode) {
  const isLogin = mode === 'login';
  $('mode-login').setAttribute('aria-selected', String(isLogin));
  $('mode-signup').setAttribute('aria-selected', String(!isLogin));
  $('mode-login').tabIndex = isLogin ? 0 : -1;
  $('mode-signup').tabIndex = isLogin ? -1 : 0;
  $('form-login').hidden = !isLogin;
  $('form-signup').hidden = isLogin;
  setStatus('');
}

async function runAuth(button, label, task) {
  const original = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = label;
  try {
    await task();
    window.location.href = '/';
  } catch (err) {
    setStatus(err.message, true);
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = original;
  }
}

async function init() {
  try {
    const { user } = await getJson('/api/auth/me');
    if (user) {
      setStatus(`Signed in as ${user.isAnonymous ? 'Guest' : (user.displayName || user.email)}.`);
    }
  } catch {
    // Non-fatal.
  }

  $('mode-login').addEventListener('click', () => setMode('login'));
  $('mode-signup').addEventListener('click', () => setMode('signup'));

  $('form-login').addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = e.submitter ?? $('form-login').querySelector('[type=submit]');
    runAuth(btn, 'Signing in…', () => postJson('/api/auth/login', {
      email: $('login-email').value.trim(),
      password: $('login-password').value,
    }));
  });

  $('form-signup').addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = e.submitter ?? $('form-signup').querySelector('[type=submit]');
    runAuth(btn, 'Creating account…', () => postJson('/api/auth/signup', {
      displayName: $('signup-name').value.trim(),
      email: $('signup-email').value.trim(),
      password: $('signup-password').value,
    }));
  });

  $('guest-btn').addEventListener('click', (e) => {
    runAuth(e.currentTarget, 'Continuing as guest…', () => postJson('/api/auth/guest', {}));
  });
}

init();
