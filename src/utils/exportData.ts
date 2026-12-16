/**
 * Downloads of evaluation activities and surveys (Excel and CSV).
 * The table builders are pure so they can be unit tested; only `downloadTable` touches the browser.
 */
import type { Activity, EvaluationSubmission, EvaluationForm, Survey, SurveyResponse } from '../types';

export type Cell = string | number | boolean | null | undefined;
export interface Table { name: string; headers: string[]; rows: Cell[][] }

/** Text that starts with = + - @ would run as a formula when opened in Excel, so it is shown as plain text. */
export const safeCell = (value: Cell): string | number | boolean => {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
};

const csvField = (value: Cell): string => {
  const text = String(safeCell(value));
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** UTF-8 with a byte-order mark so Excel shows Cebuano and other accents correctly. */
export const toCsv = (table: Table): string => '﻿' + [table.headers, ...table.rows].map(row => row.map(csvField).join(',')).join('\r\n');

export const fileStamp = (date = new Date()) => date.toISOString().slice(0, 10);

const link = (origin: string, path: string) => `${origin}${path}`;

export function activitiesTables(activities: Activity[], evaluations: EvaluationSubmission[], forms: EvaluationForm[], origin: string): Table[] {
  const title = new Map(activities.map(activity => [activity.id, activity.title]));
  return [
    {
      name: 'Evaluation Activities',
      headers: ['Title', 'Type', 'Status', 'Date', 'Start date', 'Deadline', 'Venue', 'Target beneficiaries', 'Organizing department', 'Lead coordinator', 'Trainer / speaker', 'Survey mode', 'Target participants', 'Evaluations received', 'Average rating', 'Assigned form', 'Public evaluation link', 'Created'],
      rows: activities.map(activity => {
        const received = evaluations.filter(entry => entry.activityId === activity.id);
        const rated = received.filter(entry => entry.meanRating > 0);
        const form = forms.find(entry => entry.id === activity.assignedFormId || entry.activityId === activity.id);
        return [activity.title, activity.activityType, activity.status, activity.date, activity.startDate, activity.deadline, activity.venue, activity.targetBeneficiaries, activity.organizingDepartment, activity.leadCoordinator, activity.trainerOrSpeaker, activity.surveyMode, activity.totalTargetParticipants, received.length, rated.length ? Number((rated.reduce((sum, entry) => sum + entry.meanRating, 0) / rated.length).toFixed(2)) : '', form?.title, form ? link(origin, `/evaluate/${encodeURIComponent(form.id)}`) : '', activity.createdAt];
      })
    },
    {
      name: 'Evaluations',
      headers: ['Control number', 'Activity', 'Submitted', 'Mean rating', 'Participant category', 'Source', 'How collected', 'Comments'],
      rows: evaluations.map(entry => [entry.controlNumber, title.get(entry.activityId) || entry.activityId, entry.submittedAt, entry.meanRating, entry.participantCategory, entry.submissionSource, entry.verificationMethod, [entry.comments?.strengths, entry.comments?.improvements, entry.comments?.suggestions].filter(Boolean).join(' | ')])
    }
  ];
}

const answerText = (value: unknown): string => {
  if (Array.isArray(value)) return value.join('; ');
  if (value && typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([key, entry]) => `${key}: ${entry}`).join('; ');
  return value === undefined || value === null ? '' : String(value);
};

export function surveysTables(surveys: Survey[], responsesBySurvey: Record<string, SurveyResponse[]>, origin: string): Table[] {
  const tables: Table[] = [{
    name: 'Surveys',
    headers: ['Title', 'Status', 'Target audience', 'Anonymous', 'Start date', 'End date', 'Questions', 'Responses', 'Public survey link', 'Created'],
    rows: surveys.map(survey => [survey.title, survey.status, survey.targetAudience, survey.isAnonymous ? 'Yes' : 'No', survey.startDate, survey.endDate, survey.questions?.length ?? 0, responsesBySurvey[survey.id]?.length ?? survey.responsesCount ?? 0, link(origin, `/survey/${encodeURIComponent(survey.id)}`), survey.createdAt])
  }];
  const used = new Set<string>(['Surveys']);
  for (const survey of surveys) {
    const responses = responsesBySurvey[survey.id] || [];
    if (!responses.length) continue;
    let name = `Responses ${survey.title}`.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim() || 'Responses';
    for (let n = 2; used.has(name); n++) name = `${name.slice(0, 25)} ${n}`;
    used.add(name);
    tables.push({
      name,
      headers: ['Submitted', 'Respondent', ...survey.questions.map(question => question.title)],
      rows: responses.map(response => [response.submittedAt, survey.isAnonymous || response.isAnonymous ? 'Anonymous' : response.respondentName || '', ...survey.questions.map(question => answerText(response.answers?.[question.id]))])
    });
  }
  return tables;
}

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
};

/** Excel keeps every table as a sheet; CSV can hold only one, so it gets the table at `csvSheet`. */
export const fileSafe = (name: string) => name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Download';

export async function downloadTables(tables: Table[], format: 'xlsx' | 'csv', baseName: string, csvSheet = 0): Promise<void> {
  const stamp = fileStamp();
  baseName = fileSafe(baseName);
  if (format === 'csv') {
    saveBlob(new Blob([toCsv(tables[Math.min(csvSheet, tables.length - 1)])], { type: 'text/csv;charset=utf-8' }), `${baseName} ${stamp}.csv`);
    return;
  }
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  for (const table of tables) {
    const sheet = workbook.addWorksheet(table.name.slice(0, 31));
    sheet.addRow(table.headers).font = { bold: true };
    for (const row of table.rows) sheet.addRow(row.map(safeCell));
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.columns.forEach((column, index) => {
      const longest = Math.max(table.headers[index]?.length ?? 8, ...table.rows.slice(0, 200).map(row => String(row[index] ?? '').length));
      column.width = Math.min(60, Math.max(10, longest + 2));
    });
  }
  const buffer = await workbook.xlsx.writeBuffer();
  saveBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${baseName} ${stamp}.xlsx`);
}
