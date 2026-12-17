import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationForm } from '../types';
import { buildTemplate } from './template.ts';
import { buildApiAnswers, emptyAnswers, missingRequiredText, reviewFlags } from './answers.ts';
import type { ItemReading } from './engine.ts';

const form = { id: 'f', title: 'T', sections: [{ id: 's', title: 'S', questions: [
  { id: 'rate', label: 'Rate', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
  { id: 'role', label: 'Role', type: 'single_choice', required: true, options: ['Farmer', 'Student'] },
  { id: 'multi', label: 'Topics', type: 'multiple_choice', required: false, options: ['A', 'B', 'C'] },
  { id: 'yn', label: 'Again?', type: 'yes_no', required: false },
  { id: 'rub', label: 'Rubric', type: 'rubric_table', required: false, scaleMin: 1, scaleMax: 4, criteria: ['Knowledge', 'Clarity'] },
  { id: 'who', label: 'Barangay', type: 'short_text', required: true }
] }] } as unknown as EvaluationForm;
const template = buildTemplate(form);

test('reviewer choices become the exact answer shapes the API validates', () => {
  const sheet = emptyAnswers();
  sheet.choices = { rate: [3], role: [1], multi: [0, 2], yn: [1], 'rub::0': [3], 'rub::1': [0] };
  sheet.texts = { who: ' Hinunangan ' };
  assert.deepEqual(buildApiAnswers(form, template, sheet), { rate: 4, role: 'Student', multi: ['A', 'C'], yn: 'No', rub: { Knowledge: 4, Clarity: 1 }, who: 'Hinunangan' });
});

test('unanswered questions are left out instead of guessed', () => {
  assert.deepEqual(buildApiAnswers(form, template, emptyAnswers()), {});
});

const reading = (status: ItemReading['status'], confidence: number, selected: number[] = []): ItemReading => ({ status, confidence, selected, ratios: [] });

test('multiple, uncertain, low-confidence and required-blank answers are flagged', () => {
  const readings = { rate: reading('multiple', 0.2, [1, 2]), role: reading('blank', 0.85), multi: reading('uncertain', 0.3), yn: reading('marked', 0.6, [0]) };
  const sheet = emptyAnswers();
  const flags = reviewFlags(form, template, readings, sheet, Array.from({ length: template.pages }, (_, index) => index + 1));
  const byKey = Object.fromEntries(flags.map(flag => [flag.key, flag.reason]));
  assert.equal(byKey.rate, 'multiple');
  assert.equal(byKey.role, 'required_blank');
  assert.equal(byKey.multi, 'uncertain');
  assert.equal(byKey.yn, 'low_confidence');
});

test('a clean sheet has no flags, and a missing page is flagged', () => {
  const readings = { rate: reading('marked', 1, [2]), role: reading('marked', 1, [0]), multi: reading('blank', 0.85), yn: reading('blank', 0.85) };
  const sheet = { choices: { rate: [2], role: [0] }, texts: {}, consent: true };
  for (const layout of [1, 2]) {
    const own = buildTemplate(form, layout);
    const everyPage = Array.from({ length: own.pages }, (_, index) => index + 1);
    assert.deepEqual(reviewFlags(form, own, readings, sheet, everyPage), [], `layout ${layout}`);
    assert.equal(reviewFlags(form, own, readings, sheet, []).length, own.pages, `layout ${layout}`);
  }
});

test('required handwritten answers must be typed in', () => {
  assert.deepEqual(missingRequiredText(form, template, emptyAnswers()), ['Barangay']);
  assert.deepEqual(missingRequiredText(form, template, { ...emptyAnswers(), texts: { who: 'x' } }), []);
});
