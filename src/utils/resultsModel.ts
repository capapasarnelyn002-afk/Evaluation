/**
 * The numbers of the Results and Reports page, counted once from the recorded submissions, so the summary cards, the
 * charts, the performance lists, the monthly results and the generated report all agree. Nothing is estimated.
 */
import type { ActionMatrixRow, Activity, EvaluationSubmission } from '../types';
import { BENCHMARK, verbalRating, type DimensionScore } from './reportBuilder';
import { ratedAreas, ratingCounts } from './questionRatings';

export interface Area { label: string; score: number }
export interface ResultsModel {
  program: string;
  submissions: number;
  target: number;
  responseRate: number | null;
  mean: number | null;
  distribution: number[];
  sentiment: { positive: number; neutral: number; negative: number };
  areas: Area[];
  strengths: Array<Area & { text: string }>;
  remediation: Array<Area & { text: string }>;
  summary: string;
  matrix: ActionMatrixRow[];
}

const round = (value: number) => Number(value.toFixed(2));
const priorityOf = (score: number): ActionMatrixRow['priority'] => (score < 3 ? 'High' : score < 3.5 ? 'Medium' : 'Low');
const UNIT = 'Extension Services Office';

export const meanStatus = (mean: number) => verbalRating(mean);

export function buildResultsModel(input: { evaluations: EvaluationSubmission[]; activities: Activity[]; programId: string; programTitle: string }): ResultsModel {
  const { activities, programId } = input;
  const evaluations = programId === 'all' ? input.evaluations : input.evaluations.filter(entry => entry.activityId === programId);
  // The target is the sum of the targets of the programs in the report: the chosen one, or every program that has submissions.
  const inScope = programId === 'all' ? activities.filter(activity => input.evaluations.some(entry => entry.activityId === activity.id)) : activities.filter(activity => activity.id === programId);
  const target = inScope.reduce((sum, activity) => sum + (Number(activity.totalTargetParticipants) > 0 ? Number(activity.totalTargetParticipants) : 0), 0);
  const submissions = evaluations.length;
  const rated = evaluations.filter(entry => entry.meanRating > 0);
  const mean = rated.length ? round(rated.reduce((sum, entry) => sum + entry.meanRating, 0) / rated.length) : null;
  const count = (kind: string) => evaluations.filter(entry => entry.sentiment?.overall === kind).length;
  const areas: Area[] = ratedAreas(evaluations).filter((entry): entry is DimensionScore & { score: number } => entry.score !== null).map(entry => ({ label: entry.label, score: entry.score }));
  const strengths = areas.filter(entry => entry.score >= BENCHMARK).sort((a, b) => b.score - a.score).slice(0, 5)
    .map(entry => ({ ...entry, text: `Weighted mean ${entry.score.toFixed(2)} out of 5 (${verbalRating(entry.score)}), ${(entry.score - BENCHMARK).toFixed(2)} above the ${BENCHMARK.toFixed(1)} target.` }));
  const remediation = areas.filter(entry => entry.score < BENCHMARK).sort((a, b) => a.score - b.score)
    .map(entry => ({ ...entry, text: `Weighted mean ${entry.score.toFixed(2)} out of 5 (${verbalRating(entry.score)}), ${(BENCHMARK - entry.score).toFixed(2)} below the ${BENCHMARK.toFixed(1)} target. Read the written comments for this area to see what needs improvement.` }));
  const responseRate = target > 0 ? Math.round((submissions / target) * 100) : null;

  const best = [...areas].sort((a, b) => b.score - a.score)[0];
  const worst = [...areas].sort((a, b) => a.score - b.score)[0];
  const summary = [
    `${submissions} evaluation submission${submissions === 1 ? ' was' : 's were'} recorded for ${input.programTitle}.`,
    mean !== null ? `The overall weighted mean rating is ${mean.toFixed(2)} out of 5, interpreted as ${meanStatus(mean)} (target ${BENCHMARK.toFixed(1)}).` : 'No numeric ratings were recorded yet.',
    responseRate !== null ? `${submissions} of ${target} target participants responded (${responseRate}%).` : '',
    best && worst && best.label !== worst.label ? `The highest-rated area is ${best.label} (${best.score.toFixed(2)}) and the lowest-rated area is ${worst.label} (${worst.score.toFixed(2)}).` : best ? `The only rated area is ${best.label} (${best.score.toFixed(2)}).` : ''
  ].filter(Boolean).join(' ');

  const matrix: ActionMatrixRow[] = remediation.map(entry => ({
    area: entry.label,
    findings: `Weighted mean ${entry.score.toFixed(2)} / 5 (${verbalRating(entry.score)}), ${(BENCHMARK - entry.score).toFixed(2)} below the ${BENCHMARK.toFixed(1)} target.`,
    action: 'Read the written comments for this area and agree on one concrete change before the next session.',
    impact: `Move this area toward the ${BENCHMARK.toFixed(1)} target.`,
    unit: UNIT,
    priority: priorityOf(entry.score)
  }));
  if (responseRate !== null && responseRate < 50) {
    matrix.push({ area: 'Participation', findings: `${submissions} of ${target} target participants responded (${responseRate}%).`, action: 'Ask more beneficiaries to answer: share the evaluation link or QR code, or use the paper forms.', impact: 'A more representative result.', unit: UNIT, priority: 'Medium' });
  }
  if (!remediation.length && areas.length) {
    matrix.unshift({ area: 'All measured areas', findings: `All ${areas.length} measured area${areas.length === 1 ? '' : 's'} meet the ${BENCHMARK.toFixed(1)} target; the lowest is ${worst.label} (${worst.score.toFixed(2)}).`, action: 'Maintain current practices and continue evaluation monitoring.', impact: 'Sustain current satisfaction levels.', unit: UNIT, priority: 'Low' });
  }
  if (!areas.length) matrix.unshift({ area: 'Ratings', findings: 'No ratings are recorded yet.', action: 'Collect evaluations before drawing conclusions.', impact: 'Enables an evidence-based review.', unit: UNIT, priority: 'Low' });

  return {
    program: input.programTitle, submissions, target, responseRate, mean,
    distribution: ratingCounts(evaluations),
    sentiment: { positive: count('positive'), neutral: count('neutral'), negative: count('negative') },
    areas, strengths, remediation, summary, matrix
  };
}
