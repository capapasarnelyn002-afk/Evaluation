import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

test('public survey API lists open surveys, validates, rate-limits and saves one response per token', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const saved: Array<Record<string, any>> = [];
  let rateAllowed = true;
  const survey: Record<string, any> = {
    id: 'survey-test', title: 'Community Needs', description: 'Tell us', instructions: '', status: 'published',
    isAnonymous: true, targetAudience: 'All', startDate: '2000-01-01', endDate: '2999-12-31', createdAt: '2026-01-01T00:00:00Z',
    questions: [
      { id: 'q1', title: 'How useful?', type: 'rating_scale', required: true },
      { id: 'q2', title: 'Comment', type: 'text', required: false },
    ],
  };
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    const path = url.pathname.replace('/rest/v1/', '');
    if (path === 'rpc/load_app_snapshot') return json({ users: [], activities: [], evaluationForms: [], evaluations: [], auditLogs: [], surveys: [], surveyResponses: [], themePersistenceReady: true });
    if (path === 'rpc/reserve_public_evaluation_submission') return json(rateAllowed);
    if (path === 'surveys') {
      const id = url.searchParams.get('id');
      const status = url.searchParams.get('status');
      if (id) return json(id === 'eq.survey-test' ? [survey] : []);
      return json(status === 'eq.published' && survey.status === 'published' ? [survey] : []);
    }
    if (path === 'survey_responses') {
      if (init?.method === 'POST') {
        const row = JSON.parse(String(init.body));
        if (!saved.some(item => item.id === row.id)) saved.push(row);
        return new Response(null, { status: 201 });
      }
      const id = url.searchParams.get('id');
      return json(saved.filter(item => `eq.${item.id}` === id).map(item => ({ id: item.id })));
    }
    return json([]);
  };

  const { app } = await import('../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (body: unknown, token = '550e8400-e29b-41d4-a716-446655440001') => originalFetch(`${baseUrl}/api/public/surveys/survey-test/responses`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': token }, body: JSON.stringify(body),
  });
  try {
    const list = await originalFetch(`${baseUrl}/api/public/surveys`);
    assert.equal(list.status, 200);
    const listing = await list.json() as Array<Record<string, unknown>>;
    assert.equal(listing.length, 1);
    assert.deepEqual(Object.keys(listing[0]).sort(), ['description', 'endDate', 'id', 'questionCount', 'targetAudience', 'title']);

    const detail = await originalFetch(`${baseUrl}/api/public/surveys/survey-test`);
    assert.equal(detail.status, 200);
    const body = await detail.json() as { survey: Record<string, unknown> };
    assert.equal((body.survey.questions as unknown[]).length, 2);
    assert.equal('status' in body.survey, false);
    assert.equal((await originalFetch(`${baseUrl}/api/public/surveys/nope`)).status, 404);
    assert.equal((await originalFetch(`${baseUrl}/api/public/surveys/bad%3Fid`)).status, 404);

    survey.status = 'draft';
    assert.equal((await originalFetch(`${baseUrl}/api/public/surveys/survey-test`)).status, 404);
    survey.status = 'closed';
    const closed = await originalFetch(`${baseUrl}/api/public/surveys/survey-test`);
    assert.equal(closed.status, 409);
    assert.equal((await closed.json() as { code: string }).code, 'SURVEY_CLOSED');
    assert.equal((await post({ answers: { q1: 5 }, consentAccepted: true })).status, 409);
    survey.status = 'published';

    assert.equal((await originalFetch(`${baseUrl}/api/public/surveys/survey-test/responses`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 400);
    assert.equal((await post({ answers: {}, consentAccepted: true })).status, 400);
    assert.equal((await post({ answers: { q1: 9 }, consentAccepted: true })).status, 400);
    assert.equal((await post({ answers: { q1: 4 } })).status, 400);
    assert.equal(saved.length, 0);

    rateAllowed = false;
    assert.equal((await post({ answers: { q1: 4 }, consentAccepted: true })).status, 429);
    rateAllowed = true;

    const first = await post({ answers: { q1: 4, q2: 'Great' }, consentAccepted: true, respondentName: 'Should be ignored' });
    assert.equal(first.status, 201);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].respondentName, null);
    assert.equal(saved[0].isAnonymous, true);
    assert.ok(Number(saved[0].__position) < 0);
    const retry = await post({ answers: { q1: 4, q2: 'Great' }, consentAccepted: true });
    assert.equal(retry.status, 200);
    assert.equal(saved.length, 1);

    survey.isAnonymous = false;
    assert.equal((await post({ answers: { q1: 5 }, consentAccepted: true }, '550e8400-e29b-41d4-a716-446655440002')).status, 400);
    const named = await post({ answers: { q1: 5 }, consentAccepted: true, respondentName: 'Ana Cruz', respondentEmail: 'ana@slsu.edu.ph' }, '550e8400-e29b-41d4-a716-446655440003');
    assert.equal(named.status, 201);
    assert.equal(saved[1].respondentName, 'Ana Cruz');
    assert.equal(saved[1].respondentEmail, 'ana@slsu.edu.ph');
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    globalThis.fetch = originalFetch;
  }
});
