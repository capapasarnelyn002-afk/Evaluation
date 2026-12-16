import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraftStore, DRAFT_TTL_MS, type DraftBackend, type DraftEntry } from './draftStore.ts';

const memory = (): DraftBackend & { rows: Map<string, DraftEntry> } => {
  const rows = new Map<string, DraftEntry>();
  return { rows, get: async key => rows.get(key), put: async entry => { rows.set(entry.key, entry); }, delete: async key => { rows.delete(key); } };
};

test('a saved draft is restored, and drafts of different forms never mix', async () => {
  const store = createDraftStore(memory());
  await store.save('eval:a', { answers: { q1: 4 } });
  await store.save('eval:b', { answers: { q1: 1 } });
  assert.deepEqual(await store.load('eval:a'), { answers: { q1: 4 } });
  assert.deepEqual(await store.load('eval:b'), { answers: { q1: 1 } });
  assert.equal(await store.load('eval:none'), null);
});

test('saving again replaces the same draft instead of adding another', async () => {
  const backend = memory(); const store = createDraftStore(backend);
  await store.save('eval:a', { v: 1 }); await store.save('eval:a', { v: 2 });
  assert.equal(backend.rows.size, 1);
  assert.deepEqual(await store.load('eval:a'), { v: 2 });
});

test('clearing removes the draft, and an old draft is dropped after seven days', async () => {
  let t = 1_000; const backend = memory(); const store = createDraftStore(backend, () => t);
  await store.save('eval:a', { v: 1 }); await store.clear('eval:a');
  assert.equal(await store.load('eval:a'), null);
  await store.save('eval:b', { v: 1 }); t += DRAFT_TTL_MS + 1;
  assert.equal(await store.load('eval:b'), null);
  assert.equal(backend.rows.size, 0);
});

test('without browser storage or when it fails, nothing throws', async () => {
  const none = createDraftStore(null);
  assert.equal(await none.save('k', {}), null); assert.equal(await none.load('k'), null); await none.clear('k');
  const broken = createDraftStore({ get: async () => { throw new Error('x'); }, put: async () => { throw new Error('x'); }, delete: async () => { throw new Error('x'); } });
  assert.equal(await broken.save('k', {}), null); assert.equal(await broken.load('k'), null); await broken.clear('k');
});
