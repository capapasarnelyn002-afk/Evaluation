import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

test('QF-EX13 save: consent is verified separately, the same paper cannot be saved twice, system sheets keep their own consent rule', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const admin = { id: 'u-admin', name: 'Ana Admin', email: 'ana@slsu.edu.ph', role: 'admin', department: '', title: '', status: 'active', lastLogin: '' };
  const form = { id: 'form-qf', title: 'Extension Activity Evaluation Form', status: 'published', activityId: 'act-1', sections: [{ id: 's', title: 'Ratings', questions: [
    { id: 'q-rating', label: 'The training was clear and easy to understand.', type: 'rating_scale', required: false, scaleMin: 1, scaleMax: 5 },
    { id: 'q-other', label: 'Venue', type: 'short_text', required: false }
  ] }] };
  const activity = { id: 'act-1', title: 'Training', description: '', date: '2026-12-12', venue: 'Lab', status: 'active', surveyMode: 'offline', assignedFormId: 'form-qf' };
  const saved: Array<Record<string, any>> = [];
  let appMetadata: Record<string, unknown> = {};
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    if (url.pathname === '/auth/v1/token') return json({ access_token: `h.${Buffer.from(JSON.stringify({ sub: admin.id, session_id: 's1' })).toString('base64url')}.s`, refresh_token: 'r1', user: { id: admin.id, app_metadata: appMetadata } });
    if (url.pathname === '/auth/v1/user') return json({ id: admin.id, app_metadata: appMetadata });
    if (url.pathname === `/auth/v1/admin/users/${admin.id}`) { appMetadata = { ...appMetadata, ...JSON.parse(String(init?.body)).app_metadata }; return json({ id: admin.id, app_metadata: appMetadata }); }
    const path = url.pathname.replace('/rest/v1/', '');
    if (path.startsWith('website_themes') || path.startsWith('system_settings')) return json([{ data: {}, version: 1, updatedAt: '2026-12-18T00:00:00.000Z' }]);
    if (path === 'rpc/load_app_snapshot') return json({ users: [admin], activities: [], evaluationForms: [], evaluations: [], auditLogs: [], surveys: [], surveyResponses: [], themePersistenceReady: true });
    if (path === 'evaluation_forms') return json([form]);
    if (path === 'activities') return json([activity]);
    if (path === 'evaluations') {
      if (init?.method === 'POST') {
        const row = JSON.parse(String(init.body));
        if (saved.some(item => item.controlNumber === row.controlNumber)) return json([]);
        saved.push(row);
        return json([{ id: row.id }], 201);
      }
      const wanted = url.searchParams.get('controlNumber');
      return json(saved.filter(item => `eq.${item.controlNumber}` === wanted).map(item => ({ id: item.id, submittedAt: item.submittedAt, deviceInfo: item.deviceInfo })));
    }
    return json([]);
  };
  const { app } = await import('../../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await originalFetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' }, body: JSON.stringify({ email: admin.email, password: 'secret-pass' }) });
    assert.equal(login.status, 200);
    const { token } = await login.json() as { token: string };
    const post = (body: Record<string, unknown>, key: string) => originalFetch(`${base}/api/admin/scanned-evaluations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': key, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' }, body: JSON.stringify(body)
    });
    const fingerprint = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const qf = (extra: Record<string, unknown> = {}) => ({ formId: 'form-qf', activityId: 'act-1', answers: { 'q-rating': 5 }, scan: { source: 'qf_ex13', fingerprint, fileName: 'form.pdf', pages: '2', language: 'english', confidence: 0.9, correctedCount: 1 }, ...extra });
    const K1 = '11111111-1111-4111-8111-111111111111', K2 = '22222222-2222-4222-8222-222222222222', K3 = '33333333-3333-4333-8333-333333333333';

    // 1. no separate consent verification: refused
    let response = await post(qf(), K1);
    assert.equal(response.status, 400);
    assert.match((await response.json() as { error: string }).error, /consent was obtained separately/);
    // a tick-on-paper claim does not replace the administrator's verification for the QF-EX13 form
    response = await post(qf({ consentOnPaper: true }), K1);
    assert.equal(response.status, 400);
    assert.equal(saved.length, 0);

    // 2. system-printed sheets still need their own consent tick, and cannot borrow the legacy verification
    response = await post({ formId: 'form-qf', activityId: 'act-1', answers: { 'q-rating': 5 }, legacyConsent: { verified: true }, scan: { source: 'paper', fileName: 'x.pdf', pages: '1' } }, K2);
    assert.equal(response.status, 400);
    assert.match((await response.json() as { error: string }).error, /consent tick on the paper/);

    // 3. a verified QF-EX13 paper is saved; a blank question stays out of the answers
    response = await post(qf({ legacyConsent: { verified: true } }), K1);
    assert.equal(response.status, 201);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].controlNumber, `SCAN-Q-form-qf-${fingerprint}`);
    assert.deepEqual(saved[0].customAnswers, { 'q-rating': 5 });
    assert.match(saved[0].deviceInfo, /original SLSU QF-EX13 paper \(English\)/);
    assert.match(saved[0].deviceInfo, /consent verified separately by Ana Admin on \d{4}-\d\d-\d\dT/);

    // 4. the same paper again: a network retry is accepted as done, a second scan is refused with who saved it and when
    response = await post(qf({ legacyConsent: { verified: true } }), K1);
    assert.equal(response.status, 200);
    assert.equal(saved.length, 1);
    response = await post(qf({ legacyConsent: { verified: true } }), K3);
    assert.equal(response.status, 409);
    const duplicate = await response.json() as { code: string; error: string };
    assert.equal(duplicate.code, 'SHEET_ALREADY_SAVED');
    assert.match(duplicate.error, /already saved on .* by Ana Admin/);
    assert.equal(saved.length, 1);

    // 5. the review screen can ask beforehand
    const check = await originalFetch(`${base}/api/admin/scanned-evaluations/serial?formId=form-qf&fingerprint=${fingerprint}`, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' } });
    assert.equal(((await check.json()) as { saved: boolean }).saved, true);
    // 6. a missing fingerprint is refused
    response = await post({ ...qf({ legacyConsent: { verified: true } }), scan: { source: 'qf_ex13', fileName: 'f.pdf' } }, K3);
    assert.equal(response.status, 400);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
