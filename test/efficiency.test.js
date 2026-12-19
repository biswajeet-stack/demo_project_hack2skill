/**
 * Efficiency guarantees: cached session checks, right-sized model outputs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withSessionCache, missingAuthClient } from '../src/services/auth.js';
import { createAnalyst, OUTPUT_TOKENS } from '../src/services/analyst.js';

test('a verified session is reused instead of re-checking with Firebase every time', async () => {
  let calls = 0;
  const base = { isConfigured: true, async verifyToken(t) { calls += 1; return t === 'good' ? { uid: 'u1' } : null; } };
  const auth = withSessionCache(base);
  for (let i = 0; i < 5; i += 1) assert.equal((await auth.verifyToken('good')).uid, 'u1');
  assert.equal(calls, 1, 'one network check for five page loads');
  assert.equal(await auth.verifyToken('bad'), null);
  assert.equal(await auth.verifyToken('bad'), null);
  assert.equal(calls, 3, 'failed checks are never cached');
  assert.equal(withSessionCache(missingAuthClient), missingAuthClient, 'no-op when sign-in is off');
});

test('each operation asks the model for only as much output as it needs', async () => {
  const seen = [];
  const ai = { async generateJson(req) { seen.push(req.maxOutputTokens); return {}; } };
  const analyst = createAnalyst({ ai });
  const records = [{ id: 'E1', source: 'j.md', type: 'journal', date: '2026-01-01', text: 'x', private: false }];
  await analyst.analyze(records);
  await analyst.ask(records, [], [], 'q');
  await analyst.plan(records, [], '');
  await analyst.challenge(records, { id: 'I1', kind: 'pattern', title: 't', evidence: [] }, 'no');
  await analyst.story(records, [], 'upbeat', []);
  assert.deepEqual(seen, [OUTPUT_TOKENS.analyze, OUTPUT_TOKENS.ask, OUTPUT_TOKENS.plan, OUTPUT_TOKENS.challenge, OUTPUT_TOKENS.story]);
  assert.ok(OUTPUT_TOKENS.ask < OUTPUT_TOKENS.analyze);
});
