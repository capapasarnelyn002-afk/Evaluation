import { useSyncExternalStore } from 'react';
import {
  enqueueSubmission,
  flushQueue,
  pendingCount,
  readQueue,
  removeSubmission,
  type EnqueueInput,
  type FlushResult,
  type QueuedSubmission
} from './offlineQueue';

/**
 * Browser-side wrapper around the offline queue: keeps a small observable snapshot
 * (queued items, online state, "just sent" notice) and flushes automatically.
 */
export interface OfflineQueueState {
  items: QueuedSubmission[];
  online: boolean;
  sending: boolean;
  /** How many saved responses were delivered by the latest successful flush. */
  sentCount: number;
  /** Changes every time something was delivered, so the UI can show a short notice. */
  sentAt: number;
}

const safeStorage = (): Storage | null => {
  try { return window.localStorage; } catch { return null; }
};

const memoryFallback = (() => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); }
  };
})();

const storage = () => safeStorage() ?? memoryFallback;
const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine);

let snapshot: OfflineQueueState = {
  items: typeof window === 'undefined' ? [] : readQueue(storage()),
  online: isOnline(),
  sending: false,
  sentCount: 0,
  sentAt: 0
};
const listeners = new Set<() => void>();

const publish = (patch: Partial<OfflineQueueState> = {}) => {
  snapshot = { ...snapshot, items: readQueue(storage()), online: isOnline(), ...patch };
  listeners.forEach(listener => listener());
};

export const offlineQueue = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  getSnapshot: () => snapshot,

  /** Saves a submission on this device. Returns false if the browser refused to store it. */
  enqueue(input: EnqueueInput): boolean {
    const saved = enqueueSubmission(storage(), input);
    publish();
    return saved;
  },

  dismiss(id: string) {
    removeSubmission(storage(), id);
    publish();
  },

  async flush(): Promise<FlushResult | null> {
    if (!isOnline() || pendingCount(readQueue(storage())) === 0) { publish(); return null; }
    publish({ sending: true });
    try {
      const result = await flushQueue({ storage: storage(), fetchFn: (input, init) => fetch(input, init), onChange: () => publish({ sending: true }) });
      publish(result.sent > 0 ? { sending: false, sentCount: result.sent, sentAt: Date.now() } : { sending: false });
      return result;
    } catch {
      publish({ sending: false });
      return null;
    }
  },

  /** Starts the automatic sending. Returns a cleanup function. */
  startAutoSync(): () => void {
    const run = () => { void offlineQueue.flush(); };
    const onOnline = () => { publish(); run(); };
    const onOffline = () => publish();
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith('slsu_offline_queue')) publish(); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => { if (pendingCount(readQueue(storage())) > 0) run(); }, 30_000);
    publish();
    run();
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }
};

export const useOfflineQueue = (): OfflineQueueState =>
  useSyncExternalStore(offlineQueue.subscribe, offlineQueue.getSnapshot, offlineQueue.getSnapshot);
