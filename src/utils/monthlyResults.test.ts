import assert from 'node:assert/strict';
import test from 'node:test';
import type { Activity, EvaluationSubmission } from '../types';
import { monthKey, monthLabel, monthlyResults, monthlyResultsTable } from './monthlyResults';

const activity = (id: string, date: string): Activity => ({ id, title: `Session ${id}`, date } as Activity);
const evaluation = (activityId: string, meanRating: number, participantCategory = 'community_member'): EvaluationSubmission =>
  ({ activityId, meanRating, participantCategory } as EvaluationSubmission);

test('groups sessions by the month of their date, newest month first', () => {
  const result = monthlyResults(
    [activity('a', '2026-10-05'), activity('b', '2026-12-02'), activity('c', '2026-12-20')],
    [evaluation('a', 4), evaluation('b', 5, 'youth_student'), evaluation('c', 3), evaluation('c', 4)]
  );
  assert.deepEqual(result.map(item => item.label), ['December 2026', 'October 2026']);
  assert.equal(result[0].sessions.length, 2);
  assert.equal(result[0].evaluations, 3);
  assert.equal(result[0].students, 1);
  assert.equal(result[0].outsiders, 2);
  assert.equal(result[0].meanRating, 4);
  assert.equal(result[1].meanRating, 4);
});

test('a session without evaluations shows no mean, and a missing date goes last', () => {
  const result = monthlyResults([activity('a', ''), activity('b', '2026-11-01')], []);
  assert.deepEqual(result.map(item => item.label), ['November 2026', 'No date']);
  assert.equal(result[0].meanRating, null);
});

test('month helpers reject bad dates and the table has one total row per month', () => {
  assert.equal(monthKey('2026-13-01'), '');
  assert.equal(monthKey('2026-02-30'), '2026-02');
  assert.equal(monthLabel('2026-01'), 'January 2026');
  const table = monthlyResultsTable(monthlyResults([activity('a', '2026-12-02')], [evaluation('a', 5)]));
  assert.equal(table.rows.length, 2);
  assert.equal(table.rows[1][1], 'All sessions in December 2026 (1)');
});
