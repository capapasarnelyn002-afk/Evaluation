import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { UserRole, EvaluationSubmission, AIExecutiveReport } from '../../types';
import { 
  FileSpreadsheet, 
  Settings, 
  Download, 
  Search, 
  Plus, 
  Lock, 
  CheckCircle2, 
  AlertTriangle, 
  ArrowUpDown, 
  Save, 
  Eye, 
  EyeOff,
  Sparkles,
  Send,
  RefreshCw,
  Printer,
  Trash2,
  KeyRound
} from 'lucide-react';
import { PARTICIPANT_CATEGORIES_DISPLAY } from '../../data/seedData';
import { apiFetch } from '../../utils/api';
import { AdminMonitoringOverview } from '../admin/AdminMonitoringOverview';
import { ActivitiesWithBuilder } from '../admin/ActivitiesWithBuilder';
import { buildLocalReport, reportToHtml, scopeLine, withExactCounts, loadReportState, saveReportState } from '../../utils/reportBuilder';
import { downloadQuestionnaire, downloadTables } from '../../utils/exportData';
import { monthlyResults, monthlyResultsTable } from '../../utils/monthlyResults';
import { questionAverages, ratingCounts } from '../../utils/questionRatings';
import { BarChart, ChartCard, ColumnChart, StackedBar } from '../charts/ResultCharts';
import { DownloadMenu } from '../admin/DownloadMenu';
const ScannerView = lazy(() => import('../scanner/ScannerView').then(module => ({ default: module.ScannerView })));
const LoginPageManager = lazy(() => import('../admin/LoginPageManager').then(m => ({ default: m.LoginPageManager })));
const WebsiteAppearanceManager = lazy(() => import('../admin/WebsiteAppearanceManager').then(m => ({ default: m.WebsiteAppearanceManager })));
import { AdminAccountView } from '../admin/AdminAccountView';

type SortField = 'date' | 'rating' | 'control';
type SortOrder = 'asc' | 'desc';

