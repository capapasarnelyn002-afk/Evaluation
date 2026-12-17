import type { EvaluationSubmission } from '../types';
import type { DimensionScore } from './reportBuilder';

const RATING_TYPES = ['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'];
const valid = (value: unknown): number | null => { const number = Number(value); return Number.isFinite(number) && number > 0 ? number : null; };

/**
 * The average rating of every rating question in the submitted forms, whatever the form asks. Answers come from the
 * saved answers, or from the saved ratings when the answers are missing, so scanned papers and Word forms count the same
 * as online submissions.
 */
export function questionAverages(evaluations: EvaluationSubmission[]): DimensionScore[] {
  const groups = new Map<string, { label: string; total: number; count: number }>();
  const add = (key: string, label: string, score: number | null) => {
    if (score === null) return;
    const group = groups.get(key) || { label, total: 0, count: 0 };
    group.total += score; group.count++; groups.set(key, group);
  };
  for (const evaluation of evaluations) {
    for (const section of evaluation.formSnapshot?.sections || []) {
      for (const question of section.questions || []) {
        const key = question.label.trim().toLowerCase();
        const answer = evaluation.customAnswers?.[question.id];
        if (RATING_TYPES.includes(question.type)) {
          add(key, question.label, valid(answer) ?? valid(evaluation.specificRatings?.[question.id]));
        } else if (question.type === 'rubric_table') {
          for (const criterion of question.criteria || []) {
            const given = answer && typeof answer === 'object' ? (answer as Record<string, unknown>)[criterion] : undefined;
            add(`${key}::${criterion.toLowerCase()}`, `${question.label}: ${criterion}`, valid(given) ?? valid(evaluation.specificRatings?.[`${question.id}:${criterion}`]));
          }
        }
      }
    }
  }
  return Array.from(groups.entries()).map(([key, group]) => ({ label: group.label, key, score: Number((group.total / group.count).toFixed(2)) }));
}

/** How many ratings of 1, 2, 3, 4 and 5 were given in all the rating questions (index 0 is the count of 1s). */
export function ratingCounts(evaluations: EvaluationSubmission[]): number[] {
  const counts = [0, 0, 0, 0, 0];
  const add = (value: unknown) => { const score = valid(value); if (score !== null) counts[Math.min(5, Math.max(1, Math.round(score))) - 1]++; };
  for (const evaluation of evaluations) {
    for (const section of evaluation.formSnapshot?.sections || []) {
      for (const question of section.questions || []) {
        const answer = evaluation.customAnswers?.[question.id];
        if (RATING_TYPES.includes(question.type)) add(valid(answer) ?? evaluation.specificRatings?.[question.id]);
        else if (question.type === 'rubric_table') {
          for (const criterion of question.criteria || []) {
            const given = answer && typeof answer === 'object' ? (answer as Record<string, unknown>)[criterion] : undefined;
            add(valid(given) ?? evaluation.specificRatings?.[`${question.id}:${criterion}`]);
          }
        }
      }
    }
  }
  return counts;
}

const CORE_DIMENSIONS = [
  { label: 'Overall Satisfaction', key: 'satisfaction', match: 'satisfied' },
  { label: 'Attainment of Objectives', key: 'objectives', match: 'objectives' },
  { label: 'Content Relevance & Utility', key: 'relevance', match: 'relevant' },
  { label: 'Facilities & Logistics', key: 'facilities', match: 'facilities' },
  { label: 'Time Management', key: 'timeManagement', match: 'time management' },
  { label: 'Program Organization', key: 'organization', match: 'organization' }
];

/** The institutional core dimensions, for submissions that stored them or whose form asks for them in these words. */
export function coreDimensionAverages(evaluations: EvaluationSubmission[]): DimensionScore[] {
  return CORE_DIMENSIONS.map(dimension => {
    const scores = evaluations.flatMap(evaluation => {
      const coreScore = Number((evaluation.coreRatings as Record<string, unknown> | undefined)?.[dimension.key]);
      if (Number.isFinite(coreScore) && coreScore > 0) return [coreScore];
      const question = evaluation.formSnapshot?.sections.flatMap(section => section.questions).find(item => item.label.toLowerCase().includes(dimension.match));
      const formScore = question ? Number(evaluation.customAnswers?.[question.id] ?? evaluation.specificRatings?.[question.id]) : Number.NaN;
      return Number.isFinite(formScore) && formScore > 0 ? [formScore] : [];
    });
    return { label: dimension.label, key: dimension.key, score: scores.length ? Number((scores.reduce((total, score) => total + score, 0) / scores.length).toFixed(2)) : null };
  }).filter(dimension => dimension.score !== null);
}

/** Every rated area of the chosen submissions: question by question, or the core dimensions when the questions give fewer. */
export function ratedAreas(evaluations: EvaluationSubmission[]): DimensionScore[] {
  const perQuestion = questionAverages(evaluations);
  const core = coreDimensionAverages(evaluations);
  return perQuestion.length > core.length ? perQuestion : core;
}
