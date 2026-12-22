import test from 'node:test';
import assert from 'node:assert/strict';
import { sectionsToSurveyQuestions } from './surveyImport';
import { buildDocxEvaluationDraft, DocxBlock } from './evaluationDocx';

test('a Word needs assessment becomes survey questions of the four survey types', () => {
  const blocks: DocxBlock[] = [
    { kind: 'p', text: 'NEEDS ASSESSMENT SURVEY', bold: true },
    { kind: 'p', text: 'Sex: ___Male ___Female Barangay:', bold: false },
    { kind: 'p', text: 'Instructions: Please rate. 1 – Poor, 2 – Fair, 3 – Good, 4 – Very Good, 5 – Excellent', bold: false },
    { kind: 'table', rows: [['ITEMS', '1', '2', '3', '4', '5'], ['I. Current Knowledge', '', '', '', '', ''], ['a. Mushroom growing', '', '', '', '', '']] },
    { kind: 'p', text: '1. What topics do you want to learn?', bold: false },
  ];
  const questions = sectionsToSurveyQuestions(buildDocxEvaluationDraft(blocks, 'x').sections, 't');
  assert.deepEqual(questions.find(q => q.title === 'Sex')?.options, ['Male', 'Female']);
  assert.equal(questions.find(q => q.title === 'Sex')?.type, 'single_choice');
  assert.equal(questions.find(q => q.title === 'Barangay')?.type, 'text');
  const rating = questions.find(q => q.title === 'Mushroom growing');
  assert.equal(rating?.type, 'rating_scale');
  assert.equal(rating?.required, true);
  assert.equal(questions.find(q => q.title === 'What topics do you want to learn?')?.type, 'text');
  assert.equal(new Set(questions.map(q => q.id)).size, questions.length);
});

test('instruction blocks are left out and choices without options become text', () => {
  const questions = sectionsToSurveyQuestions([{ id: 's', title: 'S', questions: [
    { id: 'a', label: 'Read this', type: 'instructions', required: false },
    { id: 'b', label: 'Pick one', type: 'dropdown', required: false, options: ['Only'] },
    { id: 'c', label: 'Agree?', type: 'yes_no', required: true },
  ] } as any], 't');
  assert.deepEqual(questions.map(q => [q.title, q.type]), [['Pick one', 'text'], ['Agree?', 'single_choice']]);
  assert.deepEqual(questions[1].options, ['Yes', 'No']);
});
