import assert from 'node:assert/strict';
import test from 'node:test';
import type { Activity } from '../types';
import { activityChoices, defaultActivityId } from './scanActivity.ts';

const act = (id: string, date: string, assignedFormId?: string) => ({ id, title: `Activity ${id}`, date, assignedFormId } as unknown as Activity);
const activities = [act('a1', '2026-10-01'), act('a2', '2026-12-01', 'f2'), act('a3', '2026-11-01')];

test('a form defaults to its own activity, else the activity it is assigned to, else none', () => {
  assert.equal(defaultActivityId({ id: 'f1', activityId: 'a3' }, activities), 'a3');
  assert.equal(defaultActivityId({ id: 'f2', activityId: 'gone' }, activities), 'a2');
  assert.equal(defaultActivityId({ id: 'f9', activityId: '' }, activities), '');
  assert.equal(defaultActivityId(null, activities), '');
});

test('the choices list the form\'s own activity first, then the newest', () => {
  assert.deepEqual(activityChoices({ id: 'f1', activityId: 'a1' }, activities).map(entry => entry.id), ['a1', 'a2', 'a3']);
  assert.deepEqual(activityChoices(undefined, activities).map(entry => entry.id), ['a2', 'a3', 'a1']);
});
