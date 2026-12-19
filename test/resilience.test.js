/**
 * Hosting resilience: a broken Firestore setup must produce a clear 503,
 * never a crash or hang that the host reports as a bare 502.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFirestoreReviewStore } from '../src/services/reviews.js';

test('invalid Firestore credentials give a 503 with a readable message', async () => {
  const store = createFirestoreReviewStore({ projectId: 'demo', serviceAccountJson: 'not-json' });
  await assert.rejects(store.list('user-1'), (err) => {
    assert.equal(err.status, 503);
    assert.match(err.message, /Saved reviews are unavailable/);
    return true;
  });
});
