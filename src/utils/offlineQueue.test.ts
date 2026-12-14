import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyStatus,
  enqueueSubmission,
  flushQueue,
  isAllowedSubmissionPath,
  isNetworkFailure,
  MAX_QUEUED_SUBMISSIONS,
  OFFLINE_QUEUE_KEY,
  pendingCount,
  readQueue,
  removeSubmission,
  type StorageLike
} from './offlineQueue.ts';

const memoryStorage = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
};

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const input = (n: number, kind: 'evaluation' | 'survey' = 'evaluation') => ({
  id: uuid(n),
  kind,
  targetId: 'form-1',
  title: 'Training',
  path: kind === 'evaluation' ? '/api/public/forms/form-1/submissions' : '/api/public/surveys/s-1/responses',
  body: JSON.stringify({ answers: { q1: n } })
});
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('only the two public submission endpoints are accepted', () => {
  assert.equal(isAllowedSubmissionPath('/api/public/forms/abc/submissions'), true);
  assert.equal(isAllowedSubmissionPath('/api/public/surveys/abc/responses'), true);
  assert.equal(isAllowedSubmissionPath('/api/users'), false);
  assert.equal(isAllowedSubmissionPath('https://evil.example/api/public/forms/a/submissions'), false);
  assert.equal(isAllowedSubmissionPath('/api/public/forms/a/b/submissions'), false);
});

test('enqueue stores a pending entry and ignores invalid ids or paths', () => {
  const storage = memoryStorage();
  assert.equal(enqueueSubmission(storage, input(1)), true);
  assert.equal(enqueueSubmission(storage, { ...input(2), id: 'not-a-uuid' }), false);
  assert.equal(enqueueSubmission(storage, { ...input(3), path: '/api/admin/everything' }), false);
  const items = readQueue(storage);
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'pending');
  assert.equal(items[0].attempts, 0);
});

test('queuing the same Idempotency-Key twice keeps a single entry', () => {
  const storage = memoryStorage();
  enqueueSubmission(storage, input(1));
  enqueueSubmission(storage, input(1));
  assert.equal(readQueue(storage).length, 1);
});

test('corrupted or tampered storage is ignored instead of throwing', () => {
  const storage = memoryStorage();
  storage.setItem(OFFLINE_QUEUE_KEY, '{not json');
  assert.deepEqual(readQueue(storage), []);
  storage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify([{ id: uuid(1), kind: 'evaluation', path: '/api/users', body: '{}' }, 5, null]));
  assert.deepEqual(readQueue(storage), []);
});

test('a full or blocked storage makes enqueue report failure', () => {
  const failing: StorageLike = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(enqueueSubmission(failing, input(1)), false);
});

test('the queue never grows past its limit and keeps the newest entry', () => {
  const storage = memoryStorage();
  for (let n = 1; n <= MAX_QUEUED_SUBMISSIONS + 5; n++) enqueueSubmission(storage, input(n), new Date(2026, 0, 1, 0, 0, n));
  const items = readQueue(storage);
  assert.equal(items.length, MAX_QUEUED_SUBMISSIONS);
  assert.ok(items.some(item => item.id === uuid(MAX_QUEUED_SUBMISSIONS + 5)));
});

test('flush sends each entry with its own Idempotency-Key and removes it on success', async () => {
  const storage = memoryStorage();
  enqueueSubmission(storage, input(1));
  enqueueSubmission(storage, input(2, 'survey'));
  const calls: Array<{ url: string; key: string; body: string }> = [];
  const result = await flushQueue({
    storage,
    fetchFn: (async (url: string, init: RequestInit) => {
      calls.push({ url, key: (init.headers as Record<string, string>)['Idempotency-Key'], body: String(init.body) });
      return reply(200, { success: true });
    }) as unknown as typeof fetch
  });
  assert.deepEqual(result, { sent: 2, rejected: 0, remaining: 0, stoppedBy: null });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, uuid(1));
  assert.equal(calls[0].url, '/api/public/forms/form-1/submissions');
  assert.equal(calls[1].url, '/api/public/surveys/s-1/responses');
  assert.equal(calls[0].body, JSON.stringify({ answers: { q1: 1 } }));
  assert.equal(readQueue(storage).length, 0);
});

test('a network failure keeps every entry and stops the run', async () => {
  const storage = memoryStorage();
  enqueueSubmission(storage, input(1));
  enqueueSubmission(storage, input(2));
  let calls = 0;
  const result = await flushQueue({ storage, fetchFn: (async () => { calls += 1; throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch });
  assert.equal(calls, 1);
  assert.equal(result.stoppedBy, 'network');
  assert.equal(result.sent, 0);
  assert.equal(pendingCount(readQueue(storage)), 2);
  assert.equal(readQueue(storage)[0].attempts, 1);
});

test('rate limiting and server errors are retried later, not discarded', async () => {
  for (const status of [429, 503]) {
    const storage = memoryStorage();
    enqueueSubmission(storage, input(1));
    const result = await flushQueue({ storage, fetchFn: (async () => reply(status, { error: 'busy' })) as unknown as typeof fetch });
    assert.equal(result.stoppedBy, 'retry');
    assert.equal(pendingCount(readQueue(storage)), 1);
  }
});

test('a closed or missing form is marked rejected with a readable reason and the next entry still goes', async () => {
  const storage = memoryStorage();
  enqueueSubmission(storage, input(1));
  enqueueSubmission(storage, input(2));
  let n = 0;
  const result = await flushQueue({
    storage,
    fetchFn: (async () => (++n === 1 ? reply(410, { error: 'This evaluation is closed.' }) : reply(200))) as unknown as typeof fetch
  });
  assert.equal(result.rejected, 1);
  assert.equal(result.sent, 1);
  const items = readQueue(storage);
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'rejected');
  assert.equal(items[0].error, 'This evaluation is closed.');
  assert.equal(pendingCount(items), 0);
  // Rejected entries are never sent again.
  let again = 0;
  await flushQueue({ storage, fetchFn: (async () => { again += 1; return reply(200); }) as unknown as typeof fetch });
  assert.equal(again, 0);
  removeSubmission(storage, items[0].id);
  assert.equal(readQueue(storage).length, 0);
});

test('two simultaneous flushes share one run, so nothing is sent twice', async () => {
  const storage = memoryStorage();
  enqueueSubmission(storage, input(1));
  let calls = 0;
  const fetchFn = (async () => { calls += 1; await new Promise(resolve => setTimeout(resolve, 20)); return reply(200); }) as unknown as typeof fetch;
  const [a, b] = await Promise.all([flushQueue({ storage, fetchFn }), flushQueue({ storage, fetchFn })]);
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test('status and error classification', () => {
  assert.equal(classifyStatus(200), 'sent');
  assert.equal(classifyStatus(204), 'sent');
  for (const status of [408, 425, 429, 500, 502, 503, 504]) assert.equal(classifyStatus(status), 'retry');
  for (const status of [400, 403, 404, 409, 410, 422]) assert.equal(classifyStatus(status), 'rejected');
  assert.equal(isNetworkFailure(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkFailure(Object.assign(new Error('x'), { name: 'TimeoutError' })), true);
  assert.equal(isNetworkFailure(new Error('The submission service returned an invalid response.')), false);
});
