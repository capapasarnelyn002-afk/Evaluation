import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationSubmission } from '../types';
import { buildLocalReport, reportToHtml } from './reportBuilder.ts';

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
  assert.ok(html.includes('I. Executive Summary') && html.includes('V. Recommendations'));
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
