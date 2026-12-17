/**
 * Finds the answers of a filled-in questionnaire (entries from filledDocx) for the questions of a survey or evaluation form.
 * Nothing is guessed: an answer that cannot be found is reported as blank or not found, and the person checks every result.
 */
import type { EvaluationForm, FormQuestion, Survey } from '../types';
import { CHECKED, UNCHECKED, type FilledEntry } from './filledDocx';
import { titleScore, titleTokens } from './titleMatch';

export type FillKind = 'rating' | 'single' | 'multiple' | 'text' | 'number';
export interface FillQuestion {
  id: string;
  label: string;
  kind: FillKind;
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
}
export type FillValue = string | number | string[];
export interface FillResult {
  questionId: string;
  status: 'filled' | 'blank' | 'not_found' | 'unclear';
  value?: FillValue;
  note?: string;
}

const RATING_TYPES = ['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'];

export const surveyQuestions = (survey: Survey): FillQuestion[] =>
  survey.questions.map(question => ({
    id: question.id,
    label: question.title,
    required: question.required,
    kind: question.type === 'rating_scale' ? 'rating' : question.type === 'single_choice' ? 'single' : question.type === 'multiple_choice' ? 'multiple' : 'text',
    options: question.options,
    min: 1,
    max: 5
  }));

export const formQuestions = (form: EvaluationForm): FillQuestion[] => {
  const out: FillQuestion[] = [];
  for (const section of form.sections || []) {
    for (const question of section.questions as FormQuestion[]) {
      const base = { id: question.id, label: question.label, required: question.required, options: question.options };
      if (RATING_TYPES.includes(question.type)) out.push({ ...base, kind: 'rating', min: question.scaleMin ?? 1, max: question.scaleMax ?? 5 });
      else if (question.type === 'single_choice' || question.type === 'dropdown') out.push({ ...base, kind: 'single' });
      else if (question.type === 'yes_no') out.push({ ...base, kind: 'single', options: ['Yes', 'No'] });
      else if (question.type === 'multiple_choice') out.push({ ...base, kind: 'multiple' });
      else if (question.type === 'short_text' || question.type === 'paragraph') out.push({ ...base, kind: 'text' });
      else if ((question.type as string) === 'number') out.push({ ...base, kind: 'number' });
    }
  }
  return out;
};

const norm = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stripNumber = (value: string) => value.replace(/^\s*(?:q(?:uestion)?\s*)?\d{1,3}\s*[.):\-]\s*/i, '').replace(/^\s*[a-z]\s*[.)]\s+/i, '');
const MARK = new RegExp(`[${CHECKED}${UNCHECKED}]`);
const stripBoxes = (value: string) => value.replace(new RegExp(`[${CHECKED}${UNCHECKED}]`, 'g'), ' ').replace(/\s+/g, ' ').trim();
const PLACEHOLDER = /^[\s_.\-–—…·*]*$/;

/** The question text of an entry, without numbering, blanks or marks. */
const questionTextOf = (entry: FilledEntry) => stripBoxes(stripNumber((entry.cells ? entry.cells.find(Boolean) || entry.text : entry.text).split(/\s*:\s*(?=\S)/)[0]));

const similarity = (entry: FilledEntry, label: string): number => {
  const text = questionTextOf(entry);
  const own = norm(label);
  if (!own) return 0;
  const full = norm(stripBoxes(stripNumber(entry.cells ? entry.cells.find(Boolean) || '' : entry.text)));
  if (full === own || text && norm(text) === own) return 1;
  if (full.startsWith(own) || own.startsWith(full) && full.length >= 12) return 0.95;
  return titleTokens(text).length ? titleScore(text, label) : 0;
};

