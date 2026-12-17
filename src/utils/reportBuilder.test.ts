import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationSubmission } from '../types';
import type { Activity } from '../types';
import { buildLocalReport, reportToHtml, verbalRating, withAnalysis } from './reportBuilder.ts';
import { buildResultsModel } from './resultsModel.ts';

const evalOf = (rating: number, overall: 'positive' | 'neutral' | 'negative', topics: string[], text = ''): EvaluationSubmission => ({
  id: String(Math.random()), activityId: 'a1', participantName: 'Secret Name', participantEmail: 'secret@x.test', participantCategory: 'community_member', controlNumber: 'C', verificationMethod: 'public_link',
  coreRatings: {} as never, specificRatings: {}, meanRating: rating, comments: { strengths: text, improvements: '', suggestions: '' }, sentiment: { overall, score: 0, topics, concernUrgency: 'low' }, submissionSource: 'online', submittedAt: '2026-12-01', verified: false, consentAccepted: true
} as unknown as EvaluationSubmission);

const dims = [{ label: 'Overall Satisfaction', key: 'satisfaction', score: 4.5 }, { label: 'Facilities & Logistics', key: 'facilities', score: 3.2 }, { label: 'Time Management', key: 'timeManagement', score: null }];

test('the report numbers come from the data and nothing else', () => {
  const report = buildLocalReport([evalOf(5, 'positive', ['speaker_mastery'], 'Great trainer'), evalOf(3, 'negative', ['facilities'], 'The room was hot'), evalOf(4, 'positive', ['speaker_mastery'])], dims, 'Seminar', 'SLSU', '2026-12-17');
  assert.ok(report.executiveSummary.includes('3 evaluation submissions were recorded for Seminar'));
  assert.ok(report.executiveSummary.includes('mean rating is 4.00'));
  assert.ok(report.executiveSummary.includes('2 positive, 0 neutral, 1 negative'));
  assert.equal(report.keyPerformanceIndicators.find(kpi => kpi.metric === 'Facilities & Logistics')?.status, 'Needs Attention');
  assert.equal(report.keyPerformanceIndicators.some(kpi => kpi.metric === 'Time Management'), false);
  assert.equal(report.criticalWeaknesses[0].topic, 'Facilities & Logistics');
  assert.equal(report.criticalWeaknesses[0].severity, 'Medium');
  assert.equal(report.aiActionableRecommendations[0].category, 'Logistics & Facilities');
  assert.ok(report.evidenceQuotes.some(entry => entry.quote === 'The room was hot'));
});

test('a program that meets every target gets a sustain recommendation, not invented problems', () => {
  const report = buildLocalReport([evalOf(5, 'positive', [])], [{ label: 'Overall Satisfaction', key: 'satisfaction', score: 4.8 }], 'Seminar', 'SLSU', '2026-12-17');
  assert.equal(report.criticalWeaknesses.length, 0);
  assert.equal(report.aiActionableRecommendations[0].priority, 'Low');
});

test('the downloadable document holds the sections, escapes text and leaves out participant identities', () => {
  const report = buildLocalReport([evalOf(4, 'positive', [], '<b>nice</b> & good')], dims, 'Seminar <A>', 'SLSU', '2026-12-17');
  const html = reportToHtml(report, 'SLSU');
  assert.ok(html.includes('I. Executive Summary') && html.includes('VII. AI Strategic Recommendations') && html.includes('VIII. Conclusion'));
  assert.ok(html.includes('Seminar &lt;A&gt;') && html.includes('&lt;b&gt;nice&lt;/b&gt; &amp; good'));
  assert.equal(html.includes('Secret Name') || html.includes('secret@x.test'), false);
});

test('the report states the same submission count and target as the program list, whoever wrote its text', async () => {
  const { withExactCounts, scopeLine } = await import('./reportBuilder.ts');
  const report = buildLocalReport([evalOf(4, 'positive', [])], dims, 'Seminar', 'SLSU', '2026-12-17');
  const ai = { ...report, keyPerformanceIndicators: [{ metric: 'Total participants evaluated', value: '999', status: 'Good' as const, benchmark: 'x' }, ...report.keyPerformanceIndicators.filter(kpi => kpi.metric !== 'Submissions')] };
  const fixed = withExactCounts(ai, { program: 'Seminar', submissions: 12, targetParticipants: 20 });
  assert.deepEqual(fixed.keyPerformanceIndicators[0], { metric: 'Submissions', value: '12', status: 'Good', benchmark: 'Target 20 participants' });
  assert.equal(fixed.keyPerformanceIndicators.filter(kpi => /submission|participants evaluated/i.test(kpi.metric)).length, 1);
  assert.equal(scopeLine(fixed.scope!), 'Program: Seminar · Submissions: 12 · Target participants: 20 · Response rate: 60%');
  assert.ok(reportToHtml(fixed, 'SLSU').includes('Submissions: 12'));
  assert.equal(scopeLine({ program: 'All', submissions: 5 }), 'Program: All · Submissions: 5');
});

