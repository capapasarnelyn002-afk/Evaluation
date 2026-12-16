/**
 * Keeps a participant's UNFINISHED answers on their own device (IndexedDB), so a refresh, a closed tab or a dead
 * battery does not lose them. Nothing here is sent anywhere. A draft is removed when the response is submitted or
 * saved to the send queue, when the participant starts over, and automatically after seven days.
 *
 * The storage is passed in so the logic can be unit tested without a browser.
 */
export interface DraftEntry { key: string; data: unknown; updatedAt: number }

export interface DraftBackend {
  get(key: string): Promise<DraftEntry | undefined>;
  put(entry: DraftEntry): Promise<void>;
  delete(key: string): Promise<void>;
}

export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DB_NAME = 'slsu-offline';
const STORE = 'drafts';

export function createDraftStore(backend: DraftBackend | null, now: () => number = Date.now) {
  return {
    async save(key: string, data: unknown): Promise<number | null> {
      if (!backend) return null;
      try { const updatedAt = now(); await backend.put({ key, data, updatedAt }); return updatedAt; } catch { return null; }
    },
    async load<T>(key: string): Promise<T | null> {
      if (!backend) return null;
      try {
        const entry = await backend.get(key);
        if (!entry) return null;
        if (now() - entry.updatedAt > DRAFT_TTL_MS) { await backend.delete(key); return null; }
        return entry.data as T;
      } catch { return null; }
    },
    async clear(key: string): Promise<void> {
      if (!backend) return;
      try { await backend.delete(key); } catch { /* nothing to clear */ }
    }
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'key' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function indexedDbBackend(): DraftBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let opened: Promise<IDBDatabase> | undefined;
  const run = async <T,>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    opened ||= openDatabase();
    const db = await opened;
    return new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  };
  return {
    get: key => run<DraftEntry | undefined>('readonly', store => store.get(key) as IDBRequest<DraftEntry | undefined>),
    put: async entry => { await run('readwrite', store => store.put(entry)); },
    delete: async key => { await run('readwrite', store => store.delete(key)); }
  };
}

export const draftStore = createDraftStore(indexedDbBackend());
