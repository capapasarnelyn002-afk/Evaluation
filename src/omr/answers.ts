/**
 * Turns what was read from the paper (and corrected by the reviewer) into the answers the evaluation API expects.
 * Pure functions, so they can be unit tested without a browser.
 */
import type { EvaluationForm, FormQuestion } from '../types';
import { visibleQuestionIds } from '../utils/formLogic';
import { buildTemplate, type PaperItem, type PaperTemplate } from './template';
import type { ItemReading } from './engine';

/** Reviewer's working copy of one sheet (all pages of one respondent). */
export interface SheetAnswers {
  /** item key -> chosen option indexes */
  choices: Record<string, number[]>;
  /** item key -> typed text (from the cropped box on the paper) */
  texts: Record<string, string>;
  consent: boolean;
}

export const emptyAnswers = (): SheetAnswers => ({ choices: {}, texts: {}, consent: false });

export function answersFromReadings(readings: Record<string, ItemReading>): SheetAnswers {
  const answers = emptyAnswers();
  for (const [key, reading] of Object.entries(readings)) {
    if (key === '__consent__') answers.consent = reading.selected.length > 0;
    else answers.choices[key] = [...reading.selected];
  }
  return answers;
}

const questionsOf = (form: EvaluationForm): FormQuestion[] => (form.sections || []).flatMap(section => section.questions || []);

/** Builds the `answers` object of the API from the reviewer's choices. Unanswered questions are left out. */
export function buildApiAnswers(form: EvaluationForm, template: PaperTemplate, sheet: SheetAnswers): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const itemsFor = (id: string) => template.items.filter(item => item.questionId === id);
  for (const question of questionsOf(form)) {
    const items = itemsFor(question.id);
    if (!items.length) continue;
    if (question.type === 'rubric_table') {
      const grid: Record<string, number> = {};
      for (const item of items) {
        const index = sheet.choices[item.key]?.[0];
        if (index !== undefined && item.options && item.rowKey) grid[item.rowKey] = Number(item.options[index].value);
      }
      if (Object.keys(grid).length) out[question.id] = grid;
      continue;
    }
    const item = items[0];
    if (item.kind === 'text') {
      const text = (sheet.texts[item.key] || '').trim();
      if (text) out[question.id] = question.type === 'number' ? Number(text) : text;
      continue;
    }
    const picked = sheet.choices[item.key] || [];
    if (!picked.length || !item.options) continue;
    if (item.kind === 'multi') out[question.id] = picked.map(index => String(item.options![index].value));
    else if (['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'].includes(question.type)) out[question.id] = Number(item.options[picked[0]].value);
    else out[question.id] = String(item.options[picked[0]].value);
  }
  return out;
}

export interface ReviewFlag { key: string; reason: 'multiple' | 'uncertain' | 'low_confidence' | 'required_blank' | 'unreadable_page' }

/** Items a person has to look at before the sheet may be confirmed. */
export function reviewFlags(form: EvaluationForm, template: PaperTemplate, readings: Record<string, ItemReading>, sheet: SheetAnswers, pagesRead: number[]): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  // A required question that the form's logic hides for this respondent may stay blank on the paper.
  const shown = visibleQuestionIds(form.sections, buildApiAnswers(form, template, sheet));
  const required = new Map(questionsOf(form).map(question => [question.id, question.required && shown.has(question.id)]));
  for (let page = 1; page <= template.pages; page++) {
    if (!pagesRead.includes(page)) flags.push({ key: `__page_${page}`, reason: 'unreadable_page' });
  }
  for (const item of template.items) {
    if (!item.options || item.kind === 'consent') continue;
    const reading = readings[item.key];
    if (!reading) continue;
    if (reading.status === 'multiple') flags.push({ key: item.key, reason: 'multiple' });
    else if (reading.status === 'uncertain') flags.push({ key: item.key, reason: 'uncertain' });
    else if (reading.status === 'marked' && reading.confidence < 0.8) flags.push({ key: item.key, reason: 'low_confidence' });
    else if (required.get(item.questionId) && !(sheet.choices[item.key]?.length)) flags.push({ key: item.key, reason: 'required_blank' });
  }
  return flags;
}

export const itemsOnPage = (template: PaperTemplate, page: number): PaperItem[] => template.items.filter(item => item.page === page);
export const templateFor = (form: EvaluationForm) => buildTemplate(form);

/** Required text questions that are still empty (they cannot be read automatically). */
export function missingRequiredText(form: EvaluationForm, template: PaperTemplate, sheet: SheetAnswers): string[] {
  const shown = visibleQuestionIds(form.sections, buildApiAnswers(form, template, sheet));
  return questionsOf(form)
    .filter(question => question.required && shown.has(question.id))
    .flatMap(question => template.items.filter(item => item.questionId === question.id && item.kind === 'text'))
    .filter(item => !(sheet.texts[item.key] || '').trim())
    .map(item => item.label);
}
