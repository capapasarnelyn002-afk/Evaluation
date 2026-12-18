import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDocxEvaluationDraft, DocxBlock } from './evaluationDocx';

const blocks: DocxBlock[] = [
  { kind: 'p', text: 'EXTENSION ACTIVITY EVALUATION FORM', bold: true },
  { kind: 'p', text: 'Name of Participant (Optional):', bold: false },
  { kind: 'p', text: 'Venue: Duration: Date:', bold: false },
  { kind: 'p', text: 'Age: Sex: ___Male ___Female Occupation:', bold: false },
  { kind: 'p', text: 'Previous training experience in this area:', bold: false },
  { kind: 'p', text: '____ None ______ Some (1 – 2 trainings) ______ Extensive (more than 2 trainings)', bold: false },
  { kind: 'p', text: 'Instructions: Please rate. 1 – Unsatisfactory (Poor), 2 – Fair, 3 – Satisfactory, 4 – Very Satisfactory, 5 – Outstanding', bold: false },
  { kind: 'table', rows: [['CRITERIA', '1', '2', '3', '4', '5'], ['I. Quality and Relevance', '', '', '', '', ''], ['a. The training was clear.', '', '', '', '', ''], ['V. Resource Speakers (Pls. indicate the Name)', '', '', '', '', ''], ['A Resource Speaker 1:', '', '', '', '', ''], ['A.1. Was well prepared.', '', '', '', '', '']] },
  { kind: 'p', text: '1. What do you intend to do after the training?', bold: false },
  { kind: 'p', text: '2. Any other comments or suggestions:', bold: false },
];

test('Word evaluation form becomes fields, rating rows and open questions', () => {
  const draft = buildDocxEvaluationDraft(blocks, 'x');
  assert.equal(draft.title, 'Extension Activity Evaluation Form');
  assert.deepEqual(draft.errors, []);
  const all = draft.sections.flatMap(section => section.questions);
  assert.ok(all.some(q => q.label === 'Venue' && q.type === 'short_text'));
  assert.ok(all.some(q => q.label === 'Date' && q.type === 'date'));
  const sex = all.find(q => q.label === 'Sex');
  assert.deepEqual(sex?.options, ['Male', 'Female']);
  assert.ok(all.some(q => q.label === 'Occupation'));
  assert.equal(all.find(q => q.label.startsWith('Previous training'))?.options?.length, 3);
  const rating = all.find(q => q.label === 'The training was clear.');
  assert.equal(rating?.type, 'rating_scale');
  assert.equal(rating?.required, true, 'ratings must be answered');
  assert.equal(all.find(q => q.label === 'Resource Speaker 1: Was well prepared.')?.required, true);
  assert.equal(rating?.scaleMax, 5);
  assert.equal(rating?.scaleMinLabel, 'Unsatisfactory (Poor)');
  assert.equal(rating?.scaleMaxLabel, 'Outstanding');
  assert.ok(all.some(q => q.label === 'Resource Speaker 1: Was well prepared.'));
  assert.equal(all.filter(q => q.type === 'long_text').length, 2);
  assert.ok(all.some(q => q.label === 'Any other comments or suggestions'));
  assert.equal(new Set(all.map(q => q.id)).size, all.length);
});