const activity = (id: string, target: number) => ({ id, title: `Activity ${id}`, date: '2026-12-01', totalTargetParticipants: target } as unknown as Activity);
const rated = (activityId: string, a: number, b: number, sentiment: 'positive' | 'neutral' | 'negative' = 'neutral', comment = '') => ({
  ...evalOf((a + b) / 2, sentiment, [], comment), activityId,
  formSnapshot: { sections: [{ questions: [{ id: 'q1', label: 'Clear training', type: 'rating_scale' }, { id: 'q2', label: 'Good venue', type: 'rating_scale' }] }] },
  customAnswers: { q1: a, q2: b }, specificRatings: { q1: a, q2: b }
} as unknown as EvaluationSubmission);

test('the page model counts the cards, the lists and the matrix from the same records, per program', () => {
  const all = [rated('a1', 5, 3, 'positive', 'Great trainer'), rated('a1', 4, 3), rated('a2', 5, 5, 'negative')];
  const model = buildResultsModel({ evaluations: all, activities: [activity('a1', 10), activity('a2', 0), activity('a3', 99)], programId: 'a1', programTitle: 'Activity a1' });
  assert.deepEqual([model.submissions, model.target, model.responseRate, model.mean], [2, 10, 20, 3.75]);
  assert.deepEqual(model.distribution, [0, 0, 2, 1, 1]);
  assert.deepEqual(model.areas.map(area => [area.label, area.score]), [['Clear training', 4.5], ['Good venue', 3]]);
  assert.deepEqual(model.strengths.map(item => item.label), ['Clear training']);
  assert.deepEqual(model.remediation.map(item => item.label), ['Good venue']);
  assert.deepEqual(model.matrix.map(row => [row.area, row.priority]), [['Good venue', 'Medium'], ['Participation', 'Medium']]);
  assert.ok(model.summary.includes('highest-rated area is Clear training (4.50) and the lowest-rated area is Good venue (3.00)'));
  // all programs: the target only counts programs that have submissions
  const everyone = buildResultsModel({ evaluations: all, activities: [activity('a1', 10), activity('a2', 0), activity('a3', 99)], programId: 'all', programTitle: 'All' });
  assert.deepEqual([everyone.submissions, everyone.target, everyone.sentiment.negative], [3, 10, 1]);
});

test('when every area meets the target the matrix says to keep monitoring, and nothing is invented', () => {
  const model = buildResultsModel({ evaluations: [rated('a1', 5, 4)], activities: [activity('a1', 0)], programId: 'all', programTitle: 'All' });
  assert.equal(model.remediation.length, 0);
  assert.equal(model.responseRate, null);
  assert.equal(model.matrix.length, 1);
  assert.equal(model.matrix[0].action, 'Maintain current practices and continue evaluation monitoring.');
  const empty = buildResultsModel({ evaluations: [], activities: [], programId: 'all', programTitle: 'None' });
  assert.deepEqual([empty.submissions, empty.mean, empty.matrix[0].area], [0, null, 'Ratings']);
});

test('the generated report has the eight sections, real quotes and the counted analysis, whoever wrote the text', () => {
  const evaluations = [rated('a1', 5, 3, 'positive', 'Great trainer'), rated('a1', 4, 3, 'negative', 'The room was hot')];
  const model = buildResultsModel({ evaluations, activities: [activity('a1', 4)], programId: 'a1', programTitle: 'Seminar' });
  const base = buildLocalReport(evaluations, model.areas.map(area => ({ label: area.label, key: area.label, score: area.score })), 'Seminar', 'SLSU', '2026-12-17');
  const fabricated = { ...base, evidenceQuotes: [{ quote: 'Invented by the AI', theme: 'x' }] };
  const report = withAnalysis(fabricated, model, evaluations);
  assert.deepEqual(report.evidenceQuotes.map(item => item.quote), ['Great trainer', 'The room was hot']);
  assert.deepEqual(report.quantitative?.distribution, [0, 0, 2, 1, 1]);
  assert.ok(report.conclusion?.includes('overall weighted mean rating of 3.75'));
  const html = reportToHtml(report, 'SLSU');
  for (const heading of ['I. Executive Summary', 'II. Key Performance Indicators', 'III. Quantitative Analysis', 'IV. Qualitative Analysis', 'V. Recurring Institutional Strengths', 'VI. Areas for Remediation', 'VII. AI Strategic Recommendations', 'VIII. Conclusion']) assert.ok(html.includes(heading), heading);
  assert.equal(html.includes('Invented by the AI'), false);
  assert.ok(html.includes('Very Good') && html.includes('Percentage') && html.includes('4.21 – 5.00 Excellent'));
});

test('the verbal ranges are the ones of the manuscript', () => {
  const labels = [5, 4.21, 4.2, 3.41, 3.4, 2.61, 2.6, 1.81, 1.8, 1].map(verbalRating);
  assert.deepEqual(labels, ['Excellent', 'Excellent', 'Very Good', 'Very Good', 'Good', 'Good', 'Fair', 'Fair', 'Poor', 'Poor']);
});