export const AdminDashboardView: React.FC = () => {
  const { 
    currentView, setCurrentView, 
    users, 
    updateUserRole, 
    createUserAccount, 
    deleteUserAccount,
    resetUserPassword,
    evaluations, 
    activities, 
    auditLogs, 
    maskPII, 
    setMaskPII, 
    logAuditAction, 
    updateFollowUpStatus, 
    exportDataAsCSV, 
    systemSettings, 
    updateSystemSettings,
    addToast
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [unmaskTarget, setUnmaskTarget] = useState<EvaluationSubmission | null>(null);
  const [unmaskReason, setUnmaskReason] = useState('');
  const [unmaskedIds, setUnmaskedIds] = useState<Record<string, boolean>>({});

  // Submissions filters
  const [savedReport] = useState(loadReportState);
  const [selectedActivityFilter, setSelectedActivityFilter] = useState<string>(savedReport.program);
  const [selectedSentimentFilter, setSelectedSentimentFilter] = useState<string>('all');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

  // User management modal
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('participant');
  const [newUserDept, setNewUserDept] = useState('Faculty of Computer Studies and Information Technology (FCSIT)');
  const [newUserTitle, setNewUserTitle] = useState('Community Beneficiary');
  const [isCreatingUser, setIsCreatingUser] = useState(false);

  // System Settings state
  const [settingsForm, setSettingsForm] = useState(systemSettings);
  // Settings arrive from the server after this view mounts, so keep the form in step with them.
  useEffect(() => { setSettingsForm(systemSettings); }, [systemSettings]);

  // Follow-up status edit modal
  const [statusTarget, setStatusTarget] = useState<EvaluationSubmission | null>(null);
  const [statusVal, setStatusVal] = useState<'none' | 'pending' | 'in_progress' | 'resolved'>('none');
  const [statusNotes, setStatusNotes] = useState('');

  // AI Executive Report State
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [aiReport, setAiReport] = useState<AIExecutiveReport | null>(savedReport.report);
  const [reportSource, setReportSource] = useState<'ai' | 'data'>(savedReport.source);
  const [reportProgram, setReportProgram] = useState(savedReport.programName);
  
  // AI Quick Query State
  const [quickQuestion, setQuickQuestion] = useState('');
  const [quickAnswer, setQuickAnswer] = useState<string | null>(null);
  const [isAskingAi, setIsAskingAi] = useState(false);

  // Metrics
  const reportEvaluations = selectedActivityFilter === 'all'
    ? evaluations
    : evaluations.filter(evaluation => evaluation.activityId === selectedActivityFilter);
  // Only programs that have submissions can be reported on, so the list shows those programs with their counts.
  const programOptions = activities
    .map(activity => ({ id: activity.id, title: activity.title, count: evaluations.filter(evaluation => evaluation.activityId === activity.id).length }))
    .filter(option => option.count > 0);
  useEffect(() => {
    if (evaluations.length > 0 && selectedActivityFilter !== 'all' && !programOptions.some(option => option.id === selectedActivityFilter)) setSelectedActivityFilter('all');
  }, [selectedActivityFilter, programOptions.map(option => option.id).join('|')]);
  useEffect(() => {
    saveReportState({ program: selectedActivityFilter, report: aiReport, source: reportSource, programName: reportProgram });
  }, [selectedActivityFilter, aiReport, reportSource, reportProgram]);
  const reportDimensions = [
    { label: 'Overall Satisfaction', key: 'satisfaction', match: 'satisfied' },
    { label: 'Attainment of Objectives', key: 'objectives', match: 'objectives' },
    { label: 'Content Relevance & Utility', key: 'relevance', match: 'relevant' },
    { label: 'Facilities & Logistics', key: 'facilities', match: 'facilities' },
    { label: 'Time Management', key: 'timeManagement', match: 'time management' },
    { label: 'Program Organization', key: 'organization', match: 'organization' }
  ].map(dimension => {
    const scores = reportEvaluations.flatMap(evaluation => {
      const coreScore = Number((evaluation.coreRatings as Record<string, unknown> | undefined)?.[dimension.key]);
      if (Number.isFinite(coreScore) && coreScore > 0) return [coreScore];
      const question = evaluation.formSnapshot?.sections
        .flatMap(section => section.questions)
        .find(item => item.label.toLowerCase().includes(dimension.match));
      const formScore = question
        ? Number(evaluation.customAnswers?.[question.id] ?? evaluation.specificRatings?.[question.id])
        : Number.NaN;
      return Number.isFinite(formScore) && formScore > 0 ? [formScore] : [];
    });
    return {
      ...dimension,
      score: scores.length > 0
        ? Number((scores.reduce((total, score) => total + score, 0) / scores.length).toFixed(2))
        : null
    };
  }).filter(dimension => dimension.score !== null);
  // The five fixed dimensions only match forms that use those exact words. Any other form (a scanned paper, a Word form,
  // a custom form) is shown question by question, so its ratings are never left out of the results.
  const questionDimensions = useMemo(() => questionAverages(reportEvaluations), [reportEvaluations]);
  const resultDimensions = questionDimensions.length > reportDimensions.length ? questionDimensions : reportDimensions;

  // Filter submissions
  const filteredSubmissions = evaluations.filter(sub => {
    const act = activities.find(a => a.id === sub.activityId);
    const actTitle = act ? act.title.toLowerCase() : '';
    const query = searchQuery.toLowerCase();
    
    const matchesSearch = 
      sub.controlNumber.toLowerCase().includes(query) ||
      sub.participantName.toLowerCase().includes(query) ||
      sub.participantEmail.toLowerCase().includes(query) ||
      actTitle.includes(query);

    const matchesActivity = selectedActivityFilter === 'all' || sub.activityId === selectedActivityFilter;
    const matchesSentiment = selectedSentimentFilter === 'all' || sub.sentiment.overall === selectedSentimentFilter;

    return matchesSearch && matchesActivity && matchesSentiment;
  }).sort((a, b) => {
    if (sortField === 'date') {
      const dateA = new Date(a.submittedAt).getTime();
      const dateB = new Date(b.submittedAt).getTime();
      return sortOrder === 'asc' ? dateA - dateB : dateB - dateA;
    }
    if (sortField === 'rating') {
      return sortOrder === 'asc' ? a.meanRating - b.meanRating : b.meanRating - a.meanRating;
    }
    if (sortField === 'control') {
      return sortOrder === 'asc' 
        ? a.controlNumber.localeCompare(b.controlNumber)
        : b.controlNumber.localeCompare(a.controlNumber);
    }
    return 0;
  });

  const handleUnmaskRequest = (sub: EvaluationSubmission) => {
    setUnmaskTarget(sub);
    setUnmaskReason('');
  };

  const handleConfirmUnmask = async () => {
    if (!unmaskTarget || !unmaskReason.trim()) return;

    const logged = await logAuditAction(
      'UNMASK_BENEFICIARY_PII',
      unmaskTarget.id,
      unmaskReason.trim(),
      unmaskTarget.controlNumber
    );
    if (!logged) return;

    setUnmaskedIds(prev => ({ ...prev, [unmaskTarget.id]: true }));
    setUnmaskTarget(null);
    setUnmaskReason('');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateSystemSettings(settingsForm);
  };

  const handleOpenStatusModal = (sub: EvaluationSubmission) => {
    setStatusTarget(sub);
    setStatusVal(sub.adminFollowUpStatus || 'none');
    setStatusNotes(sub.adminNotes || '');
  };

  const handleSaveStatus = async () => {
    if (!statusTarget) return;
    if (await updateFollowUpStatus(statusTarget.id, statusVal, statusNotes)) {
      setStatusTarget(null);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingUser || !newUserName.trim() || !newUserEmail.trim()) return;
    setIsCreatingUser(true);
    try {
      const created = await createUserAccount({
        name: newUserName.trim(),
        email: newUserEmail.trim(),
        role: newUserRole,
        department: newUserDept,
        title: newUserTitle,
        status: 'active'
      });
      if (!created) return;

      setShowAddUserModal(false);
      setNewUserName('');
      setNewUserEmail('');
    } finally {
      setIsCreatingUser(false);
    }
  };

  const handleDeleteUser = async (uId: string, uName: string) => {
    if (confirm(`Deactivate user account "${uName}"? Their evaluation history will be retained.`)) {
      await deleteUserAccount(uId);
    }
  };

  const handleResetPassword = async (uId: string, uName: string) => {
    await resetUserPassword(uId);
  };

  const handleGenerateReport = async () => {
    if (reportEvaluations.length === 0) return;
    setIsGeneratingReport(true);
    const program = selectedActivityFilter === 'all' ? 'All programs with submissions' : (activities.find(activity => activity.id === selectedActivityFilter)?.title || 'Selected program');
    const today = new Date().toISOString().slice(0, 10);
    // The same numbers as the program list: submissions of the chosen program, and its target when it has one.
    const targetParticipants = selectedActivityFilter === 'all'
      ? programOptions.reduce((sum, option) => sum + (Number(activities.find(activity => activity.id === option.id)?.totalTargetParticipants) || 0), 0)
      : Number(activities.find(activity => activity.id === selectedActivityFilter)?.totalTargetParticipants) || 0;
    const scope = { program, submissions: reportEvaluations.length, targetParticipants: targetParticipants > 0 ? targetParticipants : undefined };
    try {
      let aiResult: { report: AIExecutiveReport; source?: string } | null = null;
      try {
        const res = await apiFetch('/api/ai/executive-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ activityId: selectedActivityFilter === 'all' ? undefined : selectedActivityFilter, timeFrame: 'Academic Year 2025-2026' })
        });
        if (res.ok) aiResult = await res.json();
      } catch { /* the report is then built from the recorded data */ }

      if (aiResult?.report) {
        setAiReport(withExactCounts(aiResult.report, scope)); setReportSource('ai'); setReportProgram(program);
        addToast({ type: 'success', title: 'Executive Report Generated', description: 'Written by the AI service from the recorded submissions. Use Download report (Word, SLSU letterhead) to save it.' });
      } else {
        const report = buildLocalReport(reportEvaluations, resultDimensions, program, systemSettings.institutionName, today);
        setAiReport(withExactCounts(report, scope)); setReportSource('data'); setReportProgram(program);
        addToast({ type: 'success', title: 'Executive Report Generated', description: 'Built from the recorded ratings and comments. Use Download report (Word, SLSU letterhead) to save it.' });
      }
      window.setTimeout(() => document.getElementById('executive-report')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    } catch (err) {
      console.error('Failed to generate report:', err);
      addToast({ type: 'error', title: 'Report Generation Error', description: 'The report could not be created. Try again.' });
    } finally {
      setIsGeneratingReport(false);
    }
  };

  const handleAskAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickQuestion.trim() || reportEvaluations.length === 0) return;
    setIsAskingAi(true);
    setQuickAnswer(null);

    try {
      const res = await apiFetch('/api/ai/quick-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: quickQuestion })
      });
      if (res.ok) {
        const data = await res.json();
        setQuickAnswer(data.answer);
      }
    } catch {
      setQuickAnswer('Network error querying AI engine.');
    } finally {
      setIsAskingAi(false);
    }
  };

  const monthly = useMemo(() => monthlyResults(activities, evaluations), [activities, evaluations]);

  if ((currentView === 'reports' || currentView === 'analytics' || currentView === 'ai_reports') && evaluations.length === 0) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <FileSpreadsheet className="mx-auto h-10 w-10 text-slate-400" aria-hidden="true" />
        <h2 className="mt-4 text-xl font-bold text-slate-900">No Evaluation Results Yet</h2>
        <p className="mt-2 text-sm text-slate-600">
          No participants have submitted evaluations. Results and analytics will appear here once responses are received.
        </p>
        <p className="mt-4 font-semibold text-slate-800">Total responses: 0</p>
        <p className="mt-1 text-xs text-slate-500">No evaluation results or analytics are available.</p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      
      {/* View 1: Complete Executive Monitoring Overview */}
      {currentView === 'overview' && (
        <AdminMonitoringOverview />
      )}

      {/* View 2: Evaluation Activities, with the Form Builder merged in as a tab */}
      {(currentView === 'activities' || currentView === 'form_builder' || currentView === 'surveys') && (
        <ActivitiesWithBuilder startOn={currentView === 'form_builder' ? 'forms' : currentView === 'surveys' ? 'surveys' : 'activities'} />
      )}

      {currentView === 'scanner' && (
        <Suspense fallback={<p className="p-6 text-sm text-slate-500">Loading the scanner…</p>}><ScannerView /></Suspense>
      )}

      {/* View 5: Results & Reports (AI Executive Reports & Analytics) */}
      {(currentView === 'reports' || currentView === 'analytics' || currentView === 'ai_reports') && (
        <div className="space-y-6">
          {/* AI Executive Report Generator */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-base text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-blue-800" />
                  <span>AI-Assisted Executive Report Generator</span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Synthesize qualitative beneficiary remarks, quantitative Likert ratings, and institutional targets into an accreditation-ready executive report.
                </p>
                <p className="mt-1 text-xs font-semibold text-slate-700">Total responses: {reportEvaluations.length}</p>
              </div>

              <button
                onClick={handleGenerateReport}
                disabled={isGeneratingReport}
                className="px-5 py-2.5 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-50 shrink-0"
              >
                {isGeneratingReport ? <RefreshCw className="w-4 h-4 animate-spin text-amber-300" /> : <Sparkles className="w-4 h-4 text-amber-300" />}
                <span>{isGeneratingReport ? 'Generating report…' : 'Generate Executive Report'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 mt-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Filter Program Target:</label>
                <select
                  value={selectedActivityFilter}
                  onChange={(e) => setSelectedActivityFilter(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-2 text-xs text-slate-900"
                >
                  <option value="all">All programs with submissions ({evaluations.length})</option>
                  {programOptions.map(option => (
                    <option key={option.id} value={option.id}>{option.title} ({option.count} submission{option.count === 1 ? '' : 's'})</option>
                  ))}
                </select>
              </div>

            </div>
          </div>

          {/* Monthly results of the training sessions */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-base text-slate-900">Monthly results of the training sessions</h3>
                <p className="text-xs text-slate-500 mt-1">Each session is counted in the month of its date. Counts and averages come only from the recorded evaluations.</p>
              </div>
              <DownloadMenu label="Download monthly results" csvLabel="CSV, monthly results" onDownload={async format => { await downloadTables([monthlyResultsTable(monthly)], format, 'Monthly results', 1); }} />
            </div>
            {monthly.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No training sessions yet.</p>
            ) : (
              <div className="mt-4 space-y-5 overflow-x-auto">
                <div>
                  <p className="mb-2 text-xs font-semibold text-slate-700">Evaluations received per month (the mean rating is under each month)</p>
                  <ColumnChart title="Evaluations per month" items={monthly.map(result => ({ label: result.label, value: result.evaluations, note: result.meanRating !== null ? `mean ${result.meanRating.toFixed(2)}` : 'no ratings' }))} />
                </div>
                {monthly.map(result => (
                  <div key={result.month || 'none'}>
                    <p className="mb-1.5 text-sm font-bold text-blue-900">{result.label}: {result.sessions.length} session{result.sessions.length === 1 ? '' : 's'}, {result.evaluations} evaluation{result.evaluations === 1 ? '' : 's'}{result.meanRating !== null ? `, mean ${result.meanRating.toFixed(2)} / 5` : ''}</p>
                    <table className="w-full min-w-[560px] border-collapse text-xs">
                      <thead><tr className="bg-slate-50 text-left text-slate-600"><th className="border border-slate-200 p-2">Training session</th><th className="border border-slate-200 p-2">Date</th><th className="border border-slate-200 p-2 text-right">Evaluations</th><th className="border border-slate-200 p-2 text-right">Students</th><th className="border border-slate-200 p-2 text-right">Outsiders</th><th className="border border-slate-200 p-2 text-right">Mean (of 5)</th></tr></thead>
                      <tbody>
                        {result.sessions.map(session => (
                          <tr key={session.activityId}><td className="border border-slate-200 p-2 font-medium text-slate-900">{session.title}</td><td className="border border-slate-200 p-2">{session.date}</td><td className="border border-slate-200 p-2 text-right">{session.evaluations}</td><td className="border border-slate-200 p-2 text-right">{session.students}</td><td className="border border-slate-200 p-2 text-right">{session.outsiders}</td><td className="border border-slate-200 p-2 text-right">{session.meanRating !== null ? session.meanRating.toFixed(2) : '–'}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* AI Executive Report Result */}
          {aiReport && (
            <div id="executive-report" className="bg-white rounded-xl border border-slate-200 shadow-sm p-8 space-y-6 print:border-none print:shadow-none">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
                <div>
                  <span className="text-xs font-extrabold uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-900">
                    Official Synthesis Report
                  </span>
                  <h2 className="text-xl font-bold text-slate-900 mt-2">{aiReport.reportTitle}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {aiReport.scope ? scopeLine(aiReport.scope) : `Program: ${reportProgram || 'All programs'}`} · Date Generated: {aiReport.generatedDate} · {reportSource === 'ai' ? 'Written by the AI service' : 'Built from the recorded data'} · {systemSettings.institutionName}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 shrink-0 print:hidden">
                  <button
                    onClick={() => downloadQuestionnaire(reportToHtml(aiReport, systemSettings.institutionName), `Executive Report ${reportProgram}`)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download report (Word, SLSU letterhead)</span>
                  </button>
                  <button
                    onClick={() => window.print()}
                    className="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-4 h-4 text-slate-500" />
                    <span>Print / Save as PDF</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="font-bold text-sm text-slate-900 uppercase tracking-wider">I. Executive Summary</h3>
                <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-4 rounded-xl border border-slate-200">
                  {aiReport.executiveSummary}
                </p>
              </div>

              <div className="space-y-3">
                <h3 className="font-bold text-sm text-slate-900 uppercase tracking-wider">II. Key Performance Indicators</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  {aiReport.keyPerformanceIndicators.map((kpi, idx) => (
                    <div key={idx} className="p-3.5 rounded-lg border border-slate-200 bg-white">
                      <span className="text-xs text-slate-500 block truncate">{kpi.metric}</span>
                      <span className="text-xl font-bold text-slate-900 tabular-nums block my-1">{kpi.value}</span>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-blue-800">{kpi.status}</span>
                        <span className="text-slate-400">{kpi.benchmark}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h3 className="font-bold text-xs text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-blue-700" />
                    <span>Recurring Institutional Strengths</span>
                  </h3>
                  <div className="space-y-2.5">
                    {aiReport.recurringStrengths.map((str, idx) => (
                      <div key={idx} className="p-3 rounded-lg bg-blue-50/60 border border-blue-200 text-xs">
                        <div className="flex justify-between items-baseline mb-1">
                          <span className="font-bold text-blue-950">{str.topic}</span>
                          <span className="text-xs font-bold text-blue-800">{str.sentimentRatio}</span>
                        </div>
                        <p className="text-slate-600 text-xs leading-normal">{str.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="font-bold text-xs text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    <span>Areas for Remediation / Interventions</span>
                  </h3>
                  <div className="space-y-2.5">
                    {aiReport.criticalWeaknesses.map((weak, idx) => (
                      <div key={idx} className="p-3 rounded-lg bg-amber-50/60 border border-amber-200 text-xs">
                        <div className="flex justify-between items-baseline mb-1">
                          <span className="font-bold text-amber-950">{weak.topic}</span>
                          <span className="text-xs font-bold uppercase px-1.5 py-0.2 rounded bg-amber-200 text-amber-900">
                            {weak.severity} Priority
                          </span>
                        </div>
                        <p className="text-slate-600 text-xs leading-normal">{weak.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="font-bold text-sm text-slate-900 uppercase tracking-wider">
                  III. AI Strategic Recommendations & Action Matrix
                </h3>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {aiReport.aiActionableRecommendations.map((rec, idx) => (
                    <div key={idx} className="p-4 bg-white text-xs flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold uppercase text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {rec.category}
                          </span>
                          <span className="font-bold text-slate-900 text-xs">{rec.recommendation}</span>
                        </div>
                        <p className="text-slate-600 text-xs">Impact: {rec.expectedImpact}</p>
                      </div>
                      <div className="text-right shrink-0 text-xs">
                        <span className="text-slate-500 block">Unit: {rec.responsibleUnit}</span>
                        <span className="font-bold text-blue-800">{rec.priority} Priority</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                <p className="font-semibold text-slate-700">Accreditation & Data Privacy Statement:</p>
                <p className="mt-0.5">{aiReport.policyNotice}</p>
              </div>
            </div>
          )}

          {/* Results at a glance, as graphs */}
          {reportEvaluations.length > 0 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <ChartCard title="Rating spread" hint="How many times each rating from 1 to 5 was given, in all the rating questions.">
                <ColumnChart title="Ratings given" items={ratingCounts(reportEvaluations).map((count, index) => ({ label: `${index + 1}`, value: count }))} />
              </ChartCard>
              <ChartCard title="Sentiment of the comments" hint="Each submission counted once, by the tone of its written comments.">
                <StackedBar title="Sentiment" parts={[
                  { label: 'Positive', value: reportEvaluations.filter(entry => entry.sentiment?.overall === 'positive').length, colour: '#15803d' },
                  { label: 'Neutral', value: reportEvaluations.filter(entry => entry.sentiment?.overall === 'neutral').length, colour: '#94a3b8' },
                  { label: 'Negative', value: reportEvaluations.filter(entry => entry.sentiment?.overall === 'negative').length, colour: '#b91c1c' }
                ]} />
              </ChartCard>
              {selectedActivityFilter === 'all' && programOptions.length > 1 && (
                <div className="lg:col-span-2">
                  <ChartCard title="Submissions per program" hint="The same counts as the program list above.">
                    <BarChart title="Submissions per program" max={Math.max(...programOptions.map(option => option.count))} digits={0} items={programOptions.map(option => ({ label: option.title, value: option.count }))} />
                  </ChartCard>
                </div>
              )}
            </div>
          )}

          {/* Dimensional Analytics Performance */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6 space-y-4">
            <h3 className="font-bold text-sm text-slate-900">
              {resultDimensions === questionDimensions ? 'Average Rating per Question' : 'Institutional Core Evaluation Dimension Scores'}
            </h3>
            <p className="text-xs text-slate-500">
              Overall beneficiary ratings measured across key institutional parameters against AACCUP Level III targets.
            </p>

            {resultDimensions.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">No recorded ratings yet.</p>
            ) : (
              <div className="pt-2">
                <BarChart title="Average rating" max={5} target={systemSettings.targetSatisfactionMean} items={resultDimensions.filter(dimension => dimension.score !== null).map(dimension => ({ label: dimension.label, value: dimension.score as number }))} />
                {(() => {
                  const below = resultDimensions.filter(dimension => dimension.score !== null && (dimension.score as number) < systemSettings.targetSatisfactionMean);
                  return <p className="mt-3 text-xs text-slate-600">{below.length ? `${below.length} of ${resultDimensions.length} below the target of ${systemSettings.targetSatisfactionMean}: ${below.map(dimension => `${dimension.label} (${dimension.score})`).join('; ')}.` : `All ${resultDimensions.length} meet the target of ${systemSettings.targetSatisfactionMean}.`}</p>;
                })()}
              </div>
            )}
          </div>

          {/* Ask AI Natural Language Query Box */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-800" />
              <span>Ask Natural Language Analytics Query</span>
            </h3>
            <p className="text-xs text-slate-500">
              Query the evaluation database directly using natural language questions (e.g. "What do participants in Hinunangan suggest about training facilities?").
            </p>

            <form onSubmit={handleAskAi} className="flex gap-2">
              <input
                type="text"
                placeholder="Ask about evaluation trends, beneficiary feedback, or training turnouts..."
                value={quickQuestion}
                onChange={(e) => setQuickQuestion(e.target.value)}
                className="flex-1 border border-slate-300 rounded-lg px-3.5 py-2.5 text-xs text-slate-900 focus:outline-hidden focus:ring-1 focus:ring-blue-800"
              />
              <button
                type="submit"
                disabled={isAskingAi}
                className="px-5 py-2.5 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50 shrink-0"
              >
                {isAskingAi ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{isAskingAi ? 'Querying...' : 'Ask AI'}</span>
              </button>
            </form>

            {quickAnswer && (
              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 text-xs text-slate-800 leading-relaxed space-y-1">
                <span className="font-bold text-blue-900 block text-xs uppercase tracking-wider">AI Executive Response:</span>
                <p>{quickAnswer}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* View 6: User Accounts & RBAC Management */}
      {currentView === 'users' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden space-y-0">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-slate-900">User Accounts & Role Permissions (RBAC)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Assign administrative privileges or participant evaluation accounts
              </p>
            </div>
            <button
              onClick={() => setShowAddUserModal(true)}
              className="px-3.5 py-2 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add User Account</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="stack-table w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Full Name</th>
                  <th className="px-4 py-3">Email Address</th>
                  <th className="px-4 py-3">Current Role</th>
                  <th className="px-4 py-3">Department / Title</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-center">Modify Permissions</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map(u => (
                  <tr key={u.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-5 py-3.5 font-bold text-slate-900">
                      {u.name}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-600">
                      {u.email}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`text-xs font-extrabold uppercase px-2 py-0.5 rounded border ${
                        u.role === 'admin' ? 'bg-purple-100 text-purple-900 border-purple-300' : 'bg-amber-100 text-amber-900 border-amber-300'
                      }`}>
                        {u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600">
                      <p className="font-medium text-slate-800">{u.title || 'Staff'}</p>
                      <p className="text-xs text-slate-400">{u.department || 'SLSU Hinunangan'}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        onClick={() => updateUserRole(u.id, u.role, u.status === 'active' ? 'inactive' : 'active')}
                        className={`text-xs font-bold uppercase px-2.5 py-0.5 rounded cursor-pointer ${
                          u.status === 'active' ? 'bg-blue-50 text-blue-800 hover:bg-blue-100' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                        }`}
                        title="Click to toggle account status"
                      >
                        {u.status}
                      </button>
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <select
                        value={u.role}
                        onChange={(e) => updateUserRole(u.id, e.target.value as UserRole, u.status)}
                        className="bg-white border border-slate-300 rounded px-2 py-1 text-xs text-slate-800 font-medium focus:outline-hidden focus:ring-1 focus:ring-blue-700"
                      >
                        <option value="admin">Administrator</option>
                        <option value="participant">Participant</option>
                      </select>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => handleResetPassword(u.id, u.name)}
                          title="Reset Password"
                          className="p-1 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteUser(u.id, u.name)}
                          title="Deactivate User"
                          aria-label={`Deactivate user ${u.name}`}
                          className="p-1 rounded text-rose-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View 7: All Evaluations Submissions Feed */}
      {currentView === 'submissions' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden space-y-0">
          <div className="p-5 border-b border-slate-200 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-slate-900">
                  Beneficiary Evaluation Records Feed
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Real-time submissions repository protected under Republic Act No. 10173 (Data Privacy Act of 2012).
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setMaskPII(!maskPII)}
                  className={`px-3 py-1.5 rounded-lg border font-bold text-xs flex items-center gap-1.5 cursor-pointer ${
                    maskPII
                      ? 'bg-purple-50 text-purple-900 border-purple-200'
                      : 'bg-amber-50 text-amber-900 border-amber-300'
                  }`}
                >
                  {maskPII ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{maskPII ? 'PII Masking Active' : 'PII Masking Off'}</span>
                </button>

                <button
                  onClick={() => exportDataAsCSV(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Submissions Filter Toolbar */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search control #, name, or remark..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-slate-800"
                />
              </div>

              <div>
                <select
                  value={selectedActivityFilter}
                  onChange={(e) => setSelectedActivityFilter(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-1.5 text-slate-800"
                >
                  <option value="all">All programs with submissions</option>
                  {programOptions.map(option => (
                    <option key={option.id} value={option.id}>{option.title} ({option.count})</option>
                  ))}
                </select>
              </div>

              <div>
                <select
                  value={selectedSentimentFilter}
                  onChange={(e) => setSelectedSentimentFilter(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-1.5 text-slate-800"
                >
                  <option value="all">All Sentiments</option>
                  <option value="positive">Positive Only</option>
                  <option value="neutral">Neutral Only</option>
                  <option value="negative">Negative / Needs Attention</option>
                </select>
              </div>

              <div className="flex items-center gap-1">
                <select
                  value={sortField}
                  onChange={(e) => setSortField(e.target.value as SortField)}
                  className="flex-1 border border-slate-300 rounded-lg p-1.5 text-slate-800"
                >
                  <option value="date">Sort by Date</option>
                  <option value="rating">Sort by Rating</option>
                  <option value="control">Sort by Control #</option>
                </select>
                <button
                  onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
                  className="p-1.5 border border-slate-300 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="Toggle sort direction"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="stack-table w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Control #</th>
                  <th className="px-4 py-3">Beneficiary</th>
                  <th className="px-4 py-3">Program Activity</th>
                  <th className="px-4 py-3">Rating</th>
                  <th className="px-4 py-3">Sentiment</th>
                  <th className="px-4 py-3">Source & Date</th>
                  <th className="px-4 py-3">Follow-up</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubmissions.map(sub => {
                  const act = activities.find(a => a.id === sub.activityId);
                  const isUnmasked = unmaskedIds[sub.id];
                  const shouldMask = maskPII && !isUnmasked;

                  const displayName = shouldMask
                    ? `${sub.participantName.charAt(0)}***`
                    : sub.participantName;

                  const displayEmail = shouldMask
                    ? `${sub.participantEmail.substring(0, 2)}***@***.***`
                    : sub.participantEmail;

                  return (
                    <tr key={sub.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-5 py-3.5 font-mono text-blue-900 font-bold">
                        {sub.controlNumber}
                        {sub.verificationMethod === 'scanned_questionnaire' && <span className="ml-2 align-middle text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">Scanned</span>}
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{displayName}</span>
                          {shouldMask && (
                            <span className="text-xs text-purple-700 bg-purple-50 px-1 rounded font-normal">
                              PII
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 font-mono">{displayEmail}</div>
                        <div className="text-xs text-slate-500 capitalize">
                          {PARTICIPANT_CATEGORIES_DISPLAY[sub.participantCategory] || sub.participantCategory}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-slate-700 max-w-xs">
                        <span className="font-medium truncate block">{act ? act.title : 'General Activity'}</span>
                        <span className="text-xs text-slate-400">{act?.venue}</span>
                      </td>

                      <td className="px-4 py-3.5 font-bold text-slate-900 tabular-nums">
                        {sub.meanRating.toFixed(2)} ★
                      </td>

                      <td className="px-4 py-3.5">
                        <span className={`text-xs font-bold uppercase px-2 py-0.5 rounded ${
                          sub.sentiment.overall === 'positive'
                            ? 'bg-blue-50 text-blue-800'
                            : sub.sentiment.overall === 'negative'
                            ? 'bg-rose-50 text-rose-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}>
                          {sub.sentiment.overall}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-xs text-slate-500">
                        <div className="capitalize font-semibold text-slate-700">{sub.submissionSource.replace('_', ' ')}</div>
                        <div className="font-mono text-slate-400">{new Date(sub.submittedAt).toLocaleDateString()}</div>
                      </td>

                      <td className="px-4 py-3.5">
                        <span className={`text-xs font-bold uppercase px-2 py-0.5 rounded ${
                          sub.adminFollowUpStatus === 'resolved'
                            ? 'bg-blue-100 text-blue-900'
                            : sub.adminFollowUpStatus === 'pending'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-600'
                        }`}>
                          {sub.adminFollowUpStatus || 'none'}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {shouldMask && (
                            <button
                              onClick={() => handleUnmaskRequest(sub)}
                              className="p-1 rounded text-purple-700 hover:bg-purple-50 cursor-pointer"
                              title="Request Justified Unmasking"
                            >
                              <Lock className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => handleOpenStatusModal(sub)}
                            className="p-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                            title="Update Resolution Status"
                          >
                            <Settings className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(currentView === 'settings' || currentView === 'appearance' || currentView === 'login_page') && (
        <div role="tablist" aria-label="System settings" className="flex flex-wrap gap-1 border-b border-slate-200 mb-4">
          {([['settings', 'General'], ['appearance', 'Appearance & Typography'], ['login_page', 'Login Page']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={currentView === id}
              onClick={() => setCurrentView(id)}
              className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${currentView === id ? 'border-blue-900 text-blue-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* View 8: Website Appearance & Branding Customization (a tab of System Settings) */}
      {currentView === 'appearance' && (
        <Suspense fallback={<div className="flex min-h-[30vh] items-center justify-center text-sm text-slate-500" role="status">Loading appearance settings…</div>}>
          <WebsiteAppearanceManager />
        </Suspense>
      )}

      {/* Login page design and branding */}
      {currentView === 'login_page' && (
        <Suspense fallback={<div className="flex min-h-[30vh] items-center justify-center text-sm text-slate-500" role="status">Loading login page settings…</div>}>
          <LoginPageManager />
        </Suspense>
      )}

      {/* View 9: Immutable Audit Logs */}
      {currentView === 'audit' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden space-y-0">
          <div className="p-5 border-b border-slate-200 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-sm text-slate-900">Republic Act No. 10173 Compliance Audit Trail</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Every administrative access to unmasked participant records and role modifications is permanently logged
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">Total Records: {auditLogs.length}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="stack-table w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Timestamp</th>
                  <th className="px-4 py-3">Administrator</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Subject Control No.</th>
                  <th className="px-5 py-3">Authorized Justification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-5 py-3.5 text-slate-500 font-mono tabular-nums text-xs">
                      {new Date(log.timestamp).toLocaleString('en-PH')}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-slate-900">{log.adminName}</td>
                    <td className="px-4 py-3.5 font-mono text-xs text-slate-700">{log.action}</td>
                    <td className="px-4 py-3.5 font-mono text-blue-900 font-semibold">{log.participantControlNumber || '—'}</td>
                    <td className="px-5 py-3.5 text-slate-600 max-w-sm">{log.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View 10: System Configuration & Benchmarks */}
      {currentView === 'settings' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6 max-w-2xl">
          <h3 className="font-bold text-base text-slate-900 mb-1">
            System Configuration & Accreditation Benchmarks
          </h3>
          <p className="text-xs text-slate-500 mb-6">
            Configure institutional evaluation targets, accreditation cycle parameters, and offline sync preferences.
          </p>

          <form onSubmit={handleSaveSettings} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Institution Campus Name:</label>
              <input
                type="text"
                value={settingsForm.institutionName}
                onChange={(e) => setSettingsForm({ ...settingsForm, institutionName: e.target.value })}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Target Satisfaction Mean (out of 5.0):</label>
                <input
                  type="number"
                  step="0.05"
                  min="3.0"
                  max="5.0"
                  value={settingsForm.targetSatisfactionMean}
                  onChange={(e) => setSettingsForm({ ...settingsForm, targetSatisfactionMean: parseFloat(e.target.value) })}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Minimum Turnout Percentage (%):</label>
                <input
                  type="number"
                  min="50"
                  max="100"
                  value={settingsForm.minimumTurnoutTargetPct}
                  onChange={(e) => setSettingsForm({ ...settingsForm, minimumTurnoutTargetPct: parseInt(e.target.value, 10) })}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Lead Academic Unit / Department:</label>
              <input
                type="text"
                value={settingsForm.leadDepartment}
                onChange={(e) => setSettingsForm({ ...settingsForm, leadDepartment: e.target.value })}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Academic Year:</label>
                <input
                  type="text"
                  value={settingsForm.academicYear}
                  onChange={(e) => setSettingsForm({ ...settingsForm, academicYear: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">AACCUP Accreditation Cycle:</label>
                <input
                  type="text"
                  value={settingsForm.accreditationCycle}
                  onChange={(e) => setSettingsForm({ ...settingsForm, accreditationCycle: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-900 text-white font-bold hover:bg-blue-950 flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Save className="w-4 h-4" />
                <span>Save Configuration</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View 11: Administrator Account Details */}
      {currentView === 'account' && (
        <AdminAccountView />
      )}

      {/* Modal: Unmask PII Confirmation (RA 10173 Audit requirement) */}
      {unmaskTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 space-y-4 border border-slate-200">
            <div className="flex items-center gap-3 text-purple-900">
              <Lock className="w-5 h-5 text-purple-700 shrink-0" />
              <h3 className="font-bold text-sm">RA 10173 Justified PII Access Request</h3>
            </div>
            
            <p className="text-xs text-slate-600">
              Accessing unmasked personal information for Control <span className="font-mono font-bold text-slate-900">#{unmaskTarget.controlNumber}</span> will be recorded in the immutable compliance audit log.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Administrative Justification / Purpose:</label>
              <textarea
                rows={3}
                value={unmaskReason}
                onChange={(e) => setUnmaskReason(e.target.value)}
                placeholder="e.g. Beneficiary requested certificate reissue; Verification for grievance resolution..."
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setUnmaskTarget(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                disabled={!unmaskReason.trim()}
                onClick={handleConfirmUnmask}
                className="px-4 py-1.5 rounded-lg bg-purple-900 text-white text-xs font-bold disabled:opacity-50"
              >
                Confirm & Log Access
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add User Account */}
      {showAddUserModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 space-y-4 border border-slate-200">
            <h3 className="font-bold text-sm text-slate-900">Create New University Account</h3>
            <form onSubmit={handleAddUser} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name:</label>
                <input
                  type="text"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="e.g. Engr. Maria Santos"
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email:</label>
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="e.g. maria.santos@slsu.edu.ph"
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Role Permission:</label>
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  >
                    <option value="admin">Administrator</option>
                    <option value="participant">Participant / Beneficiary</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Title / Designation:</label>
                  <input
                    type="text"
                    value={newUserTitle}
                    onChange={(e) => setNewUserTitle(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Department / Organization:</label>
                <input
                  type="text"
                  value={newUserDept}
                  onChange={(e) => setNewUserDept(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isCreatingUser}
                  onClick={() => setShowAddUserModal(false)}
                  className="px-3.5 py-2 rounded-lg bg-slate-100 text-slate-700 font-semibold disabled:cursor-wait disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreatingUser}
                  className="px-4 py-2 rounded-lg bg-blue-900 text-white font-bold hover:bg-blue-950 disabled:cursor-wait disabled:opacity-60"
                >
                  {isCreatingUser ? 'Creating Account...' : 'Save Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Update Status */}
      {statusTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 space-y-4 border border-slate-200">
            <h3 className="font-bold text-sm text-slate-900">Update Follow-Up Resolution</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Status:</label>
              <select
                value={statusVal}
                onChange={(e) => setStatusVal(e.target.value as any)}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              >
                <option value="none">None</option>
                <option value="pending">Pending Review</option>
                <option value="in_progress">In Progress</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Action Notes:</label>
              <textarea
                rows={3}
                value={statusNotes}
                onChange={(e) => setStatusNotes(e.target.value)}
                placeholder="Detail resolution steps taken..."
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setStatusTarget(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveStatus}
                className="px-4 py-1.5 rounded-lg bg-blue-900 text-white text-xs font-bold"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
