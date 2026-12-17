/**
 * Executive report built from the recorded evaluation data (ratings, sentiment, topics and comments).
 * It is rule-based: every number is computed from the submissions and nothing is invented. It is used when the AI
 * service is not available, and it also makes the downloadable document.
 */
import type { AIExecutiveReport, EvaluationSubmission, KPIItem } from '../types';
import { documentHtml } from './exportData';
import type { ResultsModel } from './resultsModel';

export interface DimensionScore { label: string; key: string; score: number | null }
export const BENCHMARK = 4;

/** The rating scale and the verbal ranges of the weighted mean, as the manuscript states them (Data analysis and validation). */
export const VERBAL_SCALE = [
  { range: '4.21 – 5.00', label: 'Excellent', min: 4.21 },
  { range: '3.41 – 4.20', label: 'Very Good', min: 3.41 },
  { range: '2.61 – 3.40', label: 'Good', min: 2.61 },
  { range: '1.81 – 2.60', label: 'Fair', min: 1.81 },
  { range: '1.00 – 1.80', label: 'Poor', min: 0 }
] as const;
export const verbalRating = (mean: number) => (VERBAL_SCALE.find(step => mean >= step.min) || VERBAL_SCALE[4]).label;
export const RATING_NAMES = ['Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];
const percentOf = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : '0%');

const round = (value: number, digits = 2) => Number(value.toFixed(digits));
const status = (score: number): KPIItem['status'] => (score >= 4.21 ? 'Excellent' : score >= BENCHMARK ? 'Good' : 'Needs Attention');
const TOPIC_LABEL: Record<string, string> = { facilities: 'Facilities and venue', speaker_mastery: 'Resource speaker and instruction', logistics: 'Logistics and time management', curriculum: 'Curriculum and content', community_impact: 'Community impact' };
const topicLabel = (topic: string) => TOPIC_LABEL[topic] || topic.replace(/_/g, ' ');
const CATEGORY: Record<string, AIExecutiveReport['aiActionableRecommendations'][number]['category']> = {
  satisfaction: 'Curriculum & Content', objectives: 'Curriculum & Content', relevance: 'Curriculum & Content',
  facilities: 'Logistics & Facilities', timeManagement: 'Logistics & Facilities', organization: 'Logistics & Facilities'
};

