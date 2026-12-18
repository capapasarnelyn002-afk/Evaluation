import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36';
const EVAL_ID = 'eval-d5628a24-dfb4-459e-9164-126a03653cee';

test('scan originals: admin-only, JPEG only, stored once in the private bucket, read back with a signed link', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const admin = { id: 'u-admin', name: 'Ana Admin', email: 'ana@slsu.edu.ph', role: 'admin', department: '', title: '', status: 'active', lastLogin: '' };
  const makeToken = () => `h.${Buffer.from(JSON.stringify({ sub: admin.id, session_id: 's1' })).toString('base64url')}.s`;
  const rows: Array<Record<string, unknown>> = [];
  const uploads: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    if (url.pathname === '/auth/v1/token') return json({ access_token: makeToken(), refresh_token: 'r1', user: { id: admin.id, app_metadata: {} } });
    if (url.pathname === '/auth/v1/user') return json({ id: admin.id, app_metadata: {} });
    if (url.pathname.startsWith('/auth/v1/admin/users/')) return json({ id: admin.id, app_metadata: {} });
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return json({ signedURL: `/object/sign/scan-originals/${EVAL_ID}/page-1.jpg?token=t` });
    if (url.pathname.startsWith('/storage/v1/object/scan-originals/')) { uploads.push(url.pathname); return json({ Key: 'ok' }); }
    const path = url.pathname.replace('/rest/v1/', '');
    if (path.startsWith('website_themes') || path.startsWith('system_settings')) return json([{ data: {}, version: 1, updatedAt: '2026-12-18T00:00:00.000Z' }]);
    if (path === 'rpc/load_app_snapshot') return json({ users: [admin], activities: [], evaluationForms: [], evaluations: [], auditLogs: [], surveys: [], surveyResponses: [], themePersistenceReady: true });
    if (path.startsWith('evaluations')) return json([{ id: EVAL_ID }]);
    if (path.startsWith('scan_images')) {
      if (init?.method === 'POST') { rows.push(JSON.parse(String(init.body))); return json([], 201); }
      return json(rows.map(row => ({ ...row, createdAt: '2026-12-18T00:00:00Z' })));
    }
    return json([]);
  };
  const { app } = await import('../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await originalFetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify({ email: admin.email, password: 'correct horse battery' }) });
    assert.equal(login.status, 200);
    const { token } = await login.json() as { token: string };
    const post = (id: string, body: unknown, auth = true) => originalFetch(`${base}/api/admin/scanned-evaluations/${id}/images`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA, ...(auth ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]).toString('base64');
    assert.equal((await post(EVAL_ID, { page: 1, imageBase64: jpeg }, false)).status, 401, 'needs a sign-in');
    assert.equal((await post('not-an-evaluation', { page: 1, imageBase64: jpeg })).status, 400);
    assert.equal((await post(EVAL_ID, { page: 0, imageBase64: jpeg })).status, 400);
    assert.equal((await post(EVAL_ID, { page: 1, imageBase64: Buffer.alloc(2000, 1).toString('base64') })).status, 400, 'not a JPEG');
    assert.equal((await post(EVAL_ID, { page: 1, imageBase64: Buffer.alloc(3.5 * 1024 * 1024, 7).toString('base64') })).status, 400, 'too large');
    assert.equal(uploads.length, 0, 'nothing is stored for refused images');
    assert.equal((await post(EVAL_ID, { page: 1, imageBase64: jpeg })).status, 201);
    assert.equal(uploads.length, 1);
    assert.equal(rows.length, 1);
    assert.match(String(rows[0].sha256), /^[0-9a-f]{64}$/);
    assert.equal((await post(EVAL_ID, { page: 1, imageBase64: jpeg })).status, 200, 'the same page is not stored twice');
    assert.equal(uploads.length, 1);
    const listed = await originalFetch(`${base}/api/admin/scanned-evaluations/${EVAL_ID}/images`, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': UA } });
    assert.equal(listed.status, 200);
    const body = await listed.json() as { images: Array<{ page: number; url: string }> };
    assert.equal(body.images.length, 1);
    assert.match(body.images[0].url, /\/storage\/v1\/object\/sign\/scan-originals\//);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
