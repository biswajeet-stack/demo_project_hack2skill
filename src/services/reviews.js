/**
 * Cloud Firestore repository for saved year-in-review snapshots.
 * Other modules depend only on the `ReviewStore` interface, so tests can
 * inject an in-memory fake store.
 *
 * @typedef {Object} ReviewStore
 * @property {(ownerUid: string) => Promise<any[]>} list  Only the caller's reviews.
 * @property {(id: string) => Promise<any|null>} get
 * @property {(review: object) => Promise<any>} save
 * @property {(id: string) => Promise<boolean>} remove
 */
import crypto from 'node:crypto';
import { HttpError } from '../lib/errors.js';

const COLLECTION = 'reviews';
const FIRESTORE_TIMEOUT_MS = 10_000;

/**
 * Create a Firestore-backed ReviewStore using Firebase Admin SDK.
 * Lazily loads `firebase-admin` on first use so serverless cold starts stay fast
 * and never crash when credentials are absent.
 *
 * @param {{projectId: string, serviceAccountJson?: string}} config
 * @returns {ReviewStore}
 */
export function createFirestoreReviewStore({ projectId, serviceAccountJson }) {
  let colPromise = null;

  function getCollection() {
    if (!colPromise) {
      colPromise = (async () => {
        const [{ initializeApp, applicationDefault, cert, getApps }, { getFirestore }] = await Promise.all([
          import('firebase-admin/app'),
          import('firebase-admin/firestore'),
        ]);
        const credential = serviceAccountJson
          ? cert(JSON.parse(serviceAccountJson))
          : applicationDefault();
        const app = getApps().length > 0
          ? getApps()[0]
          : initializeApp({
            credential,
            ...(projectId ? { projectId } : {}),
          });
        return getFirestore(app).collection(COLLECTION);
      })();
    }
    return colPromise;
  }

  /**
   * Run a Firestore operation with a timeout. Bad credentials, a missing
   * database or a network stall become a clear 503 instead of a hung request
   * or a crashed process (which the host reports as a bare 502).
   */
  async function guard(op, fn) {
    let timer;
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${FIRESTORE_TIMEOUT_MS} ms`)), FIRESTORE_TIMEOUT_MS); }),
      ]);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      colPromise = null; // allow a clean retry after a failed initialisation
      console.error(`Firestore ${op} failed:`, err?.code ?? '', err?.message ?? err);
      throw new HttpError(503, 'Saved reviews are unavailable right now. Your analysis still works; try saving again later.');
    } finally {
      clearTimeout(timer);
    }
  }

  const store = {
    isConfigured: true,
    async list(ownerUid) {
      if (!ownerUid) return [];
      const col = await getCollection();
      // Equality filter only, so no composite index is needed; sort in memory.
      const snap = await col.where('ownerUid', '==', ownerUid).limit(200).get();
      return snap.docs
        .map((doc) => {
          const d = doc.data();
          return {
            id: doc.id,
            title: String(d.title ?? 'Untitled Review'),
            createdAt: String(d.createdAt ?? ''),
            updatedAt: String(d.updatedAt ?? ''),
            insightCount: Number(d.insightCount ?? 0),
            sourceCount: Number(d.sourceCount ?? 0),
            hasPlan: Boolean(d.plan),
            hasStory: Boolean(d.story),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 50);
    },

    async get(id) {
      const col = await getCollection();
      const snap = await col.doc(id).get();
      if (!snap.exists) return null;
      return { id: snap.id, ...snap.data() };
    },

    async save(review) {
      const col = await getCollection();
      const id = review.id || crypto.randomBytes(8).toString('hex');
      const now = new Date().toISOString();
      const doc = {
        ...review,
        id,
        createdAt: review.createdAt || now,
        updatedAt: now,
        insightCount: Array.isArray(review.analysis?.insights) ? review.analysis.insights.length : 0,
        sourceCount: Array.isArray(review.sources) ? review.sources.length : 0,
      };
      await col.doc(id).set(doc);
      return doc;
    },

    async remove(id) {
      const col = await getCollection();
      const ref = col.doc(id);
      const snap = await ref.get();
      if (!snap.exists) return false;
      await ref.delete();
      return true;
    },
  };

  return {
    isConfigured: true,
    list: (ownerUid) => guard('list', () => store.list(ownerUid)),
    get: (id) => guard('get', () => store.get(id)),
    save: (review) => guard('save', () => store.save(review)),
    remove: (id) => guard('remove', () => store.remove(id)),
  };
}

/** Used when Firebase credentials/project are not configured yet. */
export const missingFirebaseStore = {
  isConfigured: false,
  async list() {
    throw new HttpError(503, 'Firebase Firestore is not configured. Set FIREBASE_PROJECT_ID and Google Cloud credentials.');
  },
  async get() {
    throw new HttpError(503, 'Firebase Firestore is not configured. Set FIREBASE_PROJECT_ID and Google Cloud credentials.');
  },
  async save() {
    throw new HttpError(503, 'Firebase Firestore is not configured. Set FIREBASE_PROJECT_ID and Google Cloud credentials.');
  },
  async remove() {
    throw new HttpError(503, 'Firebase Firestore is not configured. Set FIREBASE_PROJECT_ID and Google Cloud credentials.');
  },
};

/** In-memory ReviewStore for offline tests. */
export function createMemoryReviewStore() {
  const items = new Map();
  return {
    isConfigured: true,
    async list(ownerUid) {
      return [...items.values()]
        .filter((d) => ownerUid && d.ownerUid === ownerUid)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((d) => ({
          id: d.id,
          title: d.title,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          insightCount: d.insightCount,
          sourceCount: d.sourceCount,
          hasPlan: Boolean(d.plan),
          hasStory: Boolean(d.story),
        }));
    },
    async get(id) {
      return items.get(id) ?? null;
    },
    async save(review) {
      const id = review.id || crypto.randomBytes(8).toString('hex');
      const now = new Date().toISOString();
      const doc = {
        ...review,
        id,
        createdAt: review.createdAt || now,
        updatedAt: now,
        insightCount: Array.isArray(review.analysis?.insights) ? review.analysis.insights.length : 0,
        sourceCount: Array.isArray(review.sources) ? review.sources.length : 0,
      };
      items.set(id, doc);
      return doc;
    },
    async remove(id) {
      return items.delete(id);
    },
  };
}
