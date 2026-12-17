/**
 * Results of the training sessions grouped by month. A session belongs to the month of its date;
 * every number is counted from the recorded evaluations, and nothing is estimated.
 */
import type { Activity, EvaluationSubmission } from '../types';
import type { Table } from './exportData';

export interface MonthlySession {
  activityId: string;
  title: string;
  date: string;
  evaluations: number;
  students: number;
  outsiders: number;
  meanRating: number | null;
}

export interface MonthlyResult {
  month: string;
  label: string;
  sessions: MonthlySession[];
  evaluations: number;
  students: number;
  outsiders: number;
  meanRating: number | null;
}

const round = (value: number) => Number(value.toFixed(2));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const monthKey = (date: string | undefined): string => {
  const match = /^(\d{4})-(\d{2})/.exec(date || '');
  return match && Number(match[2]) >= 1 && Number(match[2]) <= 12 ? `${match[1]}-${match[2]}` : '';
};

export const monthLabel = (key: string): string => {
  if (!key) return 'No date';
  const [year, month] = key.split('-');
  return `${MONTHS[Number(month) - 1]} ${year}`;
};

const mean = (entries: EvaluationSubmission[]): number | null => {
  const rated = entries.filter(entry => entry.meanRating > 0);
  return rated.length ? round(rated.reduce((sum, entry) => sum + entry.meanRating, 0) / rated.length) : null;
};

export function monthlyResults(activities: Activity[], evaluations: EvaluationSubmission[]): MonthlyResult[] {
  const byMonth = new Map<string, MonthlySession[]>();
  const all = new Map<string, EvaluationSubmission[]>();
  for (const activity of activities) {
    const key = monthKey(activity.date || activity.startDate);
    const own = evaluations.filter(entry => entry.activityId === activity.id);
    const session: MonthlySession = {
      activityId: activity.id,
      title: activity.title,
      date: activity.date,
      evaluations: own.length,
      students: own.filter(entry => entry.participantCategory === 'youth_student').length,
      outsiders: own.filter(entry => entry.participantCategory !== 'youth_student').length,
      meanRating: mean(own)
    };
    byMonth.set(key, [...(byMonth.get(key) || []), session]);
    all.set(key, [...(all.get(key) || []), ...own]);
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : b.localeCompare(a)))
    .map(([month, sessions]) => {
      const entries = all.get(month) || [];
      return {
        month,
        label: monthLabel(month),
        sessions: [...sessions].sort((a, b) => a.date.localeCompare(b.date)),
        evaluations: entries.length,
        students: entries.filter(entry => entry.participantCategory === 'youth_student').length,
        outsiders: entries.filter(entry => entry.participantCategory !== 'youth_student').length,
        meanRating: mean(entries)
      };
    });
}

export function monthlyResultsTable(results: MonthlyResult[]): Table {
  return {
    name: 'Monthly results',
    headers: ['Month', 'Training session', 'Session date', 'Evaluations', 'Students', 'Outsiders', 'Mean rating (of 5)'],
    rows: results.flatMap(result => [
      ...result.sessions.map(session => [result.label, session.title, session.date, session.evaluations, session.students, session.outsiders, session.meanRating ?? '']),
      [result.label, `All sessions in ${result.label} (${result.sessions.length})`, '', result.evaluations, result.students, result.outsiders, result.meanRating ?? '']
    ])
  };
}
