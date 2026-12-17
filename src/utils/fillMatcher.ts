/**
 * Finds the answers of a filled-in questionnaire (entries from filledDocx) for the questions of a survey or evaluation form.
 * Nothing is guessed: an answer that cannot be found is reported as blank or not found, and the person checks every result.
 */
import type { EvaluationForm, FormQuestion, Survey } from '../types';
import { CHECKED, UNCHECKED, type FilledEntry } from './filledDocx';
import { titleScore, titleTokens } from './titleMatch';

export type FillKind = 'rating' | 'single' | 'multiple' | 'text' | 'number' | 'date' | 'time' | 'email';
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
      else if (['short_text', 'paragraph', 'long_text'].includes(question.type)) out.push({ ...base, kind: 'text' });
      else if (['date', 'time', 'email'].includes(question.type)) out.push({ ...base, kind: question.type as FillKind });
      else if ((question.type as string) === 'number') out.push({ ...base, kind: 'number' });
    }
  }
  return out;
};

const norm = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stripNumber = (value: string) => value
  .replace(/^\s*(?:q(?:uestion)?\s*)?\d{1,3}\s*[.):\-]\s*/i, '')
  .replace(/^\s*[A-Za-z]\.\d{1,2}[.)]?\s*/, '')
  .replace(/^\s*(?:[ivxlc]+|[a-z])\s*[.)]\s+/i, '');
/** "Resource Speaker 2: Was well prepared" is compared without the speaker prefix; the order of the questions tells the speakers apart. */
const bareLabel = (label: string) => label.replace(/^\s*[^:]{0,40}\bspeaker\s*\d+\s*:\s*/i, '');
const MARK = new RegExp(`[${CHECKED}${UNCHECKED}]`);
const stripBoxes = (value: string) => value.replace(new RegExp(`[${CHECKED}${UNCHECKED}]`, 'g'), ' ').replace(/\s+/g, ' ').trim();
const PLACEHOLDER = /^[\s_.\-–—…·*]*$/;

/** The question text of an entry, without numbering, blanks or marks. */
const questionTextOf = (entry: FilledEntry) => stripBoxes(stripNumber((entry.cells ? entry.cells.find(Boolean) || entry.text : entry.text).split(/\s*:\s*(?=\S)/)[0]));

const similarity = (entry: FilledEntry, label: string): number => {
  const text = questionTextOf(entry);
  label = bareLabel(label);
  const own = norm(label);
  if (!own) return 0;
  const full = norm(stripBoxes(stripNumber(entry.cells ? entry.cells.find(Boolean) || '' : entry.text)));
  if (full === own || text && norm(text) === own) return 1;
  if (full.startsWith(own) || own.startsWith(full) && full.length >= 12) return 0.95;
  return titleTokens(text).length ? titleScore(text, label) : 0;
};

