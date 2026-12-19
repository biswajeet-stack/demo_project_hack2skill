import { createHash } from 'node:crypto';

/**
 * Small in-memory LRU cache with TTL. Repeating an identical request (same
 * data, same question) is served without a second model call.
 */
export class LruCache {
  /** @param {{maxEntries?: number, ttlMs?: number, now?: () => number}} [opts] */
  constructor({ maxEntries = 100, ttlMs = 15 * 60 * 1000, now = Date.now } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.now = now;
    /** @type {Map<string, {value: unknown, expires: number}>} */
    this.map = new Map();
  }

  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < this.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key); // refresh recency
    this.map.set(key, hit);
    return hit.value;
  }

  set(key, value) {
    this.map.delete(key);
    this.map.set(key, { value, expires: this.now() + this.ttlMs });
    if (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value);
  }
}

/** Stable SHA-256 key for any JSON-serialisable input. */
export const cacheKey = (input) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
