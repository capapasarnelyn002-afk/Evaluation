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

// ---------- Questionnaire document (opens in Word) ----------
const esc = (text: unknown) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const lines = (count: number) => Array.from({ length: count }, () => '<p class="line">&nbsp;</p>').join('');
const BOX = '&#9744;'; // ☐
const RADIO = '&#9675;'; // ○

interface PaperQuestion { title: string; type: string; required?: boolean; options?: string[]; min?: number; max?: number; criteria?: string[]; description?: string }

function questionHtml(question: PaperQuestion, number: number): string {
  const head = `<p class="q"><b>${number}. ${esc(question.title)}${question.required ? ' *' : ''}</b>${question.description ? `<br><i>${esc(question.description)}</i>` : ''}</p>`;
  const choices = (items: string[], mark: string) => items.map(item => `<p class="o">${mark} ${esc(item)}</p>`).join('');
  const scale = () => { const min = question.min ?? 1, max = question.max ?? 5; return `<p class="o">${Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => `${RADIO} ${min + i}`).join('&nbsp;&nbsp;&nbsp;&nbsp;')}</p>`; };
  switch (question.type) {
    case 'section_title': return `<h2>${esc(question.title)}</h2>`;
    case 'instructions': return `<p><i>${esc(question.title)}</i></p>`;
    case 'single_choice': case 'dropdown': return head + choices(question.options || [], RADIO);
    case 'yes_no': return head + choices(['Yes', 'No'], RADIO);
    case 'multiple_choice': return head + choices(question.options || [], BOX);
    case 'rating_scale': case 'star_rating': case 'likert_scale': case 'linear_scale': return head + scale();
    case 'rubric_table': return head + `<table><tr><th></th>${Array.from({ length: Math.max(0, (question.max ?? 4) - (question.min ?? 1) + 1) }, (_, i) => `<th>${(question.min ?? 1) + i}</th>`).join('')}</tr>${(question.criteria || []).map(criterion => `<tr><td>${esc(criterion)}</td>${Array.from({ length: Math.max(0, (question.max ?? 4) - (question.min ?? 1) + 1) }, () => `<td>${RADIO}</td>`).join('')}</tr>`).join('')}</table>`;
    case 'paragraph': case 'long_text': case 'text': return head + lines(4);
    default: return head + lines(1);
  }
}

export const documentHtml = (title: string, intro: Array<string | undefined>, body: string) => `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt}h1{font-size:16pt;color:#0b2e5c}h2{font-size:13pt;color:#0b2e5c;margin-top:16pt}p{margin:2pt 0}.q{margin-top:9pt}.o{margin-left:18pt}.line{border-bottom:1px solid #777;height:16pt}table{border-collapse:collapse;margin-top:4pt}td,th{border:1px solid #777;padding:3pt 8pt;text-align:center}td:first-child{text-align:left}</style></head><body><h1>${esc(title)}</h1>${intro.filter((text): text is string => Boolean(text)).map(text => `<p>${esc(text)}</p>`).join('')}${body}</body></html>`;

export function evaluationQuestionnaireHtml(form: EvaluationForm, activity?: Activity): string {
  let n = 0;
  const intro = [activity ? `Activity: ${activity.title}${activity.date ? ` (${activity.date})` : ''}${activity.venue ? `, ${activity.venue}` : ''}` : '', form.description, form.instructions];
  const body = (form.sections || []).map(section => `<h2>${esc(section.title)}</h2>${(section.questions || []).map(question => questionHtml({ title: question.label, type: question.type, required: question.required, options: question.options, min: question.scaleMin, max: question.scaleMax, criteria: question.criteria }, ['section_title', 'instructions'].includes(question.type) ? n : ++n)).join('')}`).join('');
  return documentHtml(form.title, intro, body);
}

export function surveyQuestionnaireHtml(survey: Survey): string {
  const body = (survey.questions || []).map((question, index) => questionHtml({ title: question.title, type: question.type === 'rating_scale' ? 'rating_scale' : question.type, required: question.required, options: question.options, description: question.description }, index + 1)).join('');
  return documentHtml(survey.title, [survey.description, survey.instructions, survey.targetAudience ? `Audience: ${survey.targetAudience}` : ''], body);
}

/**
 * Saves a Word document on the official SLSU letterhead (.docx).
 * If the letterhead cannot be loaded (for example offline), a plain .doc is saved instead so the download never fails.
 */
export async function downloadQuestionnaire(html: string, baseName: string, templateUrl?: string): Promise<void> {
  try {
    const { buildLetterheadDocx, fetchLetterhead } = await import('./wordLetterhead');
    const blob = await buildLetterheadDocx(html, await fetchLetterhead(templateUrl));
    saveBlob(blob, `${fileSafe(baseName)} ${fileStamp()}.docx`);
  } catch {
    saveBlob(new Blob(['\uFEFF', html], { type: 'application/msword' }), `${fileSafe(baseName)} ${fileStamp()}.doc`);
  }
}
