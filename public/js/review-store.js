/**
 * Where saved reviews live. Both stores share one interface, so the app never
 * branches on storage:
 *   - server: Cloud Firestore through /api/reviews (owner-checked on the server).
 *   - device: this browser's localStorage, one key per signed-in account, used
 *     when the deployment has no Firestore credentials. Saving keeps working,
 *     and the UI says plainly that the review stays on this device.
 *
 * @typedef {{id: string, title: string, createdAt: string, updatedAt: string,
 *   insightCount: number, sourceCount: number, hasPlan: boolean, hasStory: boolean}} ReviewSummary
 * @typedef {{
 *   kind: 'server'|'device',
 *   list: () => Promise<ReviewSummary[]>,
 *   get: (id: string) => Promise<any>,
 *   save: (review: object) => Promise<any>,
 *   remove: (id: string) => Promise<void>,
 * }} ReviewStore
 */

const MAX_DEVICE_REVIEWS = 20;

/** @param {{getJson: Function, postJson: Function, deleteJson: Function}} http */
export function createServerReviewStore({ getJson, postJson, deleteJson }) {
  const path = (id) => `/api/reviews/${encodeURIComponent(id)}`;
  return {
    kind: 'server',
    list: async () => (await getJson('/api/reviews')).reviews,
    get: (id) => getJson(path(id)),
    save: (review) => postJson('/api/reviews', review),
    remove: async (id) => { await deleteJson(path(id)); },
  };
}

/** Summary row for the saved-reviews list (same shape the server returns). */
export function summarize(r) {
  return {
    id: r.id,
    title: String(r.title ?? 'Untitled Review'),
    createdAt: String(r.createdAt ?? ''),
    updatedAt: String(r.updatedAt ?? ''),
    insightCount: Array.isArray(r.analysis?.insights) ? r.analysis.insights.length : 0,
    sourceCount: Array.isArray(r.sources) ? r.sources.length : 0,
    hasPlan: Boolean(r.plan),
    hasStory: Boolean(r.story),
  };
}

/**
 * @param {string} ownerUid  Signed-in user's id; each account gets its own key.
 * @param {Storage} [storage]
 * @returns {ReviewStore}
 */
export function createDeviceReviewStore(ownerUid, storage = globalThis.localStorage) {
  const key = `rearview.reviews.${ownerUid}`;
  const read = () => {
    try {
      const all = JSON.parse(storage.getItem(key) ?? '[]');
      return Array.isArray(all) ? all : [];
    } catch {
      return [];
    }
  };
  const write = (all) => {
    try {
      storage.setItem(key, JSON.stringify(all));
    } catch {
      throw new Error('This browser has no room left to save the review. Delete an older saved review and try again.');
    }
  };
  return {
    kind: 'device',
    list: async () => read().map(summarize).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    async get(id) {
      const found = read().find((r) => r.id === id);
      if (!found) throw new Error('That saved review is no longer on this device.');
      return found;
    },
    async save(review) {
      const all = read();
      const now = new Date().toISOString();
      const existing = all.find((r) => r.id === review.id);
      const id = existing?.id ?? globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 16);
      const doc = { ...review, id, createdAt: existing?.createdAt ?? now, updatedAt: now };
      write([doc, ...all.filter((r) => r.id !== id)].slice(0, MAX_DEVICE_REVIEWS));
      return doc;
    },
    async remove(id) {
      write(read().filter((r) => r.id !== id));
    },
  };
}
