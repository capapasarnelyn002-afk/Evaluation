import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePublicAnswers } from '../../server.ts';

const form = {
  sections: [{
    questions: [
      { id: 'rating', label: 'Rating', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
      { id: 'choice', label: 'Choice', type: 'single_choice', required: true, options: ['A', 'B'] },
      { id: 'comments', label: 'Comments', type: 'long_text', required: false },
      { id: 'rubric', label: 'Rubric', type: 'rubric_table', required: true, criteria: ['Clarity'], options: ['Low', 'High'], scaleMin: 1, scaleMax: 2 },
      { id: 'grid', label: 'Grid', type: 'multiple_choice_grid', required: true, criteria: ['Service'], options: ['Good', 'Excellent'] }
    ]
  }]
};

const validAnswers = {
  rating: 4,
  choice: 'A',
  comments: 'Helpful workshop',
  rubric: { Clarity: 2 },
  grid: { Service: 'Excellent' }
};

test('requires a valid answers object and every required response', () => {
  assert.equal(validatePublicAnswers(form, null), 'Form answers are required.');
  assert.match(validatePublicAnswers(form, { ...validAnswers, rating: undefined }) || '', /Rating/);
});

test('rejects unknown questions and values outside the configured options or rating range', () => {
  assert.equal(validatePublicAnswers(form, { ...validAnswers, injected: 'value' }), 'The submission contains answers for unknown questions.');
  assert.match(validatePublicAnswers(form, { ...validAnswers, choice: 'Other' }) || '', /Choice/);
  assert.match(validatePublicAnswers(form, { ...validAnswers, rating: 6 }) || '', /Rating/);
});

test('validates rubric and choice-grid rows', () => {
  assert.match(validatePublicAnswers(form, { ...validAnswers, rubric: { Clarity: 3 } }) || '', /Rubric/);
  assert.match(validatePublicAnswers(form, { ...validAnswers, grid: { Other: 'Excellent' } }) || '', /Grid/);
  assert.equal(validatePublicAnswers(form, validAnswers), null);
});

test('rejects malformed free-text and email responses', () => {
  const textForm = { sections: [{ questions: [
    { id: 'email', label: 'Email', type: 'email', required: true },
    { id: 'text', label: 'Text', type: 'short_text', required: true }
  ] }] };
  assert.match(validatePublicAnswers(textForm, { email: 'not-an-email', text: 'ok' }) || '', /Email/);
  assert.match(validatePublicAnswers(textForm, { email: 'person@example.edu', text: 'x'.repeat(10001) }) || '', /Text/);
});


test('on the public form every rating question must be rated, even when the form does not mark it required', () => {
  const optional = { sections: [{ questions: [
    { id: 'r1', label: 'The training was clear.', type: 'rating_scale', required: false, scaleMin: 1, scaleMax: 5 },
    { id: 'r2', label: 'The materials were useful.', type: 'rating_scale', required: false, scaleMin: 1, scaleMax: 5 },
    { id: 'c', label: 'Comments', type: 'long_text', required: false }
  ] }] };
  assert.match(validatePublicAnswers(optional, { r1: 5 }, { requireRatings: true }) || '', /materials were useful/);
  assert.match(validatePublicAnswers(optional, {}, { requireRatings: true }) || '', /A response is required/);
  assert.equal(validatePublicAnswers(optional, { r1: 5, r2: 3 }, { requireRatings: true }), null, 'comments stay optional');
  // The paper-scan and Word-import path does not pass the rule: a respondent may leave a row blank on paper.
  assert.equal(validatePublicAnswers(optional, { r1: 5 }), null);
});