const isMarkedCell = (value: string) => { const text = value.trim(); return !!text && (text.includes(CHECKED) || (text.length <= 3 && !/^\d+$/.test(text) && /[^\s\w]|^[xX]$/.test(text))); };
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

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Venue: Hall Duration: 2 days Date: 5 Dec" on one line becomes three entries, one per labelled field. */
function splitLabelledLines(entries: FilledEntry[], questions: FillQuestion[]): FilledEntry[] {
  const patterns = questions
    .filter(question => question.kind !== 'rating' && question.kind !== 'multiple')
    .map(question => bareLabel(question.label).replace(/[\s:]+$/, '').trim())
    .filter(label => label.length >= 2 && label.length <= 80)
    .map(label => new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(label).replace(/\s+/g, '\\s+')}\\s*:`, 'gi'));
  const out: FilledEntry[] = [];
  for (const entry of entries) {
    if (entry.cells) { out.push(entry); continue; }
    const starts = new Set<number>();
    for (const pattern of patterns) { pattern.lastIndex = 0; const match = pattern.exec(entry.text); if (match) starts.add(match.index); }
    const cuts = [...starts].sort((a, b) => a - b);
    if (cuts.length < 2) { out.push(entry); continue; }
    if (cuts[0] > 0) cuts.unshift(0);
    cuts.forEach((cut, index) => { const text = entry.text.slice(cut, cuts[index + 1] ?? entry.text.length).trim(); if (text) out.push({ text }); });
  }
  return out;
}

const isHeadingRow = (cells: string[]) => {
  const label = cells[0] || '';
  if (/^[A-Za-z]\.\d/.test(label)) return false;
  if (cells.slice(1).some(cell => cell.trim())) return false;
  return /^[IVXLC]+[.)]\s/.test(label) || /:\s*$/.test(label) || label.trim().split(/\s+/).length <= 4;
};

/** The table rows that hold a rating each (rows under a header of numbered columns), in order. */
function ratingRowIndexes(entries: FilledEntry[]): number[] {
  const rows: number[] = [];
  let underHeader = false;
  entries.forEach((entry, index) => {
    const cells = entry.cells;
    if (!cells) return;
    if (cells.filter(cell => /^\d{1,2}\b/.test(cell)).length >= 2) { underHeader = true; return; }
    if (underHeader && cells.length >= 3 && cells[0] && !isHeadingRow(cells)) rows.push(index);
  });
  return rows;
}

export function extractAnswers(allEntries: FilledEntry[], questions: FillQuestion[]): FillResult[] {
  const entries = splitLabelledLines(allEntries, questions);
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
  // The same questionnaire in another language (for example Bisaya) has other words but the same rows:
  // when the number of rating rows equals the number of rating questions, they are paired by position.
  const positional = new Set<number>();
  const ratingIds = questions.map((question, position) => ({ question, position })).filter(item => item.question.kind === 'rating');
  const rows = ratingRowIndexes(entries);
  if (ratingIds.length) {
    if (rows.length === ratingIds.length) {
      ratingIds.forEach((item, order) => {
        if (anchors[item.position] < 0) { anchors[item.position] = rows[order]; positional.add(item.position); }
      });
    } else {
      // The counts differ: pair the unmatched questions with the unused rows between two matched neighbours.
      let order = 0;
      while (order < ratingIds.length) {
        if (anchors[ratingIds[order].position] >= 0) { order++; continue; }
        let last = order;
        while (last + 1 < ratingIds.length && anchors[ratingIds[last + 1].position] < 0) last++;
        const before = order > 0 ? anchors[ratingIds[order - 1].position] : -1;
        const after = last + 1 < ratingIds.length ? anchors[ratingIds[last + 1].position] : entries.length;
        const free = rows.filter(row => row > before && row < after);
        if (free.length === last - order + 1) for (let k = order; k <= last; k++) { anchors[ratingIds[k].position] = free[k - order]; positional.add(ratingIds[k].position); }
        order = last + 1;
      }
    }
  }
  // A header row of the rating table: the nearest earlier row that holds the scale numbers.
  const scaleHeader = (anchor: number) => {
    for (let index = anchor - 1; index >= 0 && index >= anchor - 40; index--) {
      const cells = entries[index].cells;
      if (cells && cells.filter(cell => /^\d{1,2}\b/.test(cell)).length >= 2) return cells;
    }
    return undefined;
  };

  const results = questions.map((question, position): FillResult => {
    const start = anchors[position];
    if (start < 0) return { questionId: question.id, status: 'not_found', note: 'The question was not found in the document.' };
    let end = entries.length;
    for (let next = position + 1; next < anchors.length; next++) if (anchors[next] > start) { end = anchors[next]; break; }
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
    const afterColon = (() => {
      if (anchor.cells) return '';
      const label = bareLabel(question.label).replace(/[\s:]+$/, '').trim();
      const at = anchor.text.toLowerCase().indexOf(label.toLowerCase());
      if (at >= 0 && label.length >= 2) return anchor.text.slice(at + label.length).replace(/^[\s:\-–—]+/, '').trim();
      return anchor.text.includes(':') ? anchor.text.split(':').slice(1).join(':').trim() : '';
    })();
    const lines = [afterColon, ...range.slice(1).map(entry => (entry.cells ? entry.cells.slice(anchor.cells ? 1 : 0).join(' ') : entry.text))]
      .map(line => stripBoxes(line).replace(/^(?:answer|ans|sagot|response)\s*[:\-]\s*/i, '').trim())
      .filter(line => line && !PLACEHOLDER.test(line) && !MARK.test(line));
    const answer = lines.join('\n').replace(/\s*_{2,}\s*/g, ' ').trim();
    if (!answer) return { questionId: question.id, status: 'blank' };
    if (question.kind === 'number') {
      const value = Number(answer.replace(/,/g, ''));
      return Number.isFinite(value) ? { questionId: question.id, status: 'filled', value } : { questionId: question.id, status: 'unclear', value: answer, note: 'A number was expected.' };
    }
    if (question.kind === 'date') {
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.test(answer) ? answer : (() => { const date = new Date(answer); return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; })();
      return iso ? { questionId: question.id, status: 'filled', value: iso } : { questionId: question.id, status: 'unclear', value: answer, note: 'Write the date as year-month-day (2026-12-10).' };
    }
    if (question.kind === 'time') {
      const match = /^(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?$/i.exec(answer.trim());
      const hour = match ? (Number(match[1]) % 12) + (match[3]?.toLowerCase().startsWith('p') ? 12 : match[3] ? 0 : Number(match[1]) - (Number(match[1]) % 12)) : -1;
      return match && hour >= 0 && hour < 24 ? { questionId: question.id, status: 'filled', value: `${String(hour).padStart(2, '0')}:${match[2]}` } : { questionId: question.id, status: 'unclear', value: answer, note: 'Write the time as hour:minute (14:30).' };
    }
    if (question.kind === 'email') {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer) ? { questionId: question.id, status: 'filled', value: answer } : { questionId: question.id, status: 'unclear', value: answer, note: 'This is not an email address.' };
    }
    return { questionId: question.id, status: 'filled', value: answer };
  });
  return results.map((result, position) => positional.has(position) && result.status === 'filled' ? { ...result, note: 'Found by its row position' } : result);
}

/** A file can hold the same questionnaire twice (for example the English and the Bisaya page): the second copy starts with the same first line. */
export function splitCopies(entries: FilledEntry[]): FilledEntry[][] {
  const key = (entry: FilledEntry) => norm(stripBoxes(entry.text));
  const first = entries.findIndex(entry => !entry.cells && key(entry).length >= 6);
  if (first < 0) return [entries];
  const starts = [first];
  for (let index = first + 5; index < entries.length; index++) {
    if (!entries[index].cells && key(entries[index]) === key(entries[first]) && index - starts[starts.length - 1] >= 5) starts.push(index);
  }
  if (starts.length < 2) return [entries];
  return starts.map((start, order) => entries.slice(order === 0 ? 0 : start, starts[order + 1] ?? entries.length));
}

export interface DocumentReading {
  results: FillResult[];
  /** How many copies of the questionnaire the file holds. */
  copies: number;
  /** Ratings and choices that the copies were compared on, and how many of them agree. */
  compared: number;
  agree: number;
}

const sameValue = (a?: FillValue, b?: FillValue) => JSON.stringify(a) === JSON.stringify(b);

/** Reads one copy, or several: the copy that fits the questions best is the main one, the others fill gaps and are cross-checked on ratings and choices. */
export function extractFromDocument(entries: FilledEntry[], questions: FillQuestion[]): DocumentReading {
  const copies = splitCopies(entries);
  const readings = copies.map(copy => extractAnswers(copy, questions));
  const found = (results: FillResult[]) => results.filter(result => result.status === 'filled' || result.status === 'blank').length;
  const mainIndex = readings.reduce((best, current, index) => found(current) > found(readings[best]) ? index : best, 0);
  const main = readings[mainIndex];
  let compared = 0, agree = 0;
  const results = main.map((result, position): FillResult => {
    const question = questions[position];
    let merged = result;
    readings.forEach((other, index) => {
      if (index === mainIndex) return;
      const twin = other[position];
      const comparable = question.kind === 'rating' || question.kind === 'single' || question.kind === 'multiple';
      if (merged.status === 'filled' && twin.status === 'filled' && comparable) {
        compared++;
        if (sameValue(merged.value, twin.value)) agree++;
        else merged = { ...merged, status: 'unclear', note: `The other copy of the form says ${Array.isArray(twin.value) ? twin.value.join(', ') : twin.value}. Check which is right.` };
      } else if (merged.status !== 'filled' && twin.status === 'filled' && (comparable || question.kind !== 'rating')) {
        merged = { ...twin, note: 'Taken from the other copy of the form.' };
      }
    });
    return merged;
  });
  return { results, copies: copies.length, compared, agree };
}

export interface FillSummary { ratingsRead: number; ratingsTotal: number; answersRead: number; answersTotal: number; meanRating: number | null; needsCheck: number }

/** How many ratings and answers were read, for the person to see at a glance. */
export function summarize(results: FillResult[], questions: FillQuestion[], valueOf: (result: FillResult) => FillValue | undefined = result => result.value): FillSummary {
  const summary: FillSummary = { ratingsRead: 0, ratingsTotal: 0, answersRead: 0, answersTotal: 0, meanRating: null, needsCheck: 0 };
  const numbers: number[] = [];
  results.forEach((result, index) => {
    const question = questions[index];
    const value = valueOf(result);
    const has = value !== undefined && value !== '' && !(Array.isArray(value) && !value.length);
    if (question.kind === 'rating') { summary.ratingsTotal++; if (has) { summary.ratingsRead++; numbers.push(Number(value)); } }
    else { summary.answersTotal++; if (has) summary.answersRead++; }
    if (result.status === 'unclear' || result.status === 'not_found') summary.needsCheck++;
  });
  summary.meanRating = numbers.length ? Number((numbers.reduce((a, b) => a + b, 0) / numbers.length).toFixed(2)) : null;
  return summary;
}

/** The title of the document: the first lines that look like a title, plus the file name. */
export const documentTitles = (entries: FilledEntry[], fileName: string): string[] => {
  const heads = entries.slice(0, 8).filter(entry => !entry.cells && entry.text.length >= 6 && entry.text.length <= 160).map(entry => entry.text);
  return [...heads, fileName.replace(/\.docx?$/i, '')];
};
