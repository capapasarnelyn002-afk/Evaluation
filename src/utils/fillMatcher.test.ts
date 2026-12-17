import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { entriesFromXml, readFilledDocx } from './filledDocx';
import { extractAnswers, surveyQuestions, formQuestions, documentTitles } from './fillMatcher';
import { bestTitleMatch, titleScore } from './titleMatch';
import type { EvaluationForm, Survey } from '../types';

(globalThis as any).DOMParser = XmlDomParser;

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const box = (checked: boolean) => `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${checked ? 1 : 0}"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>${checked ? '☒' : '☐'}</w:t></w:r></w:sdtContent></w:sdt>`;
const pBoxes = (items: Array<[boolean, string]>) => `<w:p>${items.map(([c, t]) => `${box(c)}<w:r><w:t xml:space="preserve"> ${t} </w:t></w:r>`).join('')}</w:p>`;
const row = (cells: string[]) => `<w:tr>${cells.map(c => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`;
const doc = (body: string) => `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`;

const survey = {
  id: 's1', title: 'Livelihood Training Needs Assessment', description: '', status: 'published', isAnonymous: true, targetAudience: '', startDate: '', endDate: '', createdAt: '',
  questions: [
    { id: 'q1', title: 'What is your sex?', type: 'single_choice', required: true, options: ['Male', 'Female'] },
    { id: 'q2', title: 'Which skills do you want to learn?', type: 'multiple_choice', required: false, options: ['Baking', 'Welding', 'Sewing'] },
    { id: 'q3', title: 'How important is livelihood training to you?', type: 'rating_scale', required: true },
    { id: 'q4', title: 'What other topics do you suggest?', type: 'text', required: false }
  ]
} as Survey;

test('reads Word check-box controls, a pasted tick, text and a rating from a filled survey', () => {
  const entries = entriesFromXml(doc(
    p('LIVELIHOOD TRAINING NEEDS ASSESSMENT SURVEY') +
    p('1. What is your sex?') + pBoxes([[true, 'Male'], [false, 'Female']]) +
    p('2. Which skills do you want to learn?') + p('☑ Baking') + p('☐ Welding') + p('[x] Sewing') +
    p('3. How important is livelihood training to you?') + pBoxes([[false, '1'], [false, '2'], [false, '3'], [true, '4'], [false, '5']]) +
    p('4. What other topics do you suggest?') + p('Mushroom growing and feed making')
  ));
  const result = extractAnswers(entries, surveyQuestions(survey));
  assert.deepEqual(result.map(item => item.status), ['filled', 'filled', 'filled', 'filled']);
  assert.equal(result[0].value, 'Male');
  assert.deepEqual(result[1].value, ['Baking', 'Sewing']);
  assert.equal(result[2].value, 4);
  assert.equal(result[3].value, 'Mushroom growing and feed making');
});

test('an unanswered question is blank, a double mark is unclear, a missing question is not found', () => {
  const entries = entriesFromXml(doc(
    p('1. What is your sex?') + pBoxes([[true, 'Male'], [true, 'Female']]) +
    p('2. Which skills do you want to learn?') + p('☐ Baking') + p('☐ Welding') +
    p('3. How important is livelihood training to you?') + pBoxes([[false, '1'], [false, '2']])
  ));
  const result = extractAnswers(entries, surveyQuestions(survey));
  assert.deepEqual(result.map(item => item.status), ['unclear', 'blank', 'blank', 'not_found']);
});

test('a rating table row with an X under a numbered column gives that number', () => {
  const form = { id: 'f', title: 'Extension Activity Evaluation Form', sections: [{ id: 's', title: 'A', questions: [
    { id: 'a', label: 'The training was clear and easy to understand.', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
    { id: 'b', label: 'The venue was comfortable.', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
    { id: 'c', label: 'Previous experience', type: 'single_choice', required: false, options: ['None', 'Some', 'Extensive'] }
  ] }] } as unknown as EvaluationForm;
  const entries = entriesFromXml(doc(
    '<w:tbl>' + row(['Criteria', '1 Poor', '2 Fair', '3 Good', '4 Very Good', '5 Outstanding']) +
    row(['1. The training was clear and easy to understand.', '', '', '', '', 'X']) +
    row(['2. The venue was comfortable.', '', '', '✓', '', '']) + '</w:tbl>' +
    p('Previous experience: ☐ None ☒ Some ☐ Extensive')
  ));
  const result = extractAnswers(entries, formQuestions(form));
  assert.equal(result[0].value, 5);
  assert.equal(result[1].value, 3);
  assert.equal(result[2].value, 'Some');
});

test('Wingdings check box symbols are read as ticked or empty', () => {
  const sym = (code: string) => `<w:r><w:sym w:font="Wingdings" w:char="${code}"/></w:r>`;
  const entries = entriesFromXml(doc(`<w:p>${sym('F0FE')}<w:r><w:t> Yes </w:t></w:r>${sym('F0A8')}<w:r><w:t> No </w:t></w:r></w:p>`));
  assert.equal(entries[0].text, '☒ Yes ☐ No');
});

test('the title of the document is matched to the right survey, and a vague title is refused', () => {
  const other = { ...survey, id: 's2', title: 'Fishing Community Needs Assessment' } as Survey;
  const titles = documentTitles(entriesFromXml(doc(p('SLSU Hinunangan') + p('Livelihood Training Needs Assessment Survey'))), 'filled 3.docx');
  const match = bestTitleMatch(titles, [other, survey], item => item.title);
  assert.equal(match?.item.id, 's1');
  assert.equal(bestTitleMatch(['Questionnaire'], [other, survey], item => item.title), null);
  assert.ok(titleScore('Extension Activity Evaluation Form', 'Extension Activity Evaluation') > 0.9);
});

test('readFilledDocx opens a real .docx zip', async () => {
  const zip = new JSZip();
  zip.file('word/document.xml', doc(p('Hello') + p('World')));
  const entries = await readFilledDocx(await zip.generateAsync({ type: 'arraybuffer' }));
  assert.deepEqual(entries.map(entry => entry.text), ['Hello', 'World']);
  await assert.rejects(readFilledDocx(await new JSZip().file('x.txt', 'x').generateAsync({ type: 'arraybuffer' })), /not a Word/);
});