const isMarkedCell = (value: string) => /^(?:[xX✓✔●◉■]|☒|\/|\\)$/.test(value.trim());
const optionMatch = (text: string, option: string) => {
  const a = norm(text), b = norm(option);
  return !!a && !!b && (a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `) && a.length >= 3);
};

/** Pairs every box in the text with the words after it, up to the next box. */
const boxedChoices = (text: string): Array<{ checked: boolean; label: string }> => {
  const parts = text.split(new RegExp(`([${CHECKED}${UNCHECKED}])`));
  const out: Array<{ checked: boolean; label: string }> = [];
  for (let index = 1; index < parts.length; index += 2) {
    out.push({ checked: parts[index] === CHECKED, label: (parts[index + 1] || '').replace(/^[\s:.\-–—]+|[\s|]+$/g, '').trim() });
  }
  return out;
};

const ratingFromLabel = (label: string, min: number, max: number): number | undefined => {
  const match = /^\s*(\d{1,2})(?!\d)/.exec(label) || /\((\d{1,2})\)/.exec(label);
  if (!match) return undefined;
  const value = Number(match[1]);
  return value >= min && value <= max ? value : undefined;
};

export function extractAnswers(entries: FilledEntry[], questions: FillQuestion[]): FillResult[] {
  // 1. Find where every question starts; questions follow the order of the form.
  const anchors: number[] = [];
  let from = 0;
  for (const question of questions) {
    let found = -1, best = 0;
    for (let index = from; index < entries.length; index++) {
      const score = similarity(entries[index], question.label);
      if (score > best && score >= 0.8) { best = score; found = index; if (score >= 0.95) break; }
    }
    anchors.push(found);
    if (found >= 0) from = found + 1;
  }
  // A header row of the rating table: the nearest earlier row that holds the scale numbers.
  const scaleHeader = (anchor: number) => {
    for (let index = anchor - 1; index >= 0 && index >= anchor - 40; index--) {
      const cells = entries[index].cells;
      if (cells && cells.filter(cell => /^\d{1,2}\b/.test(cell)).length >= 2) return cells;
    }
    return undefined;
  };

  return questions.map((question, position): FillResult => {
    const start = anchors[position];
    if (start < 0) return { questionId: question.id, status: 'not_found', note: 'The question was not found in the document.' };
    let end = entries.length;
    for (let next = position + 1; next < anchors.length; next++) if (anchors[next] >= 0) { end = anchors[next]; break; }
    const range = entries.slice(start, end);
    const anchor = range[0];
    const joined = range.map(entry => entry.text).join(' ');

    if (question.kind === 'rating') {
      const min = question.min ?? 1, max = question.max ?? 5;
      // a) a table row with a mark under a numbered column
      if (anchor.cells) {
        const header = scaleHeader(start);
        if (header) {
          const marked = anchor.cells.map((cell, index) => ({ cell, index })).filter(({ cell, index }) => index > 0 && (isMarkedCell(cell) || (cell.includes(CHECKED))));
          if (marked.length > 1) return { questionId: question.id, status: 'unclear', note: 'More than one rating is marked.' };
          if (marked.length === 1) {
            const value = ratingFromLabel(header[marked[0].index] || '', min, max);
            if (value !== undefined) return { questionId: question.id, status: 'filled', value };
          }
        }
        const typed = anchor.cells.slice(1).filter(cell => /^\d{1,2}$/.test(cell.trim()) && !header);
        if (typed.length === 1 && ratingFromLabel(typed[0], min, max) !== undefined) return { questionId: question.id, status: 'filled', value: Number(typed[0]) };
      }
      // b) boxes followed by the number or its label
      const checked = boxedChoices(joined).filter(choice => choice.checked);
      if (checked.length > 1) return { questionId: question.id, status: 'unclear', note: 'More than one rating is marked.' };
      if (checked.length === 1) {
        const value = ratingFromLabel(checked[0].label, min, max);
        if (value !== undefined) return { questionId: question.id, status: 'filled', value };
      }
      // c) the number written after "Rating:" / "Answer:" / ":" on the question's line
      const written = /(?:rating|score|answer|ans|sagot)\s*[:=\-]\s*(\d{1,2})\b/i.exec(joined) || /:\s*(\d{1,2})\s*$/.exec(anchor.text);
      if (written) {
        const value = Number(written[1]);
        if (value >= min && value <= max) return { questionId: question.id, status: 'filled', value };
      }
      return { questionId: question.id, status: 'blank' };
    }

    if (question.kind === 'single' || question.kind === 'multiple') {
      const options = question.options || [];
      const checked = boxedChoices(joined).filter(choice => choice.checked);
      const picked: string[] = [];
      for (const choice of checked) {
        const option = options.find(candidate => optionMatch(choice.label, candidate));
        if (option && !picked.includes(option)) picked.push(option);
      }
      // a table row marks an option column header (e.g. | Male | Female |) by an X under it
      if (!picked.length && anchor.cells) {
        const header = [...entries.slice(Math.max(0, start - 3), start)].reverse().find(entry => entry.cells && options.some(option => entry.cells!.some(cell => optionMatch(cell, option))));
        if (header?.cells) {
          anchor.cells.forEach((cell, index) => {
            const option = options.find(candidate => optionMatch(header.cells![index] || '', candidate));
            if (option && index > 0 && (isMarkedCell(cell) || cell.includes(CHECKED)) && !picked.includes(option)) picked.push(option);
          });
        }
      }
      if (!picked.length) {
        if (checked.length) return { questionId: question.id, status: 'unclear', note: `Marked "${checked.map(choice => choice.label).join('", "')}", which is not an option of this question.` };
        // an answer typed after the question, e.g. "Sex: Female"
        const typed = anchor.text.includes(':') ? anchor.text.split(':').slice(1).join(':').trim() : '';
        const option = typed ? options.find(candidate => optionMatch(typed, candidate)) : undefined;
        if (option) return { questionId: question.id, status: 'filled', value: question.kind === 'multiple' ? [option] : option };
        return { questionId: question.id, status: 'blank' };
      }
      if (question.kind === 'single') {
        return picked.length > 1 ? { questionId: question.id, status: 'unclear', note: 'More than one option is marked.' } : { questionId: question.id, status: 'filled', value: picked[0] };
      }
      return { questionId: question.id, status: 'filled', value: picked };
    }

    // text and number: what follows the question (after a colon on the same line, or the next lines)
    const afterColon = anchor.cells ? '' : anchor.text.includes(':') ? anchor.text.split(':').slice(1).join(':').trim() : '';
    const lines = [afterColon, ...range.slice(1).map(entry => (entry.cells ? entry.cells.slice(anchor.cells ? 1 : 0).join(' ') : entry.text))]
      .map(line => stripBoxes(line).replace(/^(?:answer|ans|sagot|response)\s*[:\-]\s*/i, '').trim())
      .filter(line => line && !PLACEHOLDER.test(line) && !MARK.test(line));
    const answer = lines.join('\n').replace(/\s*_{2,}\s*/g, ' ').trim();
    if (!answer) return { questionId: question.id, status: 'blank' };
    if (question.kind === 'number') {
      const value = Number(answer.replace(/,/g, ''));
      return Number.isFinite(value) ? { questionId: question.id, status: 'filled', value } : { questionId: question.id, status: 'unclear', value: answer, note: 'A number was expected.' };
    }
    return { questionId: question.id, status: 'filled', value: answer };
  });
}

/** The title of the document: the first lines that look like a title, plus the file name. */
export const documentTitles = (entries: FilledEntry[], fileName: string): string[] => {
  const heads = entries.slice(0, 8).filter(entry => !entry.cells && entry.text.length >= 6 && entry.text.length <= 160).map(entry => entry.text);
  return [...heads, fileName.replace(/\.docx?$/i, '')];
};
