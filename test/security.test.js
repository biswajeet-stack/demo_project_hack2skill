/**
 * Regression tests for review ownership and parser robustness.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createMemoryReviewStore } from '../src/services/reviews.js';
import { createMemoryAuthClient, missingAuthClient } from '../src/services/auth.js';
import { csvToRecords, icsToRecords, normalizeDate } from '../public/js/parsers.js';

const fakeAi = { async generateJson() { return {}; } };
let server;
let base;

before(async () => {
  server = createApp({
    ai: fakeAi, reviewStore: createMemoryReviewStore(), authClient: createMemoryAuthClient(), rateLimitPerMinute: 1000,
  }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function signUp(email) {
  const res = await fetch(`${base}/api/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }),
  });
  return res.headers.get('set-cookie').split(';')[0];
}

const send = (method, path, cookie, body) => fetch(`${base}${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

const review = {
  title: "Alice's year",
  analysis: { insights: [] },
  sources: [{ name: 'family-notes.md', private: true, records: [{ id: 'E1', text: 'SECRET compensation note' }] }],
};

test('review endpoints require sign-in', async () => {
  assert.equal((await send('GET', '/api/reviews')).status, 401);
  assert.equal((await send('POST', '/api/reviews', null, review)).status, 401);
  assert.equal((await send('GET', '/api/reviews/abcd1234')).status, 401);
  assert.equal((await send('DELETE', '/api/reviews/abcd1234')).status, 401);
});

test('users can only see, change or delete their own reviews', async () => {
  const alice = await signUp('alice@example.test');
  const mallory = await signUp('mallory@example.test');

  const saved = await (await send('POST', '/api/reviews', alice, review)).json();
  assert.ok(saved.id);

  // Mallory cannot list, read, overwrite or delete Alice's review.
  assert.deepEqual((await (await send('GET', '/api/reviews', mallory)).json()).reviews, []);
  assert.equal((await send('GET', `/api/reviews/${saved.id}`, mallory)).status, 404);
  assert.equal((await send('POST', '/api/reviews', mallory, { ...review, id: saved.id, title: 'hijacked' })).status, 404);
  assert.equal((await send('DELETE', `/api/reviews/${saved.id}`, mallory)).status, 404);

  // Alice still has it, untouched, and can update it in place.
  const aliceList = (await (await send('GET', '/api/reviews', alice)).json()).reviews;
  assert.deepEqual(aliceList.map((r) => r.title), ["Alice's year"]);
  const updated = await (await send('POST', '/api/reviews', alice, { ...review, id: saved.id, title: 'Renamed' })).json();
  assert.equal(updated.id, saved.id);
  assert.equal(updated.createdAt, saved.createdAt);
});

test('oversized reviews are rejected before hitting the 1 MB Firestore limit', async () => {
  const alice = await signUp('big@example.test');
  const huge = { ...review, sources: [{ name: 'big.md', records: [{ id: 'E1', text: 'x'.repeat(950_000) }] }] };
  assert.equal((await send('POST', '/api/reviews', alice, huge)).status, 413);
});

test('reviews return 503 when auth is not configured', async () => {
  const s = createApp({ ai: fakeAi, reviewStore: createMemoryReviewStore(), authClient: missingAuthClient }).listen(0);
  await new Promise((resolve) => s.once('listening', resolve));
  const res = await fetch(`http://127.0.0.1:${s.address().port}/api/reviews`);
  s.close();
  assert.equal(res.status, 503);
});

test('normalizeDate reads month-only values', () => {
  assert.equal(normalizeDate('2026-03'), '2026-03-01');
  assert.equal(normalizeDate('2026-13'), null);
});

test('csv detection ignores look-alike headers (overtime, pto_days) and reads monthly data', () => {
  const csv = 'month,team,avg_overtime_hrs_per_week,avg_pto_days_taken,headcount\n2026-01,Platform,3,1.4,14\n2026-02,Platform,8,0.6,14';
  const records = csvToRecords(csv, { source: 'hr.csv', type: 'activity' });
  assert.deepEqual(records.map((r) => r.date), ['2026-01-01', '2026-02-01']);
  assert.equal(records[0].durationMin, undefined, 'per-week averages are not durations');
  assert.equal(records[0].category, 'Platform');
});

test('csv amount detection prefers actuals over budget columns', () => {
  const csv = 'month,department,budget_usd,actual_usd,variance_usd\n2026-08,Engineering,410000,472000,62000';
  const [record] = csvToRecords(csv, { source: 'spend.csv', type: 'expense' });
  assert.equal(record.date, '2026-08-01');
  assert.equal(record.amount, 472000);
});

test('csv date detection skips columns whose values are not dates', () => {
  const csv = 'time_zone,created_date,amount_usd\nUTC,2026-04-02,1200';
  const [record] = csvToRecords(csv, { source: 'deals.csv', type: 'activity' });
  assert.equal(record.date, '2026-04-02');
  assert.equal(record.amount, 1200);
});

test('cancelled calendar events are kept as evidence but add no scheduled time', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'DTSTART:20260708T210000Z', 'DTEND:20260708T213000Z', 'SUMMARY:1:1 Rachel / Priya', 'STATUS:CANCELLED', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20260709T210000Z', 'DTEND:20260709T213000Z', 'SUMMARY:Board prep\\, Q3', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const [cancelled, held] = icsToRecords(ics, { source: 'cal.ics' });
  assert.equal(cancelled.text, '[Cancelled] 1:1 Rachel / Priya');
  assert.equal(cancelled.durationMin, undefined);
  assert.equal(held.text, 'Board prep, Q3');
  assert.equal(held.durationMin, 30);
});
