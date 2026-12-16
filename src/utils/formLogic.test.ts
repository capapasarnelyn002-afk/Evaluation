import assert from 'node:assert/strict';
import test from 'node:test';
import { dropBrokenLogic, isLogicBroken, ruleMatches, stripHiddenAnswers, validateFormLogic, visibleQuestionIds } from './formLogic.ts';
import type { QuestionLogic } from './formLogic.ts';
import { validatePublicAnswers } from '../../server.ts';

interface TestQuestion { id: string; label: string; type: string; required: boolean; options?: string[]; scaleMin?: number; scaleMax?: number; showIf?: QuestionLogic }
const form = (): { sections: Array<{ id: string; title: string; questions: TestQuestion[] }> } => ({
  sections: [
    { id: 's1', title: 'Main', questions: [
      { id: 'attended', label: 'Did you attend all sessions?', type: 'yes_no', required: true, options: ['Yes', 'No'] },
      { id: 'why', label: 'Why not?', type: 'long_text', required: true, showIf: { questionId: 'attended', operator: 'equals', value: 'No' } },
      { id: 'overall', label: 'Overall rating', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
      { id: 'low', label: 'What went wrong?', type: 'long_text', required: true, showIf: { questionId: 'overall', operator: 'at_most', value: 2 } },
      { id: 'lowdetail', label: 'Anything else about that?', type: 'long_text', required: true, showIf: { questionId: 'low', operator: 'answered' } }
    ] }
  ]
});

test('rules compare choice answers, numbers and presence', () => {
  assert.equal(ruleMatches({ questionId: 'x', operator: 'equals', value: 'No' }, 'No'), true);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'equals', value: 'No' }, 'Yes'), false);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'not_equals', value: 'No' }, undefined), true);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'equals', value: 'B' }, ['A', 'B']), true);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'at_least', value: 4 }, 5), true);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'at_least', value: 4 }, undefined), false);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'at_most', value: 2 }, 3), false);
  assert.equal(ruleMatches({ questionId: 'x', operator: 'answered' }, ''), false);
});

test('a question is shown only when its rule matches, and hiding cascades to dependents', () => {
  const f = form();
  assert.deepEqual([...visibleQuestionIds(f.sections, {})].sort(), ['attended', 'overall']);
  assert.ok(visibleQuestionIds(f.sections, { attended: 'No' }).has('why'));
  assert.ok(!visibleQuestionIds(f.sections, { attended: 'Yes' }).has('why'));
  const lowShown = visibleQuestionIds(f.sections, { overall: 1, low: 'late start' });
  assert.ok(lowShown.has('low') && lowShown.has('lowdetail'));
  // lowdetail depends on low; if low is hidden, lowdetail is hidden even though low still holds an old answer
  assert.ok(!visibleQuestionIds(f.sections, { overall: 5, low: 'old answer' }).has('lowdetail'));
});

test('hidden answers are removed before saving', () => {
  const f = form();
  const clean = stripHiddenAnswers(f.sections, { attended: 'Yes', why: 'stale text', overall: 5, low: 'stale' });
  assert.deepEqual(clean, { attended: 'Yes', overall: 5 });
});

test('server: hidden required questions are not required, shown ones are', () => {
  const f = form();
  assert.equal(validatePublicAnswers(f as never, { attended: 'Yes', overall: 5 }), null);
  assert.match(String(validatePublicAnswers(f as never, { attended: 'No', overall: 5 })), /Why not/);
  assert.equal(validatePublicAnswers(f as never, { attended: 'No', why: 'Sick', overall: 5 }), null);
  assert.match(String(validatePublicAnswers(f as never, { attended: 'Yes', overall: 1 })), /What went wrong/);
  assert.equal(validatePublicAnswers(f as never, { attended: 'Yes', overall: 1, low: 'Late', lowdetail: 'Started 1 hour late' }), null);
});

test('builder rules must point at an earlier question and an existing option', () => {
  assert.equal(validateFormLogic(form().sections), null);
  const later = form(); later.sections[0].questions.reverse();
  assert.match(String(validateFormLogic(later.sections)), /before it/);
  const missingOption = form(); (missingOption.sections[0].questions[1].showIf as { value: string }).value = 'Maybe';
  assert.match(String(validateFormLogic(missingOption.sections)), /no longer exists/);
  const noValue = form(); delete (noValue.sections[0].questions[3].showIf as { value?: number }).value;
  assert.match(String(validateFormLogic(noValue.sections)), /needs a value/);
});

test('broken rules are detected and dropped, working ones are kept', () => {
  const f = form();
  f.sections[0].questions = f.sections[0].questions.filter(question => question.id !== 'attended');
  assert.equal(isLogicBroken(f.sections, 'why'), true);
  const cleaned = dropBrokenLogic(f.sections);
  assert.equal(cleaned[0].questions.find(question => question.id === 'why')!.showIf, undefined);
  assert.ok(cleaned[0].questions.find(question => question.id === 'low')!.showIf);
});

test('scanner review does not flag a required question that the logic hides', async () => {
  const { reviewFlags, missingRequiredText } = await import('../omr/answers.ts');
  const { buildTemplate } = await import('../omr/template.ts');
  const f = { id: 'f1', title: 'T', status: 'published', sections: [{ id: 's', title: 'S', questions: [
    { id: 'attended', label: 'Attended?', type: 'yes_no', required: true, options: ['Yes', 'No'] },
    { id: 'why', label: 'Why not?', type: 'single_choice', required: true, options: ['Sick', 'Busy'], showIf: { questionId: 'attended', operator: 'equals', value: 'No' } },
    { id: 'note', label: 'Explain', type: 'long_text', required: true, showIf: { questionId: 'attended', operator: 'equals', value: 'No' } }
  ] }] } as never;
  const template = buildTemplate(f);
  const attendedKey = template.items.find(item => item.questionId === 'attended')!.key;
  const yesIndex = template.items.find(item => item.questionId === 'attended')!.options!.findIndex(option => String(option.value) === 'Yes');
  const noIndex = template.items.find(item => item.questionId === 'attended')!.options!.findIndex(option => String(option.value) === 'No');
  const readings = {} as never;
  const yes = { choices: { [attendedKey]: [yesIndex] }, texts: {} } as never;
  const no = { choices: { [attendedKey]: [noIndex] }, texts: {} } as never;
  assert.equal((reviewFlags(f, template, readings, yes, [1]) as Array<{ reason: string }>).filter(flag => flag.reason === 'required_blank').length, 0);
  assert.deepEqual(missingRequiredText(f, template, yes), []);
  assert.equal(missingRequiredText(f, template, no).length, 1);
});
