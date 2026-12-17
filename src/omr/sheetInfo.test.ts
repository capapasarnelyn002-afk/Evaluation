import assert from 'node:assert/strict';
import test from 'node:test';
import { sheetSerial } from './sheetInfo.ts';
import { groupPages } from './group.ts';

const page = (serial: string | null | undefined, ok = true) => ({ reading: { ok, serial } });

test('all pages of one paper share one serial', () => {
  assert.deepEqual(sheetSerial([page('AAAAAAAA'), page('AAAAAAAA')]), { serial: 'AAAAAAAA', mixed: false });
});

test('pages from two different papers are reported as mixed, and no serial is chosen', () => {
  assert.deepEqual(sheetSerial([page('AAAAAAAA'), page('BBBBBBBB')]), { serial: null, mixed: true });
  assert.deepEqual(sheetSerial([page('AAAAAAAA'), page(null)]), { serial: null, mixed: true });
});

test('an old sheet has no serial and is not mixed', () => {
  assert.deepEqual(sheetSerial([page(null), page(undefined)]), { serial: null, mixed: false });
  assert.deepEqual(sheetSerial([page('AAAAAAAA', false)]), { serial: null, mixed: false });
});

test('two papers of the same form in one PDF are kept apart by their serials', () => {
  const pages = [
    { ok: true, code: 1, page: 1, total: 2, serial: 'AAAAAAAA' }, { ok: true, code: 1, page: 2, total: 2, serial: 'AAAAAAAA' },
    { ok: true, code: 1, page: 1, total: 2, serial: 'BBBBBBBB' }, { ok: true, code: 1, page: 2, total: 2, serial: 'BBBBBBBB' }
  ];
  assert.deepEqual(groupPages(pages), [[0, 1], [2, 3]]);
  // page 2 of paper B must not attach to page 1 of paper A
  assert.deepEqual(groupPages([pages[0], pages[3]]), [[0], [1]]);
});
