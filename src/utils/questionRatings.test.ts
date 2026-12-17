import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationSubmission } from '../types';
import { questionAverages } from './questionRatings.ts';

const form = { sections: [{ title: 'A', questions: [
  { id: 'q1', label: 'The training was clear and easy to understand.', type: 'rating_scale' },
  { id: 'q2', label: 'The venue was comfortable.', type: 'rating_scale' },
  { id: 'q3', label: 'Rate the speaker', type: 'rubric_table', criteria: ['Knowledge', 'Clarity'] },
  { id: 'q4', label: 'Comments', type: 'long_text' }
] }] };
const evaluation = (customAnswers: Record<string, unknown>, specificRatings: Record<string, number> = {}) =>
  ({ formSnapshot: form, customAnswers, specificRatings } as unknown as EvaluationSubmission);

test('every rating question is averaged, whatever the form asks, including scanned and Word submissions', () => {
  const result = questionAverages([
    evaluation({ q1: 5, q2: 4, q3: { Knowledge: 5, Clarity: 4 }, q4: 'ok' }),
    evaluation({ q1: 4, q2: 4 }, { 'q3:Knowledge': 3, 'q3:Clarity': 4 })
  ]);
  assert.deepEqual(result.map(item => [item.label, item.score]), [
    ['The training was clear and easy to understand.', 4.5],
    ['The venue was comfortable.', 4],
    ['Rate the speaker: Knowledge', 4],
    ['Rate the speaker: Clarity', 4]
  ]);
});

test('a question nobody rated is left out and an empty list gives nothing', () => {
  assert.deepEqual(questionAverages([evaluation({ q1: 0 })]), []);
  assert.deepEqual(questionAverages([]), []);
});

test('the rating spread counts every 1 to 5 given, from answers or saved ratings', async () => {
  const { ratingCounts } = await import('./questionRatings.ts');
  assert.deepEqual(ratingCounts([
    evaluation({ q1: 5, q2: 4, q3: { Knowledge: 5, Clarity: 4 } }),
    evaluation({ q1: 4, q2: 4 }, { 'q3:Knowledge': 3, 'q3:Clarity': 4 })
  ]), [0, 0, 1, 5, 2]);
  assert.deepEqual(ratingCounts([]), [0, 0, 0, 0, 0]);
});
