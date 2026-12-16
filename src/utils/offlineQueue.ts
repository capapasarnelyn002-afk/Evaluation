/**
 * Offline queue for anonymous public submissions (evaluation forms and surveys).
 *
 * When a participant submits while the connection is down, the request is kept in this
 * device's localStorage and sent later with the SAME Idempotency-Key the server already
 * uses to de-duplicate, so a retry can never create a second record.
 *
 * Everything here is pure (storage and fetch are passed in) so it can be unit tested.
 */

export type QueuedKind = 'evaluation' | 'survey';

export interface QueuedSubmission {
  /** The Idempotency-Key (UUID v4). It is also the identity of the queue entry. */
  id: string;
  kind: QueuedKind;
  /** Form or survey id, used only to label the entry for the participant. */
  targetId: string;
  title: string;
  /** The POST URL. Only the two public endpoints below are ever accepted. */
  path: string;
  /** The JSON request body exactly as it would have been sent. */
  body: string;
  createdAt: string;
  attempts: number;
  status: 'pending' | 'rejected';
  error?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const OFFLINE_QUEUE_KEY = 'slsu_offline_queue_v1';
export const MAX_QUEUED_SUBMISSIONS = 100;
const REQUEST_TIMEOUT_MS = 20_000;

const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const ALLOWED_PATH = /^\/api\/public\/(?:forms\/[^/?#]+\/submissions|surveys\/[^/?#]+\/responses)$/;

export const isAllowedSubmissionPath = (path: unknown): path is string =>
  typeof path === 'string' && ALLOWED_PATH.test(path);

const isQueuedSubmission = (value: unknown): value is QueuedSubmission => {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === 'string' && UUID_V4.test(item.id) &&
    (item.kind === 'evaluation' || item.kind === 'survey') &&
    typeof item.targetId === 'string' &&
    typeof item.title === 'string' &&
    isAllowedSubmissionPath(item.path) &&
    typeof item.body === 'string' &&
    typeof item.createdAt === 'string' &&
    typeof item.attempts === 'number' &&
    (item.status === 'pending' || item.status === 'rejected')
  );
};

export const readQueue = (storage: StorageLike): QueuedSubmission[] => {
  try {
    const raw = storage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isQueuedSubmission) : [];
  } catch {
    return [];
  }
};

/** Returns false when the browser refuses the write (private mode, storage full). */
export const writeQueue = (storage: StorageLike, items: QueuedSubmission[]): boolean => {
  try {
    storage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
};

export type EnqueueInput = Omit<QueuedSubmission, 'createdAt' | 'attempts' | 'status' | 'error'>;

export const enqueueSubmission = (storage: StorageLike, input: EnqueueInput, now = new Date()): boolean => {
  if (!UUID_V4.test(input.id) || !isAllowedSubmissionPath(input.path)) return false;
  const existing = readQueue(storage).filter(item => item.id !== input.id);
  const next: QueuedSubmission = { ...input, createdAt: now.toISOString(), attempts: 0, status: 'pending' };
  // Keep the newest entries if the cap is ever reached; the oldest rejected ones go first.
  const merged = [...existing, next];
  const overflow = merged.length - MAX_QUEUED_SUBMISSIONS;
  if (overflow > 0) {
    const dropIds = new Set(
      [...merged].sort((a, b) => Number(a.status === 'pending') - Number(b.status === 'pending') || a.createdAt.localeCompare(b.createdAt))
        .slice(0, overflow).map(item => item.id)
    );
    dropIds.delete(next.id);
    return writeQueue(storage, merged.filter(item => !dropIds.has(item.id)));
  }
  return writeQueue(storage, merged);
};

export const removeSubmission = (storage: StorageLike, id: string): boolean =>
  writeQueue(storage, readQueue(storage).filter(item => item.id !== id));

export const pendingCount = (items: QueuedSubmission[]): number => items.filter(item => item.status === 'pending').length;

/** A failed fetch() (no connection, DNS, timeout) as opposed to an HTTP answer from the server. */
export const isNetworkFailure = (error: unknown): boolean =>
  error instanceof TypeError ||
  (typeof error === 'object' && error !== null && ['TimeoutError', 'AbortError'].includes((error as { name?: string }).name || ''));

export type StatusOutcome = 'sent' | 'retry' | 'rejected';

export const classifyStatus = (status: number): StatusOutcome => {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'retry';
  return 'rejected';
};

const rejectionMessage = (status: number, serverMessage: unknown): string => {
  if (typeof serverMessage === 'string' && serverMessage.trim()) return serverMessage.trim().slice(0, 200);
  if (status === 404) return 'This form or survey no longer exists.';
  if (status === 409 || status === 410) return 'This form or survey is closed.';
  return 'The server did not accept this response.';
};

export interface FlushResult {
  sent: number;
  rejected: number;
  remaining: number;
  stoppedBy: 'network' | 'retry' | null;
}

export interface FlushOptions {
  storage: StorageLike;
  fetchFn: typeof fetch;
  /** Called after any change to the stored queue. */
  onChange?: () => void;
}

let activeFlush: Promise<FlushResult> | null = null;

/**
 * Sends every pending entry, one at a time. Stops at the first network failure or
 * "try again later" answer so the remaining entries keep their order. Concurrent calls
 * within one page share a single run. If two browser tabs ever send the same entry, the
 * server's Idempotency-Key check makes the second send harmless.
 */
export const flushQueue = (options: FlushOptions): Promise<FlushResult> => {
  if (activeFlush) return activeFlush;
  activeFlush = runFlush(options).finally(() => { activeFlush = null; });
  return activeFlush;
};

const runFlush = async ({ storage, fetchFn, onChange }: FlushOptions): Promise<FlushResult> => {
  const result: FlushResult = { sent: 0, rejected: 0, remaining: 0, stoppedBy: null };
  const ids = readQueue(storage).filter(item => item.status === 'pending').map(item => item.id);

  for (const id of ids) {
    // Re-read each time: the participant may have dismissed or added entries meanwhile.
    const item = readQueue(storage).find(entry => entry.id === id && entry.status === 'pending');
    if (!item) continue;

    let response: Response;
    try {
      response = await fetchFn(item.path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': item.id, 'X-Queued-At': item.createdAt },
        body: item.body,
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (error) {
      updateEntry(storage, id, entry => ({ ...entry, attempts: entry.attempts + 1 }));
      result.stoppedBy = isNetworkFailure(error) ? 'network' : 'retry';
      break;
    }

    const outcome = classifyStatus(response.status);
    if (outcome === 'sent') {
      removeSubmission(storage, id);
      result.sent += 1;
    } else if (outcome === 'rejected') {
      let serverMessage: unknown;
      try { serverMessage = (await response.json() as { error?: unknown })?.error; } catch { /* no JSON body */ }
      updateEntry(storage, id, entry => ({ ...entry, status: 'rejected', error: rejectionMessage(response.status, serverMessage), attempts: entry.attempts + 1 }));
      result.rejected += 1;
    } else {
      updateEntry(storage, id, entry => ({ ...entry, attempts: entry.attempts + 1 }));
      result.stoppedBy = 'retry';
      onChange?.();
      break;
    }
    onChange?.();
  }

  result.remaining = pendingCount(readQueue(storage));
  onChange?.();
  return result;
};

const updateEntry = (storage: StorageLike, id: string, change: (item: QueuedSubmission) => QueuedSubmission): void => {
  writeQueue(storage, readQueue(storage).map(item => (item.id === id ? change(item) : item)));
};
