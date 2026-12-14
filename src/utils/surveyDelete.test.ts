import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

test('an administrator can archive a survey or delete it permanently with its responses', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const admin = { id: 'admin-1', name: 'Admin', email: 'a@slsu.edu.ph', role: 'admin', department: '', title: '', status: 'active', lastLogin: '' };
  const makeSurvey = (id: string) => ({
    id, title: `Survey ${id}`, description: '', instructions: '', status: 'published', isAnonymous: true, targetAudience: '',
    startDate: '2026-01-01', endDate: '2026-12-31', createdAt: '2026-01-01T00:00:00Z',
    questions: [{ id: 'q1', title: 'Q', type: 'text', required: false }],
  });
  const dbSurveys = [makeSurvey('s-archive'), makeSurvey('s-delete'), makeSurvey('s-fail')];
  const dbResponses = [
    { id: 'r1', surveyId: 's-delete', isAnonymous: true, answers: {}, submittedAt: '2026-02-01T00:00:00Z' },
    { id: 'r2', surveyId: 's-delete', isAnonymous: true, answers: {}, submittedAt: '2026-02-02T00:00:00Z' },
    { id: 'r3', surveyId: 's-archive', isAnonymous: true, answers: {}, submittedAt: '2026-02-03T00:00:00Z' },
  ];
  const restCalls: string[] = [];
  let failDeletes = false;
  const savedSnapshots: Array<{ surveys: Array<{ id: string; status: string }>; surveyResponses: Array<{ id: string }> }> = [];
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    if (url.pathname === '/auth/v1/user') return json({ id: admin.id });
    const path = url.pathname.replace('/rest/v1/', '');
    if (path === 'rpc/load_app_snapshot') return json({
      users: [admin], activities: [], evaluationForms: [], evaluations: [], auditLogs: [],
      surveys: dbSurveys, surveyResponses: dbResponses, themePersistenceReady: true,
    });
    if (path === 'rpc/save_app_snapshot') {
      savedSnapshots.push(JSON.parse(String(init?.body)).p_snapshot);
      return new Response(null, { status: 204 });
    }
    if (path.startsWith('website_themes') || path.startsWith('system_settings')) {
      return json([{ data: {}, version: 1, updatedAt: '2026-01-01T00:00:00Z' }]);
    }
    if (init?.method === 'DELETE') {
      restCalls.push(`DELETE ${path}?${url.searchParams.toString()}`);
      if (failDeletes) return json({ message: 'boom' }, 500);
      const [table] = path.split('?');
      if (table === 'survey_responses') for (let i = dbResponses.length - 1; i >= 0; i--) if (`eq.${dbResponses[i].surveyId}` === url.searchParams.get('surveyId')) dbResponses.splice(i, 1);
      if (table === 'surveys') for (let i = dbSurveys.length - 1; i >= 0; i--) if (`eq.${dbSurveys[i].id}` === url.searchParams.get('id')) dbSurveys.splice(i, 1);
      return new Response(null, { status: 204 });
    }
    return json([]);
  };

  const { app } = await import('../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth = { Authorization: 'Bearer test-token' };
  try {
    // Archive keeps the survey and its responses, and only closes it.
    const archive = await originalFetch(`${baseUrl}/api/surveys/s-archive`, { method: 'DELETE', headers: auth });
    assert.equal(archive.status, 200);
    assert.equal(restCalls.length, 0);
    const afterArchive = savedSnapshots.at(-1)!;
    assert.equal(afterArchive.surveys.find(item => item.id === 's-archive')?.status, 'closed');
    assert.ok(afterArchive.surveyResponses.some(item => item.id === 'r3'));

    // A database failure must leave the survey in place and tell the administrator.
    failDeletes = true;
    const failed = await originalFetch(`${baseUrl}/api/surveys/s-fail?permanent=true`, { method: 'DELETE', headers: auth });
    assert.equal(failed.status, 503);
    assert.ok(dbSurveys.some(item => item.id === 's-fail'));
    failDeletes = false;

    // Permanent delete removes the survey and every response, in the database and in the next saved snapshot.
    const removed = await originalFetch(`${baseUrl}/api/surveys/s-delete?permanent=true`, { method: 'DELETE', headers: auth });
    assert.equal(removed.status, 200);
    const result = await removed.json() as { deleted: boolean; responsesDeleted: number };
    assert.equal(result.deleted, true);
    assert.equal(result.responsesDeleted, 2);
    assert.ok(restCalls.some(call => call.startsWith('DELETE survey_responses') && call.includes('s-delete')));
    assert.ok(restCalls.some(call => call.startsWith('DELETE surveys') && call.includes('s-delete')));
    assert.equal(dbSurveys.some(item => item.id === 's-delete'), false);
    assert.equal(dbResponses.some(item => item.surveyId === 's-delete'), false);
    const afterDelete = savedSnapshots.at(-1)!;
    assert.equal(afterDelete.surveys.some(item => item.id === 's-delete'), false);
    assert.equal(afterDelete.surveyResponses.some(item => item.id === 'r1' || item.id === 'r2'), false);
    assert.ok(afterDelete.surveyResponses.some(item => item.id === 'r3'));

    assert.equal((await originalFetch(`${baseUrl}/api/surveys/s-delete?permanent=true`, { method: 'DELETE', headers: auth })).status, 404);
    assert.equal((await originalFetch(`${baseUrl}/api/surveys/s-archive?permanent=true`, { method: 'DELETE' })).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    globalThis.fetch = originalFetch;
  }
});
