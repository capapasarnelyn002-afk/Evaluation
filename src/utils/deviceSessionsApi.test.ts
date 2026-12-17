import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

const LAPTOP_A = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36';
const LAPTOP_B = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15';
const PHONE_A = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) Chrome/120 Mobile Safari/537.36';
const PHONE_B = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';

test('one laptop and one cellphone may be signed in together; a second device of the same kind replaces the first', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const originalFetch = globalThis.fetch;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const admin = { id: 'u-admin', name: 'Ana Admin', email: 'ana@slsu.edu.ph', role: 'admin', department: '', title: '', status: 'active', lastLogin: '' };
  let appMetadata: Record<string, unknown> = {};
  let counter = 0;
  const knownRefresh = new Map<string, string>();
  const makeToken = (sid: string) => `h.${Buffer.from(JSON.stringify({ sub: admin.id, session_id: sid })).toString('base64url')}.s`;
  const sidOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).session_id as string;

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== 'example.supabase.co') return originalFetch(input, init);
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const sid = `session-${++counter}`;
      knownRefresh.set(`refresh-${sid}`, sid);
      return json({ access_token: makeToken(sid), refresh_token: `refresh-${sid}`, user: { id: admin.id, app_metadata: appMetadata } });
    }
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      const sid = knownRefresh.get(JSON.parse(String(init?.body)).refresh_token);
      return sid ? json({ access_token: makeToken(sid), refresh_token: `refresh-${sid}`, user: { id: admin.id, app_metadata: appMetadata } }) : json({ error: 'bad' }, 400);
    }
    if (url.pathname === '/auth/v1/user') return json({ id: admin.id, app_metadata: appMetadata });
    if (url.pathname === `/auth/v1/admin/users/${admin.id}` && init?.method === 'PUT') {
      appMetadata = { ...appMetadata, ...JSON.parse(String(init.body)).app_metadata };
      return json({ id: admin.id, app_metadata: appMetadata });
    }
    if (url.pathname === '/auth/v1/logout') return json({});
    const path = url.pathname.replace('/rest/v1/', '');
    if (path.startsWith('website_themes') || path.startsWith('system_settings')) return json([{ data: {}, version: 1, updatedAt: '2026-12-18T00:00:00.000Z' }]);
    if (path === 'rpc/load_app_snapshot') return json({ users: [admin], activities: [], evaluationForms: [], evaluations: [], auditLogs: [], surveys: [], surveyResponses: [], themePersistenceReady: true });
    return json([]);
  };

  const { app } = await import('../../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = async (agent: string) => {
    const response = await originalFetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': agent }, body: JSON.stringify({ email: admin.email, password: 'secret-pass' }) });
    assert.equal(response.status, 200, 'login');
    return await response.json() as { token: string; refreshToken: string };
  };
  const call = (token: string, agent: string) => originalFetch(`${base}/api/activities`, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': agent } });
  const refresh = (refreshToken: string, agent: string) => originalFetch(`${base}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': agent }, body: JSON.stringify({ refreshToken }) });

  try {
    const laptop1 = await login(LAPTOP_A);
    assert.equal((await call(laptop1.token, LAPTOP_A)).status, 200);
    const phone1 = await login(PHONE_A);
    assert.equal((await call(phone1.token, PHONE_A)).status, 200, 'the cellphone signs in without ending the laptop');
    assert.equal((await call(laptop1.token, LAPTOP_A)).status, 200, 'the laptop stays signed in');

    const laptop2 = await login(LAPTOP_B);
    const gone = await call(laptop1.token, LAPTOP_A);
    assert.equal(gone.status, 401, 'the first laptop is replaced');
    const goneBody = await gone.json() as { code?: string; error?: string };
    assert.equal(goneBody.code, 'SESSION_REPLACED');
    assert.match(goneBody.error || '', /another laptop.*one laptop and one cellphone/);
    assert.equal((await refresh(laptop1.refreshToken, LAPTOP_A)).status, 401, 'the replaced laptop cannot renew its sign-in');
    assert.equal((await call(laptop2.token, LAPTOP_B)).status, 200);
    assert.equal((await call(phone1.token, PHONE_A)).status, 200, 'the cellphone is untouched');

    const phone2 = await login(PHONE_B);
    assert.equal((await call(phone1.token, PHONE_A)).status, 401, 'the first cellphone is replaced');
    assert.equal((await call(phone2.token, PHONE_B)).status, 200);
    assert.equal((await call(laptop2.token, LAPTOP_B)).status, 200, 'the laptop is untouched');
    assert.equal((await refresh(laptop2.refreshToken, LAPTOP_B)).status, 200, 'a signed-in laptop can renew');

    const allowed = [laptop1, phone1, laptop2, phone2];
    const results = await Promise.all(allowed.map(async (entry, index) => (await call(entry.token, index % 2 ? PHONE_A : LAPTOP_A)).status));
    assert.equal(results.filter(status => status === 200).length, 2, 'never more than two sessions');

    const logout = await originalFetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${laptop2.token}`, 'User-Agent': LAPTOP_B } });
    assert.equal(logout.status, 200);
    assert.equal((appMetadata.device_sessions as Record<string, unknown>).laptop, undefined, 'signing out frees the laptop place');
    assert.ok((appMetadata.device_sessions as Record<string, unknown>).phone, 'the cellphone keeps its place');
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
