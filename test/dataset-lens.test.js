/**
 * Efficiency (register data once, reuse by id) and research-driven features
 * (lenses, memory vs data, carry-overs) through the real HTTP API.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { LENS_IDS, LENSES, lensOrDefault } from '../public/js/lenses.js';

const prompts = [];
const fakeAi = {
  async generateJson({ prompt }) {
    prompts.push(prompt);
    if (prompt.includes('Analyse this year')) {
      return {
        summary: 's',
        insights: [{ kind: 'blind_spot', title: 'Carry-over', detail: 'Raised 6 times [E1].', period: 'Mar–Oct', evidence: ['E1'], confidence: 'high', evidenceNote: '' }],
        months: [{ month: '2026-03', energy: 2, label: 'Crunch', evidence: ['E1'] }],
        gaps: [],
        memoryCheck: { verdict: 'differs', detail: 'You remember March as calm, but [E1] and [E99] say otherwise.', evidence: ['E1', 'E99'] },
      };
    }
    if (prompt.includes('User message')) return { answer: 'March [E1].', mode: 'data', evidence: ['E1'], confidence: 'high', evidenceNote: '', followUps: [] };
    if (prompt.includes('realistic plan')) return { headline: 'h', capacityNote: 'c', quarters: [], stopDoing: [], risks: [] };
    return {};
  },
};
const records = [
  { id: 'E1', source: 'retro.md', type: 'retro', date: '2026-03-27', text: 'Action carried over again', private: false },
  { id: 'E2', source: 'journal.md', type: 'journal', date: '2026-03-20', text: 'Launch felt fine', private: false },
];

let server;
let base;
before(async () => {
  server = createApp({ ai: fakeAi, rateLimitPerMinute: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('records are registered once and reused by id', async () => {
  const reg = await (await post('/api/dataset', { records })).json();
  assert.match(reg.datasetId, /^[a-f0-9]{24}$/);
  assert.equal(reg.records, 2);
  const again = await (await post('/api/dataset', { records })).json();
  assert.equal(again.datasetId, reg.datasetId, 'same data → same id');

  const res = await post('/api/ask', { datasetId: reg.datasetId, question: 'When was I busiest?' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).answer, 'March [E1].');

  assert.equal((await post('/api/ask', { datasetId: 'ffffffffffffffffffffffff', question: 'x' })).status, 409);
  assert.equal((await post('/api/ask', { datasetId: 'not-an-id', question: 'x' })).status, 409);
});

test('the chosen lens shapes the prompts; unknown lenses fall back to personal', async () => {
  prompts.length = 0;
  await post('/api/analyze', { records, lens: 'engineering' });
  assert.match(prompts.at(-1), /Lens: Engineering \/ IT/);
  assert.match(prompts.at(-1), /retro actions that keep carrying over/);
  assert.match(prompts.at(-1), /recur without being resolved/);

  await post('/api/plan', { records, lens: 'sales' });
  assert.match(prompts.at(-1), /Lens: Sales/);
  assert.match(prompts.at(-1), /Carry-overs first/);

  await post('/api/analyze', { records, lens: 'nonsense' });
  assert.match(prompts.at(-1), /Lens: Personal/);
  assert.equal(lensOrDefault('people'), 'people');
  assert.ok(LENS_IDS.every((id) => LENSES[id].questions.length === 4));
});

test('memory vs data is only produced when asked, and its citations are verified', async () => {
  const without = await (await post('/api/analyze', { records, lens: 'personal' })).json();
  assert.equal(without.memoryCheck, null);

  prompts.length = 0;
  const withMemory = await (await post('/api/analyze', { records, memory: 'March was calm and easy.' })).json();
  assert.match(prompts.at(-1), /peak-end and recency bias/);
  assert.equal(withMemory.memoryCheck.verdict, 'differs');
  assert.deepEqual(withMemory.memoryCheck.evidence, ['E1'], 'invented id removed');
  assert.match(withMemory.memoryCheck.detail, /\[E1\] and \[\?\]/);
  assert.equal(withMemory.memoryCheck.memory, 'March was calm and easy.');
});

test('challenge, plan and story work through a dataset id, and privacy still holds', async () => {
  const withPrivate = [...records, { id: 'E3', source: 'family.md', type: 'journal', date: '2026-04-01', text: 'SECRET family note', private: true }];
  const { datasetId } = await (await post('/api/dataset', { records: withPrivate })).json();

  const challenge = await post('/api/challenge', { datasetId, insight: { id: 'I1', kind: 'pattern', title: 'Crunch', evidence: ['E1'] }, objection: 'I chose that.' });
  assert.equal(challenge.status, 200);
  const plan = await post('/api/plan', { datasetId, insights: [{ id: 'I1', title: 'Crunch', evidence: ['E1'] }], lens: 'people' });
  assert.equal(plan.status, 200);

  prompts.length = 0;
  const story = await post('/api/story', { datasetId, insights: [{ id: 'I9', title: 'Family', evidence: ['E3'] }], tone: 'upbeat', lens: 'leadership' });
  assert.equal(story.status, 200);
  assert.ok(!prompts.at(-1).includes('SECRET'), 'private record must never reach the model');
  assert.match(prompts.at(-1), /Audience: the leadership team and the board/);
  assert.deepEqual((await story.json()).excluded, { records: 1, insights: 1 });

  // Changing a private flag is a different dataset (different id), so it can't be served stale data.
  const flipped = withPrivate.map((r) => (r.id === 'E3' ? { ...r, private: false } : r));
  assert.notEqual((await (await post('/api/dataset', { records: flipped })).json()).datasetId, datasetId);
});
