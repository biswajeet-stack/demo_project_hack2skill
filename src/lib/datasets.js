/**
 * Registered datasets: the browser uploads its records once and then refers
 * to them by id, instead of resending up to 2 MB on every chat message,
 * challenge, plan or story request. The id is a content hash, so the same
 * data always maps to the same id and a changed dataset gets a new one.
 *
 * In memory only (bounded LRU with TTL): nothing is persisted. If an id has
 * expired or the server restarted, the API answers 409 and the client simply
 * registers again.
 */
import { LruCache, cacheKey } from './cache.js';

export const DATASET_ID_PATTERN = /^[a-f0-9]{24}$/;

export class DatasetStore {
  /** @param {{maxEntries?: number, ttlMs?: number}} [opts] */
  constructor({ maxEntries = 30, ttlMs = 60 * 60 * 1000 } = {}) {
    this.cache = new LruCache({ maxEntries, ttlMs });
  }

  /** Store validated records; returns their id. */
  register(records) {
    const id = cacheKey(records).slice(0, 24);
    if (!this.cache.get(id)) this.cache.set(id, records);
    return id;
  }

  /** @returns {any[] | undefined} the same array object each time (so per-dataset memos hit). */
  get(id) {
    return DATASET_ID_PATTERN.test(String(id)) ? this.cache.get(id) : undefined;
  }
}
