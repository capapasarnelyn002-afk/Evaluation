import assert from 'node:assert/strict';
import test from 'node:test';
import { groupPages } from './group.ts';

const p = (code: number, page: number, total: number) => ({ ok: true, code, page, total });

test('a PDF with several two-page questionnaires is split per respondent, not per page', () => {
  assert.deepEqual(groupPages([p(1, 1, 2), p(1, 2, 2), p(1, 1, 2), p(1, 2, 2), p(1, 1, 2), p(1, 2, 2)]), [[0, 1], [2, 3], [4, 5]]);
});

test('single-page questionnaires stay separate', () => {
  assert.deepEqual(groupPages([p(1, 1, 1), p(1, 1, 1)]), [[0], [1]]);
});

test('a missing second page does not swallow the next respondent', () => {
  assert.deepEqual(groupPages([p(1, 1, 2), p(1, 1, 2), p(1, 2, 2)]), [[0], [1, 2]]);
});

test('different forms and unreadable pages are never merged', () => {
  assert.deepEqual(groupPages([p(1, 1, 2), p(2, 2, 2), { ok: false }, p(1, 2, 2)]), [[0], [1], [2], [3]]);
});
