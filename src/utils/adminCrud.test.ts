import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

test('administrator can create, read, update and save activities, forms and surveys', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const admin = { id: 'admin-1', name: 'Admin', email: 'a@slsu.edu.ph', role: 'admin', department: '', title: '', status: 'active', lastLogin: '' };
  type Snapshot = { activities: Array<{ id: string; title: string }>; evaluationForms: Array<{ id: string; title: string }>; surveys: Array<{ id: string; title: string }> };
  const snapshots: Snapshot[] = [];
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    if (url.pathname === '/auth/v1/user') return json({ id: admin.id });
    const path = url.pathname.replace('/rest/v1/', '');
    if (path === 'rpc/load_app_snapshot') return json({ users: [admin], activities: [], evaluationForms: [], evaluations: [], auditLogs: [], surveys: [], surveyResponses: [], themePersistenceReady: true });
    if (path === 'rpc/save_app_snapshot') { snapshots.push(JSON.parse(String(init?.body)).p_snapshot); return new Response(null, { status: 204 }); }
    if (path.startsWith('website_themes') || path.startsWith('system_settings')) return json([{ data: {}, version: 1, updatedAt: '2026-01-01T00:00:00Z' }]);
    return json([]);
  };

  const { app } = await import('../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = { Authorization: 'Bearer t', 'Content-Type': 'application/json' };
  const call = (method: string, path: string, body?: unknown) => originalFetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    // ---- Activity
    const created = await call('POST', '/api/activities', { title: 'Coastal clean-up', activityType: 'community_service', date: '2026-12-20', venue: 'Hinunangan shore', totalTargetParticipants: 25, status: 'active' });
    assert.equal(created.status, 201, await created.clone().text());
    const { activity, form } = await created.json() as { activity: { id: string }; form: { id: string } };
    assert.ok(activity.id && form.id, 'an activity and its evaluation form are created together');
    const updated = await call('PUT', `/api/activities/${activity.id}`, { title: 'Coastal clean-up 2', activityType: 'community_service', date: '2026-12-21', venue: 'Hinunangan shore', totalTargetParticipants: 30, status: 'active' });
    assert.equal(updated.status, 200, await updated.clone().text());
    const list = await (await call('GET', '/api/activities')).json() as Array<{ id: string; title: string }>;
    assert.equal(list.find(item => item.id === activity.id)?.title, 'Coastal clean-up 2');
    assert.ok(snapshots.at(-1)!.activities.some(item => item.title === 'Coastal clean-up 2'), 'the change is saved to the database');

    // ---- Evaluation form
    const formCreated = await call('POST', '/api/forms', { title: 'Seminar form', activityId: activity.id, sections: [{ id: 's1', title: 'Ratings', questions: [{ id: 'q1', label: 'Overall', type: 'rating_scale', required: true }] }] });
    assert.equal(formCreated.status, 201, await formCreated.clone().text());
    const newForm = await formCreated.json() as { id: string };
    const formUpdated = await call('PUT', `/api/forms/${newForm.id}`, { title: 'Seminar form v2', activityId: activity.id, sections: [{ id: 's1', title: 'Ratings', questions: [{ id: 'q1', label: 'Overall', type: 'rating_scale', required: true }] }] });
    assert.equal(formUpdated.status, 200, await formUpdated.clone().text());
    const forms = await (await call('GET', '/api/forms')).json() as Array<{ id: string; title: string }>;
    assert.equal(forms.find(item => item.id === newForm.id)?.title, 'Seminar form v2');

    // ---- Survey
    const surveyBody = { title: 'Community survey', description: '', instructions: '', status: 'published', isAnonymous: true, targetAudience: 'All', startDate: '2026-01-01', endDate: '2027-12-31', questions: [{ id: 'q1', title: 'How was it?', type: 'text', required: false }] };
    const surveyCreated = await call('POST', '/api/surveys', surveyBody);
    assert.equal(surveyCreated.status, 201, await surveyCreated.clone().text());
    const survey = await surveyCreated.json() as { id: string };
    const surveyUpdated = await call('PUT', `/api/surveys/${survey.id}`, { ...surveyBody, title: 'Community survey v2' });
    assert.equal(surveyUpdated.status, 200, await surveyUpdated.clone().text());
    const surveys = await (await call('GET', '/api/surveys')).json() as Array<{ id: string; title: string }>;
    assert.equal(surveys.find(item => item.id === survey.id)?.title, 'Community survey v2');
    assert.ok(snapshots.at(-1)!.surveys.some(item => item.title === 'Community survey v2'));
  } finally {
    server.close();
    globalThis.fetch = originalFetch;
  }
});