export function buildLocalReport(evaluations: EvaluationSubmission[], dimensions: DimensionScore[], programTitle: string, institution: string, generatedDate: string): AIExecutiveReport {
  const total = evaluations.length;
  const rated = evaluations.filter(entry => entry.meanRating > 0);
  const mean = rated.length ? round(rated.reduce((sum, entry) => sum + entry.meanRating, 0) / rated.length) : 0;
  const count = (kind: string) => evaluations.filter(entry => entry.sentiment?.overall === kind).length;
  const positive = count('positive'), neutral = count('neutral'), negative = count('negative');
  const scored = dimensions.filter((entry): entry is DimensionScore & { score: number } => entry.score !== null);
  const best = [...scored].sort((a, b) => b.score - a.score)[0];
  const worst = [...scored].sort((a, b) => a.score - b.score)[0];
  const byCategory = new Map<string, number>();
  for (const entry of evaluations) byCategory.set(entry.participantCategory, (byCategory.get(entry.participantCategory) || 0) + 1);
  const categories = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name.replace(/_/g, ' ')} (${n})`).join(', ');

  const summary = [
    `${total} evaluation submission${total === 1 ? '' : 's'} ${total === 1 ? 'was' : 'were'} recorded for ${programTitle}.`,
    rated.length ? `The mean rating is ${mean.toFixed(2)} out of 5.00 (${verbalRating(mean)}; target ${BENCHMARK.toFixed(1)}).` : 'No numeric ratings were recorded.',
    `Comment sentiment: ${positive} positive, ${neutral} neutral, ${negative} negative.`,
    best && worst && best.key !== worst.key ? `The highest-rated area is ${best.label} (${best.score.toFixed(2)}) and the lowest is ${worst.label} (${worst.score.toFixed(2)}).` : '',
    categories ? `Respondents: ${categories}.` : ''
  ].filter(Boolean).join(' ');

  const kpis: KPIItem[] = [];
  if (rated.length) kpis.push({ metric: 'Overall mean rating', value: `${mean.toFixed(2)} / 5`, status: status(mean), benchmark: `Target ${BENCHMARK.toFixed(1)}` });
  kpis.push({ metric: 'Submissions', value: String(total), status: total >= 30 ? 'Excellent' : total >= 10 ? 'Good' : 'Needs Attention', benchmark: '30 or more' });
  if (total) kpis.push({ metric: 'Positive comments', value: `${Math.round((positive / total) * 100)}%`, status: positive / total >= 0.8 ? 'Excellent' : positive / total >= 0.6 ? 'Good' : 'Needs Attention', benchmark: '60% or more' });
  for (const entry of scored) kpis.push({ metric: entry.label, value: `${entry.score.toFixed(2)} / 5`, status: status(entry.score), benchmark: `Target ${BENCHMARK.toFixed(1)}` });

  const topicCount = (kind: 'positive' | 'negative') => {
    const counts = new Map<string, number>();
    for (const entry of evaluations.filter(item => item.sentiment?.overall === kind)) for (const topic of entry.sentiment?.topics || []) counts.set(topic, (counts.get(topic) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  };
  const strengths = [
    ...scored.filter(entry => entry.score >= BENCHMARK).sort((a, b) => b.score - a.score).slice(0, 3).map(entry => ({ topic: entry.label, summary: `Rated ${entry.score.toFixed(2)} out of 5, ${(entry.score - BENCHMARK).toFixed(2)} above the ${BENCHMARK.toFixed(1)} target.`, sentimentRatio: `${entry.score.toFixed(2)} / 5` })),
    ...topicCount('positive').map(([topic, n]) => ({ topic: topicLabel(topic), summary: `Mentioned in ${n} positive comment${n === 1 ? '' : 's'}.`, sentimentRatio: `${n} of ${positive} positive` }))
  ];
  const weaknesses = [
    ...scored.filter(entry => entry.score < BENCHMARK).sort((a, b) => a.score - b.score).map(entry => ({ topic: entry.label, summary: `Rated ${entry.score.toFixed(2)} out of 5, ${(BENCHMARK - entry.score).toFixed(2)} below the ${BENCHMARK.toFixed(1)} target.`, severity: (entry.score < 3 ? 'High' : entry.score < 3.5 ? 'Medium' : 'Low') as 'High' | 'Medium' | 'Low' })),
    ...topicCount('negative').map(([topic, n]) => ({ topic: topicLabel(topic), summary: `Mentioned in ${n} negative comment${n === 1 ? '' : 's'}.`, severity: (n >= 3 ? 'High' : n === 2 ? 'Medium' : 'Low') as 'High' | 'Medium' | 'Low' }))
  ];

  const recommendations = scored.filter(entry => entry.score < BENCHMARK).sort((a, b) => a.score - b.score).map(entry => ({
    category: CATEGORY[entry.key] || 'Curriculum & Content',
    recommendation: `Review ${entry.label}: it scored ${entry.score.toFixed(2)} against the ${BENCHMARK.toFixed(1)} target. Read the written comments for this activity and agree on one concrete change before the next run.`,
    expectedImpact: `Move ${entry.label} toward the ${BENCHMARK.toFixed(1)} target.`,
    responsibleUnit: 'Extension Services Office (assign a person)',
    priority: (entry.score < 3 ? 'High' : entry.score < 3.5 ? 'Medium' : 'Low') as 'High' | 'Medium' | 'Low'
  }));
  if (!recommendations.length) recommendations.push({ category: 'Community Partnership', recommendation: 'All measured areas meet the target. Keep the current approach and keep collecting evaluations to confirm the results hold.', expectedImpact: 'Sustain current satisfaction levels.', responsibleUnit: 'Extension Services Office', priority: 'Low' });

  const quotes = evaluations.flatMap(entry => [entry.comments?.strengths, entry.comments?.improvements, entry.comments?.suggestions].filter((text): text is string => !!text && text.trim().length > 3).map(text => ({ quote: text.trim().slice(0, 240), theme: topicLabel(entry.sentiment?.topics?.[0] || 'general') }))).slice(0, 5);

  return {
    reportTitle: `Executive Evaluation Report: ${programTitle}`,
    generatedDate,
    executiveSummary: summary,
    keyPerformanceIndicators: kpis,
    recurringStrengths: strengths,
    criticalWeaknesses: weaknesses,
    aiActionableRecommendations: recommendations,
    evidenceQuotes: quotes,
    policyNotice: `Built from ${total} recorded submission${total === 1 ? '' : 's'} using rule-based analysis of the ratings and comments (no AI service). Participant names and contacts are not included, in line with the Data Privacy Act of 2012 (RA 10173). ${institution}. Check the findings before official use.`
  };
}

const esc = (text: unknown) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const table = (head: string[], rows: string[][]) => rows.length ? `<table><tr>${head.map(cell => `<th>${esc(cell)}</th>`).join('')}</tr>${rows.map(row => `<tr>${row.map(cell => `<td style="text-align:left">${esc(cell)}</td>`).join('')}</tr>`).join('')}</table>` : '<p><i>None recorded.</i></p>';

/** Real comments of the recorded submissions (never written or reworded by the AI), for the evidence in the report. */
export function realQuotes(evaluations: EvaluationSubmission[], limit = 5): AIExecutiveReport['evidenceQuotes'] {
  return evaluations.flatMap(entry => [entry.comments?.strengths, entry.comments?.improvements, entry.comments?.suggestions]
    .filter((text): text is string => !!text && text.trim().length > 3)
    .map(text => ({ quote: text.trim().slice(0, 240), theme: topicLabel(entry.sentiment?.topics?.[0] || 'general') }))).slice(0, limit);
}

/**
 * Adds the sections that are counted from the records, whoever wrote the rest of the report: the quantitative and
 * qualitative analysis, the action matrix and the conclusion. The comments quoted are the real ones.
 */
export function withAnalysis(report: AIExecutiveReport, model: ResultsModel, evaluations: EvaluationSubmission[]): AIExecutiveReport {
  const total = model.submissions;
  const ratingsGiven = model.distribution.reduce((sum, n) => sum + n, 0);
  const withComments = evaluations.filter(entry => [entry.comments?.strengths, entry.comments?.improvements, entry.comments?.suggestions].some(text => !!text && text.trim().length > 3)).length;
  const topics = new Map<string, number>();
  for (const entry of evaluations) for (const topic of entry.sentiment?.topics || []) topics.set(topic, (topics.get(topic) || 0) + 1);
  const share = (n: number) => (total ? `${n} (${Math.round((n / total) * 100)}%)` : '0');
  const below = model.remediation.length;
  const conclusion = [
    `Based on ${total} recorded submission${total === 1 ? '' : 's'}, ${model.program} has ${model.mean !== null ? `an overall weighted mean rating of ${model.mean.toFixed(2)} out of 5 (${verbalRating(model.mean)})` : 'no numeric ratings yet'}.`,
    model.areas.length ? `${model.areas.length - below} of ${model.areas.length} rated area${model.areas.length === 1 ? '' : 's'} meet the ${BENCHMARK.toFixed(1)} target.` : '',
    below ? `The ${below} area${below === 1 ? '' : 's'} below target should be reviewed first, together with the written comments.` : model.areas.length ? 'No immediate remediation is required; continue monitoring the evaluations.' : ''
  ].filter(Boolean).join(' ');
  return {
    ...report,
    quantitative: {
      intro: `${ratingsGiven} rating${ratingsGiven === 1 ? '' : 's'} were given in ${total} submission${total === 1 ? '' : 's'}${model.mean !== null ? `; the overall weighted mean is ${model.mean.toFixed(2)} out of 5, interpreted as ${verbalRating(model.mean)}` : ''}.`,
      distribution: model.distribution,
      questions: model.areas.map(area => ({ question: area.label, mean: area.score }))
    },
    qualitative: {
      intro: `${withComments} of ${total} submission${total === 1 ? '' : 's'} included written comments. Comment sentiment: ${share(model.sentiment.positive)} positive, ${share(model.sentiment.neutral)} neutral, ${share(model.sentiment.negative)} negative.`,
      sentiment: model.sentiment,
      themes: [...topics.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([topic, n]) => `${topicLabel(topic)}: mentioned in ${n} submission${n === 1 ? '' : 's'}`)
    },
    evidenceQuotes: realQuotes(evaluations),
    actionMatrix: model.matrix,
    conclusion
  };
}

/** The report as a document that Word and LibreOffice open. It has the same eight sections as the report on the page. */
export function reportToHtml(report: AIExecutiveReport, institution: string): string {
  const quant = report.quantitative;
  const qual = report.qualitative;
  const body = `<h2>I. Executive Summary</h2><p>${esc(report.executiveSummary)}</p>`
    + `<h2>II. Key Performance Indicators</h2>${table(['Indicator', 'Value', 'Status', 'Benchmark'], report.keyPerformanceIndicators.map(kpi => [kpi.metric, kpi.value, kpi.status, kpi.benchmark]))}`
    + `<h2>III. Quantitative Analysis</h2>${quant ? `<p>${esc(quant.intro)}</p>${table(['Rating', 'Frequency', 'Percentage'], quant.distribution.map((n, index) => [`${index + 1} – ${RATING_NAMES[index]}`, String(n), percentOf(n, quant.distribution.reduce((a, b) => a + b, 0))]))}${table(['Question or area', 'Weighted mean (of 5)', 'Verbal interpretation', `Target ${BENCHMARK.toFixed(1)}`], quant.questions.map(row => [row.question, row.mean.toFixed(2), verbalRating(row.mean), row.mean >= BENCHMARK ? 'Met' : 'Below target']))}<p>Verbal ranges of the weighted mean: ${VERBAL_SCALE.map(step => `${step.range} ${step.label}`).join('; ')}.</p>` : '<p><i>Not available.</i></p>'}`
    + `<h2>IV. Qualitative Analysis</h2>${qual ? `<p>${esc(qual.intro)}</p>${qual.themes.length ? `<p>Common themes: ${esc(qual.themes.join('; '))}.</p>` : ''}` : ''}${table(['Theme', 'Comment from a participant'], report.evidenceQuotes.map(item => [item.theme, `"${item.quote}"`]))}`
    + `<h2>V. Recurring Institutional Strengths</h2>${table(['Area', 'Finding', 'Evidence'], report.recurringStrengths.map(item => [item.topic, item.summary, item.sentimentRatio]))}`
    + `<h2>VI. Areas for Remediation / Interventions</h2>${report.criticalWeaknesses.length ? table(['Area', 'Finding', 'Severity'], report.criticalWeaknesses.map(item => [item.topic, item.summary, item.severity])) : '<p>All measured areas meet the target. No immediate remediation is required.</p>'}`
    + `<h2>VII. AI Strategic Recommendations &amp; Action Matrix</h2>${table(['Priority area', 'Findings', 'Recommended action', 'Expected impact', 'Responsible unit', 'Priority level'], (report.actionMatrix || []).map(row => [row.area, row.findings, row.action, row.impact, row.unit, row.priority]))}`
    + `<h2>VIII. Conclusion</h2><p>${esc(report.conclusion || '')}</p>`
    + `<p><i>${esc(report.policyNotice)}</i></p>`;
  return documentHtml(report.reportTitle, [`${institution}`, ...(report.scope ? [scopeLine(report.scope)] : []), `Date generated: ${report.generatedDate}`], body);
}

/** Opens the print dialog (print or save as PDF) for the report document only, not for the whole page. */
export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) { frame.remove(); return; }
  doc.open(); doc.write(html); doc.close();
  const finish = () => window.setTimeout(() => frame.remove(), 1000);
  frame.contentWindow?.addEventListener('afterprint', finish);
  window.setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); }, 250);
}

/** The line that states the exact counts of a report, shown on screen and in the document. */
export function scopeLine(scope: NonNullable<AIExecutiveReport['scope']>): string {
  const parts = [`Program: ${scope.program}`, `Submissions: ${scope.submissions}`];
  if (scope.targetParticipants && scope.targetParticipants > 0) {
    parts.push(`Target participants: ${scope.targetParticipants}`, `Response rate: ${Math.round((scope.submissions / scope.targetParticipants) * 100)}%`);
  }
  return parts.join(' · ');
}

/**
 * Makes the report agree with the program list: the number of submissions (and the target, when the program has one)
 * come from the recorded data, whoever wrote the text of the report. The Submissions indicator is replaced, not trusted.
 */
export function withExactCounts(report: AIExecutiveReport, scope: NonNullable<AIExecutiveReport['scope']>): AIExecutiveReport {
  const benchmark = scope.targetParticipants && scope.targetParticipants > 0 ? `Target ${scope.targetParticipants} participants` : '30 or more';
  const status: KPIItem['status'] = scope.targetParticipants && scope.targetParticipants > 0
    ? (scope.submissions / scope.targetParticipants >= 0.8 ? 'Excellent' : scope.submissions / scope.targetParticipants >= 0.5 ? 'Good' : 'Needs Attention')
    : (scope.submissions >= 30 ? 'Excellent' : scope.submissions >= 10 ? 'Good' : 'Needs Attention');
  const submissions: KPIItem = { metric: 'Submissions', value: String(scope.submissions), status, benchmark };
  const others = report.keyPerformanceIndicators.filter(kpi => !/submission|respondent|participants? evaluated/i.test(kpi.metric));
  return { ...report, scope, keyPerformanceIndicators: [submissions, ...others] };
}

/** The chosen program and the last generated report stay on this device, so they are still there after a refresh or a restart. */
const REPORT_STATE_KEY = 'slsu_ext_report_state_v1';
export interface SavedReportState {
  program: string;
  report: AIExecutiveReport | null;
  source: 'ai' | 'data';
  programName: string;
}
export const loadReportState = (): SavedReportState => {
  const empty: SavedReportState = { program: 'all', report: null, source: 'data', programName: '' };
  try {
    const raw = JSON.parse(localStorage.getItem(REPORT_STATE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return empty;
    const report = raw.report && typeof raw.report === 'object' && Array.isArray(raw.report.keyPerformanceIndicators) ? raw.report : null;
    return {
      program: typeof raw.program === 'string' && raw.program ? raw.program : 'all',
      report,
      source: raw.source === 'ai' ? 'ai' : 'data',
      programName: typeof raw.programName === 'string' ? raw.programName : ''
    };
  } catch { return empty; }
};
export const saveReportState = (state: SavedReportState) => {
  try { localStorage.setItem(REPORT_STATE_KEY, JSON.stringify(state)); } catch { /* storage may be full or blocked */ }
};
/** Called when the user signs out or the session ends, because the report contains participant comments. */
export const clearReportState = () => {
  try { localStorage.removeItem(REPORT_STATE_KEY); } catch { /* ignore */ }
};
