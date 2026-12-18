/**
 * Connects the 22 rated rows of the QF-EX13 form to the questions of the evaluation form in the system (the form imported from the
 * same Word file), and builds the answers the existing evaluation API expects.
 */
import type { EvaluationForm } from '../../types';
import { formQuestions, type FillQuestion } from '../../utils/fillMatcher';
import { titleScore } from '../../utils/titleMatch';
import { QF_CRITERIA, type QfRow } from './rows';

export interface CriterionLink { criterion: QfRow; questionId: string | null; questionLabel: string; /** 0..1 how alike the printed wording and the form's question are */ similarity: number }

export const ratingQuestions = (form: EvaluationForm): FillQuestion[] => formQuestions(form).filter(question => question.kind === 'rating');
/** Everything on the form that is not a rating: participant information and the written feedback questions. */
export const otherQuestions = (form: EvaluationForm): FillQuestion[] => formQuestions(form).filter(question => question.kind !== 'rating');

export function linkCriteria(form: EvaluationForm): CriterionLink[] {
  const questions = ratingQuestions(form);
  // A form imported from the QF-EX13 Word file has exactly these 22 rating rows in this order (also the Bisaya one, whose wording differs).
  if (questions.length === QF_CRITERIA.length) {
    return QF_CRITERIA.map((criterion, i) => ({ criterion, questionId: questions[i].id, questionLabel: questions[i].label, similarity: titleScore(criterion.label, questions[i].label) }));
  }
  const used = new Set<string>();
  return QF_CRITERIA.map(criterion => {
    let best: { question: FillQuestion; score: number } | null = null;
    for (const question of questions) {
      if (used.has(question.id)) continue;
      const score = titleScore(criterion.label, question.label);
      if (!best || score > best.score) best = { question, score };
    }
    if (best && best.score >= 0.7) { used.add(best.question.id); return { criterion, questionId: best.question.id, questionLabel: best.question.label, similarity: best.score }; }
    return { criterion, questionId: null, questionLabel: '', similarity: 0 };
  });
}

/** The positional pairing is only trusted when the wording agrees for most rows. */
export const linkIsConvincing = (links: CriterionLink[]) => links.filter(link => link.questionId && link.similarity >= 0.5).length >= links.length * 0.6;

export function buildQfAnswers(form: EvaluationForm, links: CriterionLink[], ratings: Record<string, number | null>, others: Record<string, string | string[] | undefined>): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  const byId = new Map(formQuestions(form).map(question => [question.id, question]));
  for (const link of links) {
    const value = ratings[link.criterion.code];
    if (!link.questionId || value === null || value === undefined) continue; // a blank stays blank
    const question = byId.get(link.questionId);
    if (question && Number.isInteger(value) && value >= (question.min ?? 1) && value <= (question.max ?? 5)) answers[link.questionId] = value;
  }
  for (const question of otherQuestions(form)) {
    const value = others[question.id];
    if (value === undefined || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length)) continue;
    answers[question.id] = question.kind === 'number' ? Number(value) : value;
  }
  return answers;
}
