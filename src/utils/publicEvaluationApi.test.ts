import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

test('public API reads published forms and persists one response per submission token', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const savedEvaluations: Array<{ id: string; controlNumber: string }> = [];
  let schemaReady = true;
  let formAvailable = true;
  const form = {
    id: 'form-test', title: 'Workshop Evaluation', description: '', status: 'published',
    publicEnabled: true, activityId: 'activity-test', sections: [{ id: 'section', title: 'Ratings', questions: [
      { id: 'rating', label: 'Workshop quality', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 }
    ] }]
  };
  const activity = {
    id: 'activity-test', title: 'Workshop', description: '', date: '2026-11-28', venue: 'Campus',
    status: 'active', surveyMode: 'online', assignedFormId: 'form-test'
  };
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status, headers: { 'Content-Type': 'application/json' }
  });

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    const path = url.pathname.replace('/rest/v1/', '');
    if (path === 'rpc/load_app_snapshot') return json({
      users: [], activities: [], evaluationForms: [], evaluations: [], auditLogs: [],
      surveys: [], surveyResponses: [], themePersistenceReady: schemaReady
    });
    if (path === 'rpc/reserve_public_evaluation_submission') return json(true);
    if (path === 'evaluation_forms') {
      const id = url.searchParams.get('id');
      return json(formAvailable && (!id || id === 'eq.form-test') ? [form] : []);
    }
    if (path === 'activities') return json([activity]);
    if (path === 'evaluations') {
      if (init?.method === 'POST') {
        const row = JSON.parse(String(init.body)) as { id: string; controlNumber: string };
        if (savedEvaluations.some(item => item.controlNumber === row.controlNumber)) return json([]);
        savedEvaluations.push(row);
        return json([{ id: row.id }], 201);
      }
      const controlNumber = url.searchParams.get('controlNumber');
      return json(controlNumber ? savedEvaluations.filter(item => `eq.${item.controlNumber}` === controlNumber).map(item => ({ id: item.id })) : savedEvaluations.map(item => ({ id: item.id })));
    }
    return json([]);
  };

  const { app } = await import('../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const health = await originalFetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'healthy', database: 'connected', schema: 'ready', configuration: 'ready', api: 'available' });
    schemaReady = false;
    const unready = await originalFetch(`${baseUrl}/api/health`);
    assert.equal(unready.status, 503);
    assert.equal((await unready.json() as { schema: string }).schema, 'unavailable');
    schemaReady = true;

    const listing = await originalFetch(`${baseUrl}/api/public/forms`);
    assert.equal(listing.status, 200);
    assert.equal((await listing.json() as Array<unknown>).length, 1);
    formAvailable = false;
    const emptyListing = await originalFetch(`${baseUrl}/api/public/forms`);
    assert.equal(emptyListing.status, 200);
    assert.deepEqual(await emptyListing.json(), []);
    formAvailable = true;

    const detail = await originalFetch(`${baseUrl}/api/public/forms/form-test`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json() as { form: { sections: Array<unknown> } }).form.sections.length, 1);
    assert.equal((await originalFetch(`${baseUrl}/api/public/forms/missing`)).status, 404);
    form.status = 'draft';
    assert.equal((await originalFetch(`${baseUrl}/api/public/forms/form-test`)).status, 409);
    form.status = 'published';

    const submissionUrl = `${baseUrl}/api/public/forms/form-test/submissions`;
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': '550e8400-e29b-41d4-a716-446655440000' };
    const body = JSON.stringify({ answers: { rating: 5 }, consentAccepted: true });
    const first = await originalFetch(submissionUrl, { method: 'POST', headers, body });
    assert.equal(first.status, 201);
    const firstResult = await first.json() as { submissionId: string };
    assert.equal(savedEvaluations.length, 1);

    const retry = await originalFetch(submissionUrl, { method: 'POST', headers, body });
    assert.equal(retry.status, 200);
    assert.equal((await retry.json() as { submissionId: string }).submissionId, firstResult.submissionId);
    assert.equal(savedEvaluations.length, 1);

    // A response that waited on the device is recorded as an offline-synced one. The server's clock is the
    // official receipt time and the device's own time is kept only as information.
    const queued = await originalFetch(submissionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '6ba7b810-9dad-41d1-80b4-00c04fd430c8', 'X-Queued-At': '2026-01-02T03:04:05.000Z' },
      body
    });
    assert.equal(queued.status, 201);
    const row = savedEvaluations.at(-1) as unknown as { submissionSource: string; submittedAt: string; syncedAt: string; deviceInfo: string };
    assert.equal(row.submissionSource, 'offline_synced');
    assert.notEqual(row.submittedAt, '2026-01-02T03:04:05.000Z');
    assert.equal(row.syncedAt, row.submittedAt);
    assert.match(row.deviceInfo, /saved on the device at 2026-01-02T03:04:05.000Z/);
    assert.equal(savedEvaluations.length, 2);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    globalThis.fetch = originalFetch;
  }
});
