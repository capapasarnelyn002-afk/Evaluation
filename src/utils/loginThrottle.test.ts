import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoginThrottle, LOGIN_WINDOW_MS, MAX_FAILED_LOGINS } from './loginThrottle.ts';

test('allows attempts until the limit, then blocks with a wait time', () => {
  let t = 1000; const th = createLoginThrottle(() => t);
  for (let i = 0; i < MAX_FAILED_LOGINS; i++) { assert.equal(th.retryAfterSeconds('1.1.1.1', 'A@x.com'), 0); th.recordFailure('1.1.1.1', 'a@x.com'); }
  assert.ok(th.retryAfterSeconds('1.1.1.1', ' a@X.com ') > 0);
});
test('other addresses and emails are not blocked', () => {
  const th = createLoginThrottle(() => 0);
  for (let i = 0; i < MAX_FAILED_LOGINS; i++) th.recordFailure('1.1.1.1', 'a@x.com');
  assert.equal(th.retryAfterSeconds('2.2.2.2', 'a@x.com'), 0);
  assert.equal(th.retryAfterSeconds('1.1.1.1', 'b@x.com'), 0);
});
test('the block ends after the window and success clears the count', () => {
  let t = 0; const th = createLoginThrottle(() => t);
  for (let i = 0; i < MAX_FAILED_LOGINS; i++) th.recordFailure('ip', 'a@x.com');
  t = LOGIN_WINDOW_MS; assert.equal(th.retryAfterSeconds('ip', 'a@x.com'), 0);
  th.recordFailure('ip', 'a@x.com'); th.recordSuccess('ip', 'a@x.com');
  for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) th.recordFailure('ip', 'a@x.com');
  assert.equal(th.retryAfterSeconds('ip', 'a@x.com'), 0);
});
