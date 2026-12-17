import assert from 'node:assert/strict';
import test from 'node:test';
import { deviceKind, isSessionAllowed, readDeviceSessions, registerSession, releaseSession, replacedMessage, sessionIdFromToken } from './deviceSessions.ts';

const token = (payload: object) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;

test('phones and tablets are the cellphone slot; laptops and desktops are the laptop slot', () => {
  assert.equal(deviceKind('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'), 'phone');
  assert.equal(deviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'), 'phone');
  assert.equal(deviceKind('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'phone');
  assert.equal(deviceKind('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'), 'laptop');
  assert.equal(deviceKind('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), 'laptop');
  assert.equal(deviceKind(''), 'laptop');
  assert.equal(deviceKind(undefined), 'laptop');
});

test('the session id is read from the token, and a token without one gives an empty id', () => {
  assert.equal(sessionIdFromToken(token({ session_id: 'abc-123' })), 'abc-123');
  assert.equal(sessionIdFromToken(token({ sub: 'u' })), '');
  assert.equal(sessionIdFromToken('not-a-token'), '');
});

test('one laptop and one cellphone can be signed in together', () => {
  let slots = registerSession(null, 'laptop', 'L1', 't1');
  slots = registerSession(slots, 'phone', 'P1', 't2');
  assert.equal(isSessionAllowed(slots, 'L1'), true);
  assert.equal(isSessionAllowed(slots, 'P1'), true);
});

test('a second laptop replaces the first laptop and leaves the cellphone alone', () => {
  let slots = registerSession(registerSession(null, 'laptop', 'L1', 't1'), 'phone', 'P1', 't2');
  slots = registerSession(slots, 'laptop', 'L2', 't3');
  assert.equal(isSessionAllowed(slots, 'L1'), false);
  assert.equal(isSessionAllowed(slots, 'L2'), true);
  assert.equal(isSessionAllowed(slots, 'P1'), true);
});

test('a second cellphone replaces the first cellphone and leaves the laptop alone', () => {
  let slots = registerSession(registerSession(null, 'laptop', 'L1', 't1'), 'phone', 'P1', 't2');
  slots = registerSession(slots, 'phone', 'P2', 't3');
  assert.equal(isSessionAllowed(slots, 'P1'), false);
  assert.equal(isSessionAllowed(slots, 'P2'), true);
  assert.equal(isSessionAllowed(slots, 'L1'), true);
});

test('never more than two sessions are allowed, whatever the sign-in order', () => {
  let slots = null as ReturnType<typeof registerSession> | null;
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'];
  ids.forEach((sid, index) => { slots = registerSession(slots, index % 3 === 0 ? 'phone' : 'laptop', sid, String(index)); });
  assert.equal(ids.filter(sid => isSessionAllowed(slots, sid)).length, 2);
});

test('an account that has not registered any device keeps working until its next sign-in', () => {
  assert.equal(isSessionAllowed(null, 'whatever'), true);
  assert.equal(isSessionAllowed({}, 'whatever'), true);
  assert.equal(isSessionAllowed(registerSession(null, 'laptop', 'L1', 't'), ''), false);
});

test('signing out frees the slot, and the metadata is read back safely', () => {
  const slots = registerSession(registerSession(null, 'laptop', 'L1', 't1'), 'phone', 'P1', 't2');
  assert.deepEqual(releaseSession(slots, 'L1'), { phone: { sid: 'P1', at: 't2' } });
  assert.deepEqual(readDeviceSessions({ device_sessions: slots }), slots);
  assert.equal(readDeviceSessions({}), null);
  assert.equal(readDeviceSessions(null), null);
  assert.deepEqual(readDeviceSessions({ device_sessions: { laptop: { sid: 5 }, phone: 'x' } }), {});
});

test('the message tells which kind of device took the place', () => {
  assert.match(replacedMessage('laptop'), /another laptop.*one laptop and one cellphone/);
  assert.match(replacedMessage('phone'), /another cellphone/);
});
