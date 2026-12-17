import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { entriesFromXml, readFilledDocx } from './filledDocx';
import { extractAnswers, surveyQuestions, formQuestions, documentTitles, summarize, extractFromDocument } from './fillMatcher';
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

const ratingForm = (labels: string[]) => ({ id: 'f', title: 'Extension Activity Evaluation Form', sections: [{ id: 's', title: 'A', questions: labels.map((label, index) => ({ id: `r${index}`, label, type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 })) }] } as unknown as EvaluationForm);

test('a questionnaire in Bisaya is read by the position of its rating rows, with the number of each rating', () => {
  const form = ratingForm(['The training was clear and easy to understand.', 'The venue was comfortable.', 'The speaker was well prepared.']);
  const entries = entriesFromXml(doc('<w:tbl>' + row(['Criteria', '1', '2', '3', '4', '5']) +
    row(['I. Kalidad', '', '', '', '', '']) +
    row(['a. Klaro ug sayon masabtan ang pagbansay.', '', '', '', '✓', '']) +
    row(['b. Komportable ang lugar.', '', '✓', '', '', '']) +
    row(['c. Andam ang mamumulong.', '', '', '', '', '√']) + '</w:tbl>'));
  const result = extractAnswers(entries, formQuestions(form));
  assert.deepEqual(result.map(item => item.value), [4, 2, 5]);
  assert.match(result[0].note || '', /position/);
});

test('fields on one line are split, a date is made into year-month-day, and a mark on a blank line ticks the option', () => {
  const form = { id: 'f', title: 'x', sections: [{ id: 's', title: 'A', questions: [
    { id: 'v', label: 'Venue', type: 'short_text', required: false },
    { id: 'd', label: 'Date', type: 'date', required: false },
    { id: 'p', label: 'Previous training experience', type: 'single_choice', required: false, options: ['None', 'Some (1 – 2 trainings)', 'Extensive'] }
  ] }] } as unknown as EvaluationForm;
  const entries = entriesFromXml(doc(p('Venue: Municipal Hall Date: December 10, 2026') + p('Previous training experience:') + p('____ None __X__ Some (1 – 2 trainings) ____ Extensive')));
  const result = extractAnswers(entries, formQuestions(form));
  assert.equal(result[0].value, 'Municipal Hall');
  assert.equal(result[1].value, '2026-12-10');
  assert.equal(result[2].value, 'Some (1 – 2 trainings)');
});

test('the summary counts the ratings and the other answers that were read', () => {
  const questions = [{ id: 'a', label: 'A', kind: 'rating' as const, required: true }, { id: 'b', label: 'B', kind: 'rating' as const, required: true }, { id: 'c', label: 'C', kind: 'text' as const, required: false }];
  const results = [{ questionId: 'a', status: 'filled' as const, value: 5 }, { questionId: 'b', status: 'blank' as const }, { questionId: 'c', status: 'filled' as const, value: 'ok' }];
  assert.deepEqual(summarize(results, questions), { ratingsRead: 1, ratingsTotal: 2, answersRead: 1, answersTotal: 1, meanRating: 5, needsCheck: 0 });
});

test('rows that do not match by text are paired by position between matched neighbours, even if the counts differ', () => {
  const form = ratingForm(['The training was clear and easy to understand.', 'Something reworded here entirely.', 'The venue was comfortable.']);
  const entries = entriesFromXml(doc('<w:tbl>' + row(['Criteria', '1', '2', '3', '4', '5']) +
    row(['a. The training was clear and easy to understand.', '', '', '', '✓', '']) +
    row(['b. Totally different wording', '', '', '✓', '', '']) +
    row(['c. The venue was comfortable.', '✓', '', '', '', '']) +
    row(['d. An extra row', '', '', '', '', '']) + '</w:tbl>'));
  assert.deepEqual(extractAnswers(entries, formQuestions(form)).map(item => item.value), [4, 3, 1]);
});

test('a drawn mark, an unknown symbol and a coloured cell all count as the mark', () => {
  const cell = (inner: string, fill = '') => `<w:tc><w:tcPr>${fill ? `<w:shd w:val="clear" w:fill="${fill}"/>` : ''}</w:tcPr><w:p>${inner}</w:p></w:tc>`;
  const label = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
  const tr = (cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`;
  const form = ratingForm(['One', 'Two', 'Three']);
  const entries = entriesFromXml(doc('<w:tbl>' + row(['Criteria', '1', '2', '3', '4', '5']) +
    tr([label('One'), cell(''), cell(''), cell('<w:r><w:drawing/></w:r>'), cell(''), cell('')]) +
    tr([label('Two'), cell(''), cell('<w:r><w:sym w:font="Wingdings 2" w:char="F050"/></w:r>'), cell(''), cell(''), cell('')]) +
    tr([label('Three'), cell('', 'D9D9D9'), cell(''), cell(''), cell(''), cell('')]).replace('D9D9D9', 'FFFF00').replace(/<w:tc><w:tcPr><\/w:tcPr><w:p><\/w:p><\/w:tc>/g, '<w:tc><w:tcPr><w:shd w:val="clear" w:fill="auto"/></w:tcPr><w:p/></w:tc>') + '</w:tbl>'));
  assert.deepEqual(extractAnswers(entries, formQuestions(form)).map(item => item.value), [3, 2, 1]);
});

test('a file with the English and the Bisaya copy is one respondent: copies are compared and gaps are filled', () => {
  const form = ratingForm(['The training was clear.', 'The venue was comfortable.', 'The speaker was prepared.']);
  const copy = (title: string, labels: string[], marks: number[]) => p('Office of the Extension Services') + p(title) +
    '<w:tbl>' + row(['Criteria', '1', '2', '3', '4', '5']) + labels.map((label, index) => row([label, ...[1, 2, 3, 4, 5].map(n => (marks[index] === n ? '☒' : ''))])).join('') + '</w:tbl>';
  const entries = entriesFromXml(doc(
    copy('EXTENSION ACTIVITY EVALUATION FORM', ['The training was clear.', 'The venue was comfortable.', 'The speaker was prepared.'], [5, 4, 0]) +
    copy('PORMA SA EBALWASYON', ['Klaro ang pagbansay.', 'Komportable ang lugar.', 'Andam ang tigpamaba.'], [5, 3, 4])
  ));
  const reading = extractFromDocument(entries, formQuestions(form));
  assert.equal(reading.copies, 2);
  assert.deepEqual([reading.agree, reading.compared], [1, 2]);
  assert.deepEqual(reading.results.map(item => item.status), ['filled', 'unclear', 'filled']);
  assert.equal(reading.results[2].value, 4);
  assert.match(reading.results[1].note || '', /other copy/);
});
