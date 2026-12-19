/**
 * End-to-end tests of the HTTP API with a fake model, so they run offline
 * and deterministically.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createMemoryReviewStore } from '../src/services/reviews.js';
import { createMemoryAuthClient } from '../src/services/auth.js';

const calls = [];
const fakeAi = {
  async generateJson({ prompt }) {
    calls.push(prompt);
    if (prompt.includes('Analyse this year')) {
      return {
        summary: 'A year of two halves.',
        insights: [
          { kind: 'pattern', title: 'Crunch', detail: 'd', period: 'Mar', evidence: ['E1', 'E404'], confidence: 'high', evidenceNote: '' },
          { kind: 'blind_spot', title: 'Invented', detail: 'd', period: 'Jun', evidence: ['E999'], confidence: 'high', evidenceNote: '' },
        ],
        months: [{ month: '2026-03', energy: 9, label: 'Crunch', evidence: ['E1'] }, { month: 'bad', energy: 1, label: '', evidence: [] }],
        gaps: ['No data for February.'],
      };
    }
    if (prompt.includes('hello sneaky')) return { answer: 'Hi! You were busy in March [E1].', mode: 'chat', evidence: [], confidence: 'high', evidenceNote: '', followUps: [] };
    if (prompt.includes('hello there')) return { answer: 'Hi! Ask me anything about your year.', mode: 'chat', evidence: [], confidence: 'high', evidenceNote: '', followUps: ['Which months drained me?'] };
    if (prompt.includes('linkedin please')) return { answer: 'Here is a draft [E1].', draft: 'Three launches [E1].\n\nOne lesson [E1, E2].', mode: 'data', evidence: ['E1'], confidence: 'high', evidenceNote: '', followUps: [] };
    if (prompt.includes('User message')) return { answer: 'March [E1] and [E77].', mode: 'data', evidence: ['E1'], confidence: 'medium', evidenceNote: '', followUps: ['Why?'] };
    if (prompt.includes('insight_under_challenge')) return { verdict: 'revised', response: 'Fair point.', insight: { title: 'New', detail: 'd', period: 'Mar', evidence: ['E1'], confidence: 'medium', evidenceNote: '' } };
    if (prompt.includes('realistic plan')) return { headline: 'Fewer heroics', capacityNote: 'One big push', quarters: [{ quarter: 'Q1', focus: 'Rest', commitments: [{ action: 'a', why: 'w', measure: 'm', basedOn: ['I1', 'I9'], evidence: ['E1', 'E5'] }] }], stopDoing: [], risks: [] };
    if (prompt.includes('shareable year-in-review')) return { title: 'My year with Meera', subtitle: 's', sections: [{ heading: 'h', body: 'Launch [E1] went well.' }], closing: 'c' };
    throw new Error('unexpected prompt');
  },
};

const records = [
  { id: 'E1', source: 'journal.md', type: 'journal', date: '2026-03-08', text: 'Working Saturdays, exhausted.', private: false },
  { id: 'E2', source: 'family.md', type: 'journal', date: '2026-03-15', text: 'SECRET family hospital visit', private: true },
];

let server;
let base;
before(async () => {
  server = createApp({
    ai: fakeAi,
    reviewStore: createMemoryReviewStore(),
    authClient: createMemoryAuthClient(),
    aiConfigured: true,
    model: 'gemini-3.5-flash',
    rateLimitPerMinute: 1000,
  }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('analyze verifies citations, clamps scores and drops malformed months', async () => {
  const res = await post('/api/analyze', { records });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.insights[0].evidence, ['E1']);
  assert.equal(body.insights[0].id, 'I1');
  assert.equal(body.insights[1].unsupported, true);
  assert.equal(body.insights[1].confidence, 'low');
  assert.deepEqual(body.months, [{ month: '2026-03', energy: 5, label: 'Crunch', evidence: ['E1'] }]);
});

test('ask: small talk is not flagged as thin evidence, data claims still are', async () => {
  const chat = await (await post('/api/ask', { records, question: 'hello there' })).json();
  assert.equal(chat.mode, 'chat');
  assert.equal(chat.evidenceNote, '');
  const sneaky = await (await post('/api/ask', { records, question: 'hello sneaky' })).json();
  assert.equal(sneaky.mode, 'data', 'a "chat" reply that cites records is treated as a data claim');
});

test('ask returns drafts free of citation markers, keeping their sources', async () => {
  const body = await (await post('/api/ask', { records, question: 'linkedin please' })).json();
  assert.equal(body.draft, 'Three launches.\n\nOne lesson.');
  assert.deepEqual(body.evidence, ['E1']);
  const plain = await (await post('/api/ask', { records, question: 'hello there' })).json();
  assert.equal(plain.draft, '');
});

test('ask replaces invented inline citations', async () => {
  const body = await (await post('/api/ask', { records, question: 'Which months drained me?' })).json();
  assert.equal(body.answer, 'March [E1] and [?].');
});

test('challenge returns a revised insight keeping its id', async () => {
  const body = await (await post('/api/challenge', { records, insight: { id: 'I1', kind: 'pattern', title: 'Crunch', evidence: ['E1'] }, objection: 'I chose that.' })).json();
  assert.equal(body.verdict, 'revised');
  assert.equal(body.insight.id, 'I1');
  assert.equal(body.insight.title, 'New');
});

test('plan filters unknown insight and evidence ids', async () => {
  const body = await (await post('/api/plan', { records, insights: [{ id: 'I1', title: 'Crunch', evidence: ['E1'] }] })).json();
  assert.deepEqual(body.quarters[0].commitments[0].basedOn, ['I1']);
  assert.deepEqual(body.quarters[0].commitments[0].evidence, ['E1']);
});

test('story never sends private records to the model and redacts terms', async () => {
  calls.length = 0;
  const res = await post('/api/story', {
    records,
    insights: [{ id: 'I1', title: 'Family stress', evidence: ['E2'] }, { id: 'I2', title: 'Crunch', evidence: ['E1'] }],
    tone: 'upbeat',
    privateTerms: ['Meera'],
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].includes('SECRET'), 'private record leaked into prompt');
  assert.ok(!calls[0].includes('Family stress'), 'insight citing private evidence leaked into prompt');
  assert.equal(body.story.title, 'My year with [private]');
  assert.equal(body.story.sections[0].body, 'Launch went well.');
  assert.deepEqual(body.excluded, { records: 1, insights: 1 });
});

test('rejects invalid input with clear 4xx errors', async () => {
  assert.equal((await post('/api/analyze', { records: [] })).status, 400);
  assert.equal((await post('/api/ask', { records })).status, 400);
  const bad = await fetch(`${base}/api/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(bad.status, 400);
  assert.equal((await post('/api/nope', {})).status, 404);
});

test('redirects unauthenticated / to auth.html and serves with security headers', async () => {
  const redir = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get('location'), '/auth.html');
  const res = await fetch(`${base}/auth.html`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('reports status without leaking secrets', async () => {
  const res = await fetch(`${base}/api/status`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { aiConfigured: true, firebaseConfigured: true, authConfigured: true, model: 'gemini-3.5-flash' });
});

test('supports signup, login, guest auth, cookie check and logout', async () => {
  assert.equal((await fetch(`${base}/auth.html`)).status, 200);

  const badEmail = await post('/api/auth/signup', { email: 'not-an-email', password: 'password123' });
  assert.equal(badEmail.status, 400);

  const signupRes = await post('/api/auth/signup', { email: 'founder@pulsestack.test', password: 'password123', displayName: 'Alex' });
  assert.equal(signupRes.status, 200);
  const cookie = signupRes.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^yr_token=/);

  const meBody = await (await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } })).json();
  assert.equal(meBody.user.email, 'founder@pulsestack.test');
  assert.equal(meBody.user.displayName, 'Alex');

  const wrongPw = await post('/api/auth/login', { email: 'founder@pulsestack.test', password: 'wrong' });
  assert.equal(wrongPw.status, 401);

  const guestRes = await post('/api/auth/guest', {});
  assert.equal(guestRes.status, 200);
  assert.equal((await guestRes.json()).user.isAnonymous, true);

  const logoutRes = await post('/api/auth/logout', {});
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get('set-cookie'), /Max-Age=0/);
});

test('saves, lists, loads and deletes reviews for the signed-in user', async () => {
  const signup = await post('/api/auth/signup', { email: 'owner@pulsestack.test', password: 'password123' });
  const cookie = signup.headers.get('set-cookie').split(';')[0];
  const authed = { headers: { Cookie: cookie } };
  const authedPost = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });

  const saveRes = await authedPost('/api/reviews', {
    title: 'My 2026 Review',
    sources: [{ name: 'journal.md', type: 'journal', private: false, records }],
    analysis: { summary: 'Good year', insights: [{ id: 'I1', title: 'Crunch', evidence: ['E1'] }], months: [], gaps: [] },
  });
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.ok(saved.id);
  assert.equal(saved.insightCount, 1);

  const listBody = await (await fetch(`${base}/api/reviews`, authed)).json();
  assert.equal(listBody.reviews.length, 1);
  assert.equal(listBody.reviews[0].title, 'My 2026 Review');

  const loaded = await (await fetch(`${base}/api/reviews/${saved.id}`, authed)).json();
  assert.equal(loaded.analysis.summary, 'Good year');

  assert.equal((await fetch(`${base}/api/reviews/bad!id`, authed)).status, 400);
  assert.equal((await authedPost('/api/reviews', { title: 'No analysis' })).status, 400);

  const delRes = await fetch(`${base}/api/reviews/${saved.id}`, { method: 'DELETE', ...authed });
  assert.equal(delRes.status, 200);
  assert.equal((await fetch(`${base}/api/reviews/${saved.id}`, authed)).status, 404);
});
