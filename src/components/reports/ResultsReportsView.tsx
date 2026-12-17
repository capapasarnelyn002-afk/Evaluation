import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Printer, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { AIExecutiveReport } from '../../types';
import { apiFetch } from '../../utils/api';
import { downloadQuestionnaire, downloadTables } from '../../utils/exportData';
import { monthlyResults, monthlyResultsTable } from '../../utils/monthlyResults';
import { BENCHMARK, RATING_NAMES, VERBAL_SCALE, verbalRating, buildLocalReport, loadReportState, printHtml, reportToHtml, saveReportState, scopeLine, withAnalysis, withExactCounts } from '../../utils/reportBuilder';
import { buildResultsModel, meanStatus } from '../../utils/resultsModel';
import { REPORT_TEMPLATE_URL } from '../../utils/wordLetterhead';
import { DownloadMenu } from '../admin/DownloadMenu';
import { BarChart, ColumnChart, StackedBar } from '../charts/ResultCharts';

const Section: React.FC<{ id: string; number: number; title: string; purpose: string; scope?: string; children: React.ReactNode }> = ({ id, number, title, purpose, scope, children }) => (
  <section aria-labelledby={id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
      <div>
        <h2 id={id} className="text-base font-bold text-[#0b2e5c]">{number}. {title}</h2>
        <p className="mt-0.5 text-xs text-slate-500">{purpose}</p>
      </div>
      {scope && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">{scope}</span>}
    </div>
    {children}
  </section>
);

const Card: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
  <div className="rounded-lg border border-slate-200 bg-white p-4">
    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-1 text-2xl font-bold tabular-nums text-[#0b2e5c]">{value}</p>
    {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
  </div>
);

const priorityStyle = (priority: string) => (priority === 'High' ? 'bg-red-100 text-red-800' : priority === 'Medium' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800');

export const ResultsReportsView: React.FC = () => {
  const { evaluations, activities, systemSettings, addToast } = useApp();
  const [saved] = useState(loadReportState);
  const [selectedId, setSelectedId] = useState(saved.program);
  // The program whose results are on the page; set only when the report is generated.
  const [programId, setProgramId] = useState<string | null>(saved.report ? saved.program : null);
  const [report, setReport] = useState<AIExecutiveReport | null>(saved.report);
  const [source, setSource] = useState<'ai' | 'data'>(saved.source);
  const [reportProgram, setReportProgram] = useState(saved.programName);
  const [busy, setBusy] = useState(false);

  // Only programs that have submissions can be reported on; the list shows each with its count.
  const programs = useMemo(() => activities.map(activity => ({ id: activity.id, title: activity.title, count: evaluations.filter(entry => entry.activityId === activity.id).length })).filter(option => option.count > 0), [activities, evaluations]);
  useEffect(() => {
    if (evaluations.length > 0 && selectedId !== 'all' && !programs.some(option => option.id === selectedId)) { setSelectedId('all'); setProgramId(null); }
  }, [selectedId, programs, evaluations.length]);
  useEffect(() => { saveReportState({ program: programId ?? selectedId, report, source, programName: reportProgram }); }, [programId, selectedId, report, source, reportProgram]);

  const activeId = programId ?? selectedId;
  const titleOf = (id: string) => (id === 'all' ? 'All programs with submissions' : activities.find(activity => activity.id === id)?.title || 'Selected program');
  const programTitle = activeId === 'all' ? 'All programs with submissions' : activities.find(activity => activity.id === activeId)?.title || 'Selected program';
  const scoped = useMemo(() => (activeId === 'all' ? evaluations : evaluations.filter(entry => entry.activityId === activeId)), [evaluations, activeId]);
  const model = useMemo(() => buildResultsModel({ evaluations, activities, programId: activeId, programTitle }), [evaluations, activities, activeId, programTitle]);
  const monthly = useMemo(() => monthlyResults(activeId === 'all' ? activities : activities.filter(activity => activity.id === activeId), scoped), [activities, activeId, scoped]);
  const sessions = useMemo(() => monthly.flatMap(result => result.sessions.map(session => ({ ...session, month: result.label }))), [monthly]);
  const scopeTag = `Program: ${activeId === 'all' ? 'All programs' : programTitle}`;

  const picked = useMemo(() => (selectedId === 'all' ? evaluations : evaluations.filter(entry => entry.activityId === selectedId)), [evaluations, selectedId]);
  const generate = async () => {
    if (!picked.length) return;
    setBusy(true);
    // Everything below is computed for the chosen program only, then shown.
    const chosenTitle = titleOf(selectedId);
    const chosenModel = buildResultsModel({ evaluations, activities, programId: selectedId, programTitle: chosenTitle });
    const scope = { program: chosenTitle, submissions: chosenModel.submissions, targetParticipants: chosenModel.target > 0 ? chosenModel.target : undefined };
    try {
      let aiReport: AIExecutiveReport | null = null;
      try {
        const response = await apiFetch('/api/ai/executive-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activityId: selectedId === 'all' ? undefined : selectedId, timeFrame: 'Academic Year 2025-2026' }) });
        if (response.ok) aiReport = ((await response.json()) as { report?: AIExecutiveReport }).report || null;
      } catch { /* the report is then built from the recorded data */ }
      const base = aiReport || buildLocalReport(picked, chosenModel.areas.map(area => ({ label: area.label, key: area.label, score: area.score })), chosenTitle, systemSettings.institutionName, new Date().toISOString().slice(0, 10));
      setReport(withAnalysis(withExactCounts(base, scope), chosenModel, picked));
      setSource(aiReport ? 'ai' : 'data'); setReportProgram(chosenTitle); setProgramId(selectedId);
      addToast({ type: 'success', title: 'Executive Report Generated', description: aiReport ? 'Written by the AI service; the counts, ratings and quoted comments come from the recorded data.' : 'Built from the recorded ratings and comments.' });
      window.setTimeout(() => document.getElementById('executive-report')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    } catch {
      addToast({ type: 'error', title: 'Report Generation Error', description: 'The report could not be created. Try again.' });
    } finally { setBusy(false); }
  };

  const total = model.distribution.reduce((sum, n) => sum + n, 0);
  const html = report ? reportToHtml(report, systemSettings.institutionName) : '';

  return (
    <div className="space-y-6 rounded-xl bg-slate-50 p-0 sm:p-1">
      {/* 4. AI-assisted executive report generator */}
      <Section id="sec-generator" number={1} title="AI-Assisted Executive Report Generator" purpose="Choose the program, then generate the report from the recorded submissions and comments.">
        <div className="flex flex-col gap-4 md:flex-row md:items-end">
          <label className="block flex-1 text-xs font-semibold text-slate-700">Evaluation Program
            <select value={selectedId} onChange={event => { setSelectedId(event.target.value); setProgramId(null); setReport(null); }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900">
              <option value="all">All programs with submissions ({evaluations.length})</option>
              {programs.map(option => <option key={option.id} value={option.id}>{option.title} ({option.count} submission{option.count === 1 ? '' : 's'})</option>)}
            </select>
          </label>
          <p className="text-sm font-semibold text-slate-700 md:pb-2">Total available responses: <span className="tabular-nums">{picked.length}</span></p>
          <button onClick={() => void generate()} disabled={busy || !picked.length} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#0b2e5c] px-4 text-sm font-bold text-white hover:bg-[#08234a] disabled:opacity-50">
            <Sparkles className="h-4 w-4" aria-hidden="true" />{busy ? 'Generating report…' : 'Generate Executive Report'}
          </button>
        </div>

        {report && (
          <article id="executive-report" className="mt-6 space-y-6 border-t border-slate-200 pt-6">
            <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Official synthesis report</span>
                <h3 className="mt-1 text-lg font-bold text-slate-900">{report.reportTitle}</h3>
                <p className="mt-0.5 text-xs text-slate-500">{report.scope ? scopeLine(report.scope) : `Program: ${reportProgram}`} · Date generated: {report.generatedDate} · {source === 'ai' ? 'Written by the AI service' : 'Built from the recorded data'}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 print:hidden">
                <button onClick={() => void downloadQuestionnaire(html, `Executive Report ${reportProgram}`, REPORT_TEMPLATE_URL)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"><Download className="h-4 w-4" aria-hidden="true" />Download Report (Word)</button>
                <button onClick={() => printHtml(html)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"><Printer className="h-4 w-4" aria-hidden="true" />Print / Save as PDF</button>
              </div>
            </header>

            <ReportBlock title="I. Executive Summary"><p className="text-sm leading-relaxed text-slate-700">{report.executiveSummary}</p></ReportBlock>
            <ReportBlock title="II. Key Performance Indicators">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{report.keyPerformanceIndicators.map(kpi => (
                <div key={kpi.metric} className="rounded-lg border border-slate-200 p-3 text-xs"><span className="block truncate text-slate-500" title={kpi.metric}>{kpi.metric}</span><span className="my-1 block text-lg font-bold tabular-nums text-slate-900">{kpi.value}</span><span className="font-semibold text-[#0b2e5c]">{kpi.status}</span><span className="block text-slate-400">{kpi.benchmark}</span></div>))}</div>
            </ReportBlock>
            <ReportBlock title="III. Quantitative Analysis">
              {report.quantitative && (<>
                <p className="mb-2 text-sm text-slate-700">{report.quantitative.intro}</p>
                <SimpleTable head={['Rating', 'Frequency', 'Percentage']} rows={report.quantitative.distribution.map((n, index, all) => { const sum = all.reduce((a, b) => a + b, 0); return [`${index + 1} – ${RATING_NAMES[index]}`, String(n), `${sum ? Math.round((n / sum) * 100) : 0}%`]; })} />
                <div className="mt-3"><SimpleTable head={['Question or area', 'Weighted mean (of 5)', 'Verbal interpretation', `Target ${BENCHMARK.toFixed(1)}`]} rows={report.quantitative.questions.map(row => [row.question, row.mean.toFixed(2), verbalRating(row.mean), row.mean >= BENCHMARK ? 'Met' : 'Below target'])} /></div>
              </>)}
            </ReportBlock>
            <ReportBlock title="IV. Qualitative Analysis">
              {report.qualitative && <p className="mb-2 text-sm text-slate-700">{report.qualitative.intro}{report.qualitative.themes.length > 0 && ` Common themes: ${report.qualitative.themes.join('; ')}.`}</p>}
              {report.evidenceQuotes.length ? <ul className="space-y-1.5 text-xs text-slate-700">{report.evidenceQuotes.map((item, index) => <li key={index} className="rounded border border-slate-200 bg-slate-50 p-2"><span className="font-semibold">{item.theme}:</span> “{item.quote}”</li>)}</ul> : <p className="text-xs text-slate-500">No written comments were recorded.</p>}
            </ReportBlock>
            <ReportBlock title="V. Recurring Institutional Strengths">
              {report.recurringStrengths.length ? <ul className="space-y-1.5 text-xs">{report.recurringStrengths.map((item, index) => <li key={index} className="rounded border border-emerald-200 bg-emerald-50/60 p-2"><span className="font-semibold text-slate-900">{item.topic}</span> <span className="font-bold text-emerald-900">{item.sentimentRatio}</span><span className="block text-slate-600">{item.summary}</span></li>)}</ul> : <p className="text-xs text-slate-500">None recorded.</p>}
            </ReportBlock>
            <ReportBlock title="VI. Areas for Remediation / Interventions">
              {report.criticalWeaknesses.length ? <ul className="space-y-1.5 text-xs">{report.criticalWeaknesses.map((item, index) => <li key={index} className="rounded border border-amber-200 bg-amber-50/60 p-2"><span className="font-semibold text-slate-900">{item.topic}</span> <span className="font-bold text-amber-900">{item.severity} priority</span><span className="block text-slate-600">{item.summary}</span></li>)}</ul> : <p className="text-sm text-emerald-900">All measured areas meet the target. No immediate remediation is required.</p>}
            </ReportBlock>
            <ReportBlock title="VII. AI Strategic Recommendations & Action Matrix"><MatrixTable rows={report.actionMatrix || []} /></ReportBlock>
            <ReportBlock title="VIII. Conclusion"><p className="text-sm leading-relaxed text-slate-700">{report.conclusion}</p></ReportBlock>
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">{report.policyNotice}</p>
          </article>
        )}
      </Section>

      {programId !== null && (<>
      {/* 1. Executive summary */}
      <Section id="sec-summary" number={2} title="Executive Summary" purpose="The main figures of the evaluations at a glance." scope={scopeTag}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card label="Total submissions" value={String(model.submissions)} />
          <Card label="Response rate" value={model.responseRate !== null ? `${model.responseRate}%` : '—'} hint={model.responseRate === null ? 'Set the target participants of the activity' : `${model.submissions} of ${model.target} targeted`} />
          <Card label="Overall mean rating" value={model.mean !== null ? `${model.mean.toFixed(2)} / 5` : '—'} hint={model.mean !== null ? `${meanStatus(model.mean)} (target ${BENCHMARK.toFixed(1)})` : 'No ratings yet'} />
          <Card label="Total target participants" value={model.target > 0 ? String(model.target) : 'Not set'} />
        </div>
        <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-700">{model.summary}</p>
      </Section>

      {/* 2. Evaluation analytics */}
      <Section id="sec-analytics" number={3} title="Evaluation Analytics" purpose="How the ratings and the comments are distributed." scope={scopeTag}>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-bold text-slate-900">A. Rating Distribution</h3>
            <ColumnChart title="Number of responses per rating" items={model.distribution.map((n, index) => ({ label: `${index + 1} – ${RATING_NAMES[index]}`, value: n, note: total ? `${Math.round((n / total) * 100)}%` : '0%' }))} />
            <p className="mt-1 text-xs text-slate-500">{total} rating{total === 1 ? '' : 's'} counted in all rating questions (frequency and percentage).</p>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-bold text-slate-900">B. Sentiment of the Comments</h3>
            <StackedBar title="Sentiment of the comments" parts={[
              { label: 'Positive', value: model.sentiment.positive, colour: '#15803d' },
              { label: 'Neutral', value: model.sentiment.neutral, colour: '#94a3b8' },
              { label: 'Negative', value: model.sentiment.negative, colour: '#b91c1c' }
            ]} />
          </div>
        </div>
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-bold text-slate-900">C. Average Rating per Question</h3>
          <p className="mb-2 text-xs text-slate-500">Weighted mean on the 5-point scale. Verbal ranges: {VERBAL_SCALE.map(step => `${step.range} ${step.label}`).join(' · ')}.</p>
          {model.areas.length ? <BarChart title="Average rating per question" max={5} target={BENCHMARK} items={model.areas.map(area => ({ label: area.label, value: area.score, note: verbalRating(area.score) }))} /> : <p className="text-sm text-slate-500">No ratings recorded yet.</p>}
        </div>
      </Section>

      {/* 3. Institutional performance */}
      <Section id="sec-performance" number={4} title="Institutional Performance" purpose={`Areas at or above, and below, the ${BENCHMARK.toFixed(1)} target.`} scope={scopeTag}>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-emerald-900"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />A. Recurring Institutional Strengths</h3>
            {model.strengths.length ? (
              <ul className="space-y-2">{model.strengths.map(item => (
                <li key={item.label} className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
                  <div className="flex items-baseline justify-between gap-3"><span className="font-semibold text-slate-900">{item.label}</span><span className="font-bold tabular-nums text-emerald-900">{item.score.toFixed(2)} / 5</span></div>
                  <p className="mt-1 text-slate-600">{item.text}</p>
                </li>))}</ul>
            ) : <p className="text-sm text-slate-500">{model.areas.length ? `No area has reached the ${BENCHMARK.toFixed(1)} target yet.` : 'No ratings recorded yet.'}</p>}
          </div>
          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-amber-900"><AlertTriangle className="h-4 w-4" aria-hidden="true" />B. Areas for Remediation / Interventions</h3>
            {model.remediation.length ? (
              <ul className="space-y-2">{model.remediation.map(item => (
                <li key={item.label} className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs">
                  <div className="flex items-baseline justify-between gap-3"><span className="font-semibold text-slate-900">{item.label}</span><span className="font-bold tabular-nums text-amber-900">{item.score.toFixed(2)} / 5</span></div>
                  <p className="mt-1 text-slate-600">{item.text}</p>
                </li>))}</ul>
            ) : <p className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-sm text-emerald-900">{model.areas.length ? `All areas meet the ${BENCHMARK.toFixed(1)} target. No immediate remediation is required.` : 'No ratings recorded yet.'}</p>}
          </div>
        </div>
      </Section>

      {/* 5. Monthly results */}
      <Section id="sec-monthly" number={5} title="Monthly Results of the Training Sessions" purpose="Each session is counted in the month of its date, from the recorded evaluations." scope={scopeTag}>
        {sessions.length === 0 ? <p className="text-sm text-slate-500">No training sessions yet.</p> : (<>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div><h3 className="mb-2 text-sm font-bold text-slate-900">Evaluations per month</h3><ColumnChart title="Evaluations per month" items={monthly.map(result => ({ label: result.label, value: result.evaluations }))} /></div>
            <div><h3 className="mb-2 text-sm font-bold text-slate-900">Mean rating per month (of 5)</h3><ColumnChart title="Mean rating per month" max={5} digits={2} items={monthly.map(result => ({ label: result.label, value: result.meanRating ?? 0, note: result.meanRating === null ? 'no ratings' : undefined }))} /></div>
          </div>
          <div className="mt-5 flex justify-end"><DownloadMenu label="Download Monthly Results" csvLabel="CSV, monthly results" onDownload={async format => { await downloadTables([monthlyResultsTable(monthly)], format, 'Monthly results', 1); }} /></div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-xs">
              <thead><tr className="bg-slate-50 text-left text-slate-600"><th className="border border-slate-200 p-2">Training Session</th><th className="border border-slate-200 p-2">Date</th><th className="border border-slate-200 p-2 text-right">Evaluations</th><th className="border border-slate-200 p-2 text-right">Students</th><th className="border border-slate-200 p-2 text-right">Outsiders</th><th className="border border-slate-200 p-2 text-right">Mean (of 5)</th></tr></thead>
              <tbody>{sessions.map(session => (
                <tr key={session.activityId}><td className="border border-slate-200 p-2 font-medium text-slate-900">{session.title}</td><td className="border border-slate-200 p-2">{session.date}</td><td className="border border-slate-200 p-2 text-right tabular-nums">{session.evaluations}</td><td className="border border-slate-200 p-2 text-right tabular-nums">{session.students}</td><td className="border border-slate-200 p-2 text-right tabular-nums">{session.outsiders}</td><td className="border border-slate-200 p-2 text-right tabular-nums">{session.meanRating !== null ? session.meanRating.toFixed(2) : '–'}</td></tr>))}</tbody>
            </table>
          </div>
        </>)}
      </Section>

      {/* 6. Action matrix */}
      <Section id="sec-matrix" number={6} title="AI Strategic Recommendations & Action Matrix" purpose="Each recommendation rests on a measured finding of the evaluations above." scope={scopeTag}>
        <MatrixTable rows={model.matrix} />
      </Section>
      </>)}
    </div>
  );
};

const ReportBlock: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div><h4 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-900">{title}</h4>{children}</div>
);

const SimpleTable: React.FC<{ head: string[]; rows: string[][] }> = ({ head, rows }) => (
  <div className="overflow-x-auto"><table className="w-full min-w-[320px] border-collapse text-xs">
    <thead><tr className="bg-slate-50 text-left text-slate-600">{head.map(cell => <th key={cell} className="border border-slate-200 p-2">{cell}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, i) => <td key={i} className="border border-slate-200 p-2">{cell}</td>)}</tr>)}</tbody>
  </table></div>
);

const MatrixTable: React.FC<{ rows: NonNullable<AIExecutiveReport['actionMatrix']> }> = ({ rows }) => (
  <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-collapse text-xs">
    <thead><tr className="bg-slate-50 text-left text-slate-600"><th className="border border-slate-200 p-2">Priority Area</th><th className="border border-slate-200 p-2">Findings</th><th className="border border-slate-200 p-2">Recommended Action</th><th className="border border-slate-200 p-2">Expected Impact</th><th className="border border-slate-200 p-2">Responsible Unit</th><th className="border border-slate-200 p-2">Priority Level</th></tr></thead>
    <tbody>{rows.map((row, index) => (
      <tr key={index}><td className="border border-slate-200 p-2 font-semibold text-slate-900">{row.area}</td><td className="border border-slate-200 p-2">{row.findings}</td><td className="border border-slate-200 p-2">{row.action}</td><td className="border border-slate-200 p-2">{row.impact}</td><td className="border border-slate-200 p-2">{row.unit}</td><td className="border border-slate-200 p-2"><span className={`rounded px-2 py-0.5 font-bold ${priorityStyle(row.priority)}`}>{row.priority}</span></td></tr>))}</tbody>
  </table></div>
);
