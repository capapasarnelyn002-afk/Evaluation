import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

test('an administrator can delete an activity or a form permanently, and a database failure removes nothing', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const admin = { id: 'admin-1', name: 'Admin', email: 'a@slsu.edu.ph', role: 'admin', department: '', title: '', status: 'active', lastLogin: '' };
  const act = (id: string, assignedFormId?: string) => ({ id, title: `Activity ${id}`, activityType: 'training', description: '', instructions: '', date: '2026-01-01', startDate: '2026-01-01', deadline: '2026-12-31', venue: 'Campus', targetBeneficiaries: '', organizingDepartment: '', leadCoordinator: '', trainerOrSpeaker: '', status: 'active', surveyMode: 'online', totalTargetParticipants: 10, assignedFormId, createdAt: '2026-01-01T00:00:00Z' });
  const form = (id: string, activityId: string) => ({ id, title: `Form ${id}`, description: '', instructions: '', status: 'active', publicEnabled: true, version: 1, activityId, sections: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' });
  const ev = (id: string, activityId: string, formId: string) => ({ id, activityId, formId, controlNumber: id, submittedAt: '2026-02-01T00:00:00Z', coreRatings: {}, specificRatings: {}, comments: '', customAnswers: {} });
  const dbActivities = [act('a-del', 'f-del'), act('a-keep', 'f-other'), act('a-fail')];
  const dbForms = [form('f-del', 'a-del'), form('f-other', 'a-keep'), form('f-solo', 'a-keep')];
  const dbEvals = [ev('e1', 'a-del', 'f-del'), ev('e2', 'a-keep', 'f-other'), ev('e3', 'a-keep', 'f-solo')];
  const restCalls: string[] = [];
  let failDeletes = false;
  const snapshots: Array<{ activities: Array<{ id: string }>; evaluationForms: Array<{ id: string }>; evaluations: Array<{ id: string }> }> = [];
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    if (url.pathname === '/auth/v1/user') return json({ id: admin.id });
    const path = url.pathname.replace('/rest/v1/', '');
    if (path === 'rpc/load_app_snapshot') return json({ users: [admin], activities: dbActivities, evaluationForms: dbForms, evaluations: dbEvals, auditLogs: [], surveys: [], surveyResponses: [], themePersistenceReady: true });
    if (path === 'rpc/save_app_snapshot') { snapshots.push(JSON.parse(String(init?.body)).p_snapshot); return new Response(null, { status: 204 }); }
    if (path.startsWith('website_themes') || path.startsWith('system_settings')) return json([{ data: {}, version: 1, updatedAt: '2026-01-01T00:00:00Z' }]);
    if (init?.method === 'DELETE' || init?.method === 'PATCH') {
      restCalls.push(`${init.method} ${path}?${url.searchParams.toString()}`);
      if (failDeletes) return json({ message: 'boom' }, 500);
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
    // Failure: nothing is removed.
    failDeletes = true;
    const failed = await originalFetch(`${baseUrl}/api/activities/a-fail?permanent=true`, { method: 'DELETE', headers: auth });
    assert.equal(failed.status, 503);
    const still = await originalFetch(`${baseUrl}/api/activities`, { headers: auth });
    assert.ok((await still.json() as Array<{ id: string }>).some(item => item.id === 'a-fail'));
    failDeletes = false; restCalls.length = 0;

    // Activity: removes its responses, its form and itself.
    const activity = await originalFetch(`${baseUrl}/api/activities/a-del?permanent=true`, { method: 'DELETE', headers: auth });
    assert.equal(activity.status, 200);
    const result = await activity.json() as { deleted: boolean; responsesDeleted: number; formsDeleted: number };
    assert.deepEqual([result.deleted, result.responsesDeleted, result.formsDeleted], [true, 1, 1]);
    assert.ok(restCalls.some(call => call.startsWith('DELETE activities?') && call.includes('eq.a-del')));
    assert.ok(restCalls.some(call => call.startsWith('DELETE evaluation_forms?') && call.includes('eq.f-del')));
    assert.ok(restCalls.some(call => call.startsWith('DELETE evaluations?')));
    const list = await originalFetch(`${baseUrl}/api/activities`, { headers: auth });
    const ids = (await list.json() as Array<{ id: string }>).map(item => item.id);
    assert.ok(!ids.includes('a-del') && ids.includes('a-keep'));

    // Form: removes the form and its responses, leaving the activity.
    restCalls.length = 0;
    const formResult = await originalFetch(`${baseUrl}/api/forms/f-solo?permanent=true`, { method: 'DELETE', headers: auth });
    assert.equal(formResult.status, 200);
    assert.equal((await formResult.json() as { responsesDeleted: number }).responsesDeleted, 1);
    assert.ok(restCalls.some(call => call.startsWith('DELETE evaluation_forms?') && call.includes('eq.f-solo')));
    const forms = await originalFetch(`${baseUrl}/api/forms`, { headers: auth });
    const formIds = (await forms.json() as Array<{ id: string }>).map(item => item.id);
    assert.ok(!formIds.includes('f-solo') && formIds.includes('f-other'));

    // Without ?permanent the form is only archived, as before.
    restCalls.length = 0;
    const archived = await originalFetch(`${baseUrl}/api/forms/f-other`, { method: 'DELETE', headers: auth });
    assert.equal(archived.status, 200);
    assert.equal(restCalls.length, 0);
  } finally {
    server.close();
    globalThis.fetch = originalFetch;
  }
});
