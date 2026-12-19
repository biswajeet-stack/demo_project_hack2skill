import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceReviewStore, createServerReviewStore } from '../public/js/review-store.js';

function memoryStorage({ quota = Infinity } = {}) {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { if (v.length > quota) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
  };
}

const review = { title: 'My year', sources: [{}, {}], analysis: { insights: [{}, {}, {}] }, plan: null, story: { title: 's' }, chat: [] };

test('device store saves, lists, updates, loads and deletes per account', async () => {
  const storage = memoryStorage();
  const amy = createDeviceReviewStore('uid-amy', storage);
  const saved = await amy.save(review);
  assert.equal(amy.kind, 'device');
  assert.match(saved.id, /^[0-9a-f]{16}$/);
  const [row] = await amy.list();
  assert.deepEqual([row.title, row.insightCount, row.sourceCount, row.hasPlan, row.hasStory], ['My year', 3, 2, false, true]);

  const updated = await amy.save({ ...review, id: saved.id, title: 'Renamed' });
  assert.equal(updated.id, saved.id);
  assert.equal(updated.createdAt, saved.createdAt);
  assert.equal((await amy.list()).length, 1);
  assert.equal((await amy.get(saved.id)).title, 'Renamed');

  assert.deepEqual(await createDeviceReviewStore('uid-other', storage).list(), [], 'another account sees nothing');
  await amy.remove(saved.id);
  assert.deepEqual(await amy.list(), []);
  await assert.rejects(amy.get(saved.id), /no longer on this device/);
});

test('device store survives corrupt data and reports a full browser clearly', async () => {
  const storage = memoryStorage({ quota: 50 });
  storage.getItem = () => '{not json';
  const store = createDeviceReviewStore('u', storage);
  assert.deepEqual(await store.list(), []);
  await assert.rejects(store.save(review), /no room left/);
});

test('server store calls the owner-checked reviews API', async () => {
  const calls = [];
  const store = createServerReviewStore({
    getJson: async (p) => { calls.push(['GET', p]); return p === '/api/reviews' ? { reviews: [] } : { id: 'a' }; },
    postJson: async (p, body) => { calls.push(['POST', p, body.title]); return { id: 'a', ...body }; },
    deleteJson: async (p) => { calls.push(['DELETE', p]); },
  });
  await store.list(); await store.get('a b'); await store.save(review); await store.remove('a');
  assert.deepEqual(calls, [['GET', '/api/reviews'], ['GET', '/api/reviews/a%20b'], ['POST', '/api/reviews', 'My year'], ['DELETE', '/api/reviews/a']]);
});
