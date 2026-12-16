/**
 * Conditional ("show only if") logic for evaluation form questions.
 * The same rules run in the browser (what the participant sees), on the server (what is required and stored)
 * and in the scanner review, so all three always agree.
 */
export type LogicOperator = 'equals' | 'not_equals' | 'at_least' | 'at_most' | 'answered';

export interface QuestionLogic {
  /** The earlier question whose answer decides whether this question is shown. */
  questionId: string;
  operator: LogicOperator;
  /** What to compare with. Not used for "answered". */
  value?: string | number;
}

interface LogicQuestion { id: string; type?: string; options?: string[]; showIf?: QuestionLogic | null }
interface LogicSection { questions?: LogicQuestion[] }

export const LOGIC_OPERATORS: LogicOperator[] = ['equals', 'not_equals', 'at_least', 'at_most', 'answered'];

const isEmpty = (value: unknown) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** Does the answer given to the earlier question satisfy this rule? */
export const ruleMatches = (logic: QuestionLogic, answer: unknown): boolean => {
  if (logic.operator === 'answered') return !isEmpty(answer);
  if (logic.operator === 'equals' || logic.operator === 'not_equals') {
    const wanted = String(logic.value ?? '');
    const given = Array.isArray(answer) ? answer.map(item => String(item)) : isEmpty(answer) ? [] : [String(answer)];
    const hit = given.includes(wanted);
    return logic.operator === 'equals' ? hit : !hit;
  }
  if (isEmpty(answer) || typeof answer === 'object') return false;
  const given = Number(answer);
  const wanted = Number(logic.value);
  if (!Number.isFinite(given) || !Number.isFinite(wanted)) return false;
  return logic.operator === 'at_least' ? given >= wanted : given <= wanted;
};

/** The ids of every question that should be shown for these answers. A question hidden by its rule also hides the ones that depend on it. */
export const visibleQuestionIds = (sections: LogicSection[], answers: Record<string, unknown>): Set<string> => {
  const visible = new Set<string>();
  for (const section of sections || []) {
    for (const question of section.questions || []) {
      const logic = question.showIf;
      if (!logic) { visible.add(question.id); continue; }
      if (visible.has(logic.questionId) && ruleMatches(logic, answers?.[logic.questionId])) visible.add(question.id);
    }
  }
  return visible;
};

/** Removes answers to questions that are not shown, so a changed mind never leaves stale answers behind. */
export const stripHiddenAnswers = (sections: LogicSection[], answers: Record<string, unknown>): Record<string, unknown> => {
  const visible = visibleQuestionIds(sections, answers);
  const known = new Set((sections || []).flatMap(section => (section.questions || []).map(question => question.id)));
  return Object.fromEntries(Object.entries(answers || {}).filter(([id]) => visible.has(id) || !known.has(id)));
};

/** Checks the rules written in the form builder. Returns the first problem, or null. */
export const validateFormLogic = (sections: Array<{ questions?: Array<LogicQuestion & { label?: string }> }>): string | null => {
  const earlier = new Map<string, LogicQuestion>();
  for (const section of sections || []) {
    for (const question of section.questions || []) {
      const logic = question.showIf;
      if (logic) {
        const name = `"${question.label || question.id}"`;
        if (typeof logic !== 'object' || typeof logic.questionId !== 'string' || !LOGIC_OPERATORS.includes(logic.operator)) return `The show-only-if rule of ${name} is not valid.`;
        const source = earlier.get(logic.questionId);
        if (!source) return `The show-only-if rule of ${name} must depend on a question that comes before it.`;
        if (['instructions', 'section_title'].includes(source.type || '')) return `The show-only-if rule of ${name} cannot depend on an instruction or heading.`;
        if (logic.operator !== 'answered' && (logic.value === undefined || logic.value === null || String(logic.value).trim() === '')) return `The show-only-if rule of ${name} needs a value to compare with.`;
        if (['equals', 'not_equals'].includes(logic.operator) && Array.isArray(source.options) && source.options.length > 0 && !source.options.includes(String(logic.value))) return `The show-only-if rule of ${name} compares with an answer option that no longer exists.`;
        if (['at_least', 'at_most'].includes(logic.operator) && !Number.isFinite(Number(logic.value))) return `The show-only-if rule of ${name} needs a number to compare with.`;
      }
      earlier.set(question.id, question);
    }
  }
  return null;
};

const OPERATOR_TEXT: Record<LogicOperator, string> = {
  equals: 'is', not_equals: 'is not', at_least: 'is at least', at_most: 'is at most', answered: 'is answered'
};
/** A short sentence for the builder list, for example: Shown only if "Did you attend?" is "No". */
export const describeLogic = (logic: QuestionLogic, sourceLabel: string): string => {
  const label = sourceLabel.length > 60 ? `${sourceLabel.slice(0, 57)}...` : sourceLabel;
  return `Shown only if "${label}" ${OPERATOR_TEXT[logic.operator]}${logic.operator === 'answered' ? '' : ` "${logic.value}"`}`;
};

/** Is this question's rule still pointing at an earlier question that exists? Used to flag broken rules in the builder. */
export const isLogicBroken = (sections: Array<{ questions?: Array<LogicQuestion & { label?: string }> }>, questionId: string): boolean => {
  const probe = sections.map(section => ({ questions: (section.questions || []).map(question => question.id === questionId ? question : { ...question, showIf: undefined }) }));
  return validateFormLogic(probe) !== null;
};

/** Removes rules that point at a question that was deleted or moved below the question that depends on it. */
export const dropBrokenLogic = <T extends { questions?: Array<LogicQuestion & { label?: string }> }>(sections: T[]): T[] =>
  (sections || []).map(section => ({
    ...section,
    questions: (section.questions || []).map(question => {
      if (!question.showIf) return question;
      return isLogicBroken(sections, question.id) ? { ...question, showIf: undefined } : question;
    })
  }));
