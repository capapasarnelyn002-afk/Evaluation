import assert from 'node:assert/strict';
import test from 'node:test';
import { SURVEY_ID_PATTERN, readRespondent, surveyAvailability, toPublicSurvey, todayInManila } from './publicSurvey';

test('the campus date rolls over at local midnight, not UTC midnight', () => {
  // 17:30 UTC on Dec 14 is already 01:30 on Dec 15 in Manila.
  assert.equal(todayInManila(new Date('2026-12-14T17:30:00Z')), '2026-12-15');
  assert.equal(todayInManila(new Date('2026-12-14T15:59:00Z')), '2026-12-14');
});

test('only published surveys inside their dates are open', () => {
  const base = { status: 'published', startDate: '2026-12-10', endDate: '2026-12-20' };
  assert.equal(surveyAvailability(base, '2026-12-14'), 'open');
  assert.equal(surveyAvailability(base, '2026-12-10'), 'open');
  assert.equal(surveyAvailability(base, '2026-12-20'), 'open');
  assert.equal(surveyAvailability(base, '2026-12-09'), 'not_started');
  assert.equal(surveyAvailability(base, '2026-12-21'), 'ended');
  assert.equal(surveyAvailability({ ...base, status: 'closed' }, '2026-12-14'), 'closed');
});

test('drafts and missing surveys look the same, so drafts are never revealed', () => {
  assert.equal(surveyAvailability({ status: 'draft', startDate: '2026-01-01', endDate: '2026-12-31' }, '2026-06-01'), 'not_found');
  assert.equal(surveyAvailability(undefined, '2026-06-01'), 'not_found');
});

test('survey ids must be simple tokens', () => {
  assert.ok(SURVEY_ID_PATTERN.test('survey-550e8400-e29b-41d4-a716-446655440000'));
  assert.ok(!SURVEY_ID_PATTERN.test('x?select=*'));
  assert.ok(!SURVEY_ID_PATTERN.test('../etc'));
  assert.ok(!SURVEY_ID_PATTERN.test(''));
});

test('the public survey hides admin fields', () => {
  const result = toPublicSurvey({
    id: 's1', title: 'T', description: 'D', status: 'published', responsesCount: 9, createdAt: 'x', __position: 3,
    isAnonymous: true, targetAudience: 'All', startDate: '2026-12-01', endDate: '2026-12-31',
    questions: [{ id: 'q1', title: 'Q', type: 'single_choice', required: true, options: ['a', 'b'], secret: 'no' }],
  });
  assert.deepEqual(Object.keys(result).sort(), ['description', 'endDate', 'id', 'instructions', 'isAnonymous', 'questions', 'startDate', 'targetAudience', 'title']);
  assert.deepEqual(result.questions[0], { id: 'q1', title: 'Q', type: 'single_choice', required: true, options: ['a', 'b'] });
});

test('anonymous surveys never keep a name or email', () => {
  assert.deepEqual(readRespondent({ isAnonymous: true }, { respondentName: 'Ana', respondentEmail: 'a@b.ph' }), {});
});

test('identified surveys need a name and a valid optional email', () => {
  assert.ok('error' in readRespondent({ isAnonymous: false }, {}));
  assert.ok('error' in readRespondent({ isAnonymous: false }, { respondentName: 'A' }));
  assert.ok('error' in readRespondent({ isAnonymous: false }, { respondentName: 'Ana', respondentEmail: 'nope' }));
  assert.deepEqual(readRespondent({ isAnonymous: false }, { respondentName: ' Ana Cruz ', respondentEmail: '' }), { name: 'Ana Cruz' });
  assert.deepEqual(readRespondent({ isAnonymous: false }, { respondentName: 'Ana', respondentEmail: 'ana@slsu.edu.ph' }), { name: 'Ana', email: 'ana@slsu.edu.ph' });
});
