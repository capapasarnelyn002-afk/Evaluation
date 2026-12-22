import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { DownloadMenu } from './DownloadMenu';
import { surveysTables, downloadTables, downloadQuestionnaire, surveyQuestionnaireHtml } from '../../utils/exportData';
import { RemoveSurveyDialog } from './RemoveSurveyDialog';
import { SurveyShareLink } from './SurveyShareLink';
import { useApp } from '../../context/AppContext';
import { Survey, SurveyQuestion, SurveyResponse } from '../../types';
import { apiFetch } from '../../utils/api';
import { toPublicSurvey } from '../../utils/publicSurvey';

// The preview renders the real participant page, so it always matches what people see.
const PublicSurveyView = lazy(() => import('../PublicSurveyView').then(module => ({ default: module.PublicSurveyView })));
import { 
  ClipboardList, 
  Plus, 
  Search, 
  Edit3, 
  Trash2, 
  Eye, 
  Users, 
  X,
  Copy,
  BarChart2,
} from 'lucide-react';

export const AdminSurveyManager: React.FC<{ createForTitle?: string; onCreateHandled?: () => void }> = ({ createForTitle, onCreateHandled }) => {
  const { 
    surveys, 
    createSurvey, 
    updateSurvey, 
    deleteSurvey, 
    theme,
    addToast 
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft' | 'closed'>('all');
  
  // Modals
  const [showModal, setShowModal] = useState(false);
  const [editingSurvey, setEditingSurvey] = useState<Survey | null>(null);
  const [isSavingSurvey, setIsSavingSurvey] = useState(false);
  const [viewResponsesSurvey, setViewResponsesSurvey] = useState<Survey | null>(null);
  const [surveyResponses, setSurveyResponses] = useState<SurveyResponse[]>([]);
  const [responsesLoading, setResponsesLoading] = useState(false);
  const [responsesError, setResponsesError] = useState('');
  const responsesRequestId = useRef(0);
  const [previewSurvey, setPreviewSurvey] = useState<Survey | null>(null);
  // 'draft' previews the unsaved edit form; otherwise previewSurvey (a saved survey) is shown.
  const [previewDraft, setPreviewDraft] = useState(false);

  const loadSurveyResponses = async (survey: Survey) => {
    const requestId = ++responsesRequestId.current;
    setViewResponsesSurvey(survey);
    setSurveyResponses([]);
    setResponsesError('');
    setResponsesLoading(true);
    try {
      const response = await apiFetch(`/api/surveys/${encodeURIComponent(survey.id)}/responses`);
      if (!response.ok) throw new Error('Could not load survey responses.');
      const data: SurveyResponse[] = await response.json();
      if (requestId === responsesRequestId.current) setSurveyResponses(data);
    } catch (error) {
      if (requestId === responsesRequestId.current) {
        setResponsesError(error instanceof Error ? error.message : 'Could not load survey responses.');
      }
    } finally {
      if (requestId === responsesRequestId.current) setResponsesLoading(false);
    }
  };

  // Form state
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formStatus, setFormStatus] = useState<'draft' | 'published' | 'closed'>('published');
  const [formAudience, setFormAudience] = useState('All Community Stakeholders & Beneficiaries');
  const [formIsAnonymous, setFormIsAnonymous] = useState(true);
  const [formStartDate, setFormStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [formEndDate, setFormEndDate] = useState(new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]);
  const [questions, setQuestions] = useState<SurveyQuestion[]>([
    {
      id: 'q-1',
      title: 'How satisfied are you with university community extension activities?',
      type: 'rating_scale',
      required: true
    },
    {
      id: 'q-2',
      title: 'What additional livelihood or skills training would you like SLSU to offer?',
      type: 'text',
      required: false
    }
  ]);

  useEffect(() => {
    if (!createForTitle) return;
    openCreateModal();
    setFormTitle(createForTitle);
    onCreateHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createForTitle]);

  const openCreateModal = () => {
    setEditingSurvey(null);
    setFormTitle('');
    setFormDescription('');
    setFormInstructions('Please answer the questions below accurately to help SLSU improve future extension projects.');
    setFormStatus('published');
    setFormAudience('All Community Stakeholders & Beneficiaries');
    setFormIsAnonymous(true);
    setFormStartDate(new Date().toISOString().split('T')[0]);
    setFormEndDate(new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]);
    setQuestions([
      {
        id: `q-${Date.now()}-1`,
        title: 'Overall satisfaction with current community projects and initiatives:',
        type: 'rating_scale',
        required: true
      },
      {
        id: `q-${Date.now()}-2`,
        title: 'Which sector best describes your primary affiliation?',
        type: 'single_choice',
        required: true,
        options: ['Local Fisherfolk / Farmer', 'Women Cooperative Member', 'Youth / Student', 'Barangay LGU Official', 'MSME Business Owner']
      },
      {
        id: `q-${Date.now()}-3`,
        title: 'Key recommendations or priority topics for upcoming extension workshops:',
        type: 'text',
        required: false
      }
    ]);
    setShowModal(true);
  };

  const openEditModal = (survey: Survey) => {
    setEditingSurvey(survey);
    setFormTitle(survey.title);
    setFormDescription(survey.description);
    setFormInstructions(survey.instructions || '');
    setFormStatus(survey.status);
    setFormAudience(survey.targetAudience);
    setFormIsAnonymous(survey.isAnonymous);
    setFormStartDate(survey.startDate);
    setFormEndDate(survey.endDate);
    setQuestions(survey.questions || []);
    setShowModal(true);
  };

  const handleSaveSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingSurvey) return;
    if (!formTitle.trim()) {
      addToast({ type: 'info', title: 'Title Required', description: 'Please provide a survey title.' });
      return;
    }

    setIsSavingSurvey(true);
    try {
      if (editingSurvey) {
        await updateSurvey(editingSurvey.id, {
          title: formTitle,
          description: formDescription,
          instructions: formInstructions,
          status: formStatus,
          targetAudience: formAudience,
          isAnonymous: formIsAnonymous,
          startDate: formStartDate,
          endDate: formEndDate,
          questions
        });
        addToast({ type: 'success', title: 'Survey Updated', description: `"${formTitle}" changes saved.` });
      } else {
        await createSurvey({
          title: formTitle,
          description: formDescription,
          instructions: formInstructions,
          status: formStatus,
          targetAudience: formAudience,
          isAnonymous: formIsAnonymous,
          startDate: formStartDate,
          endDate: formEndDate,
          questions
        });
        addToast({ type: 'success', title: 'Survey Created', description: `"${formTitle}" is now ready.` });
      }
      setShowModal(false);
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Survey Not Saved',
        description: error instanceof Error ? error.message : 'Could not save survey.'
      });
    } finally {
      setIsSavingSurvey(false);
    }
  };

  const handleDuplicate = async (survey: Survey) => {
    try {
      await createSurvey({
        title: `${survey.title} (Copy)`,
        description: survey.description,
        instructions: survey.instructions,
        status: 'draft',
        targetAudience: survey.targetAudience,
        isAnonymous: survey.isAnonymous,
        startDate: new Date().toISOString().split('T')[0],
        endDate: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
        questions: survey.questions
      });
      addToast({ type: 'success', title: 'Survey Duplicated', description: `Draft clone created.` });
    } catch {
      addToast({ type: 'error', title: 'Duplicate Error', description: 'Could not duplicate survey.' });
    }
  };

  const [removeTarget, setRemoveTarget] = useState<Survey | null>(null);

  const closeSurveyWindows = () => {
    setShowModal(false);
    setEditingSurvey(null);
    setPreviewSurvey(null);
    setPreviewDraft(false);
  };

  // What the preview shows: the unsaved edit form, or the saved survey that was clicked.
  const previewData = useMemo(() => {
    if (previewDraft) {
      return toPublicSurvey({
        id: editingSurvey?.id || 'preview-draft',
        title: formTitle || 'Untitled survey',
        description: formDescription,
        instructions: formInstructions,
        isAnonymous: formIsAnonymous,
        targetAudience: formAudience,
        startDate: formStartDate,
        endDate: formEndDate,
        questions
      });
    }
    return previewSurvey ? toPublicSurvey(previewSurvey) : null;
  }, [previewDraft, previewSurvey, editingSurvey, formTitle, formDescription, formInstructions, formIsAnonymous, formAudience, formStartDate, formEndDate, questions]);

  const [importingWord, setImportingWord] = useState(false);
  /** Fills the survey from a Word questionnaire (for example one typed on the SLSU letterhead). */
  const importSurveyFromWord = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.docx')) { addToast({ type: 'error', title: 'Word file only', description: 'Choose a Word (.docx) file.' }); return; }
    if (file.size > 5 * 1024 * 1024) { addToast({ type: 'error', title: 'File too large', description: 'The Word file exceeds the 5 MB import limit.' }); return; }
    setImportingWord(true);
    try {
      const [{ parseDocxBlocks, buildDocxEvaluationDraft }, { sectionsToSurveyQuestions }] = await Promise.all([
        import('../../utils/evaluationDocx'),
        import('../../utils/surveyImport'),
      ]);
      const blocks = await parseDocxBlocks(await file.arrayBuffer());
      const draft = buildDocxEvaluationDraft(blocks, file.name.replace(/\.docx$/i, '').replace(/[_-]+/g, ' ').trim());
      const imported = sectionsToSurveyQuestions(draft.sections);
      if (!imported.length) throw new Error('No questions were found in this document.');
      if (questions.length && !window.confirm(`Replace the ${questions.length} current question${questions.length === 1 ? '' : 's'} with the ${imported.length} questions from "${file.name}"?`)) return;
      setQuestions(imported);
      if (!formTitle.trim() && draft.title) setFormTitle(draft.title);
      if (draft.instructions && draft.instructions !== 'Please answer each question.') setFormInstructions(draft.instructions);
      addToast({ type: 'success', title: 'Questions imported', description: `${imported.length} questions imported from Word. Check them before saving.` });
    } catch (cause) {
      addToast({ type: 'error', title: 'Import failed', description: cause instanceof Error ? `Could not read the Word file: ${cause.message}` : 'Could not read the Word file.' });
    } finally {
      setImportingWord(false);
    }
  };

  const addQuestion = (type: 'rating_scale' | 'single_choice' | 'multiple_choice' | 'text') => {
    const newQ: SurveyQuestion = {
      id: `q-${Date.now()}`,
      title: type === 'rating_scale' ? 'Rate this aspect on a scale of 1 to 5:' : 'Enter question label:',
      type,
      required: true,
      options: type === 'single_choice' || type === 'multiple_choice' ? ['Option A', 'Option B', 'Option C'] : undefined
    };
    setQuestions([...questions, newQ]);
  };

  const removeQuestion = (id: string) => {
    setQuestions(questions.filter(q => q.id !== id));
  };

  const updateQuestionText = (id: string, text: string) => {
    setQuestions(questions.map(q => q.id === id ? { ...q, title: text } : q));
  };

  const filteredSurveys = surveys.filter(s => {
    const matchQuery = s.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
                       s.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchStatus = statusFilter === 'all' || s.status === statusFilter;
    return matchQuery && matchStatus;
  });

  return (
    <div className="space-y-6">
      {/* Top Banner / Actions */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-800" />
            <span>Community Surveys & Feedback Management</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Create, deploy, and monitor institutional outreach questionnaires for Southern Leyte State University communities.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 shrink-0">
          <button
            onClick={openCreateModal}
            className="px-4 py-2.5 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Survey</span>
          </button>
        </div>
      </div>

      {/* Metrics Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="text-xs font-semibold text-slate-500 uppercase">Total Surveys</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{surveys.length}</div>
          <div className="text-xs text-slate-500 mt-0.5">Configured in registry</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="text-xs font-semibold text-blue-800 uppercase">Published & Active</div>
          <div className="text-2xl font-black text-blue-800 mt-1">
            {surveys.filter(s => s.status === 'published').length}
          </div>
          <div className="text-xs text-blue-700 mt-0.5">Accepting community responses</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="text-xs font-semibold text-amber-700 uppercase">Draft Surveys</div>
          <div className="text-2xl font-black text-amber-800 mt-1">
            {surveys.filter(s => s.status === 'draft').length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Under design / revision</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="text-xs font-semibold text-blue-700 uppercase">Total Responses</div>
          <div className="text-2xl font-black text-blue-900 mt-1">
            {surveys.reduce((acc, curr) => acc + (curr.responsesCount || 0), 0)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Feedback submissions received</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search surveys by title or description..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-blue-700 text-slate-800"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-slate-500 font-medium">Status:</span>
          {(['all', 'published', 'draft', 'closed'] as const).map(st => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg font-semibold text-xs capitalize transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {st === 'closed' ? 'archived' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Surveys List Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredSurveys.map(survey => {
          const isPublished = survey.status === 'published';
          const isDraft = survey.status === 'draft';
          return (
            <div 
              key={survey.id} 
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between hover:shadow-md transition-shadow space-y-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className={`px-2.5 py-0.5 rounded-full font-bold text-xs uppercase tracking-wider border ${
                    isPublished 
                      ? 'bg-blue-50 text-blue-800 border-blue-300'
                      : isDraft 
                      ? 'bg-amber-50 text-amber-800 border-amber-300' 
                      : 'bg-slate-100 text-slate-600 border-slate-300'
                  }`}>
                    {survey.status === 'closed' ? 'archived' : survey.status}
                  </span>
                  <span className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    <span>{survey.responsesCount || 0} Responses</span>
                  </span>
                </div>

                <h3 className="font-bold text-sm text-slate-900 leading-snug line-clamp-2">
                  {survey.title}
                </h3>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                  {survey.description}
                </p>

                <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Audience:</span>
                    <span className="font-medium text-slate-700 truncate max-w-[180px]">{survey.targetAudience}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Questions:</span>
                    <span className="font-bold text-slate-800">{survey.questions?.length || 0} questions</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Timeline:</span>
                    <span>{survey.startDate} ~ {survey.endDate}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Response Mode:</span>
                    <span className="font-medium text-purple-700">{survey.isAnonymous ? 'Anonymous' : 'Identified'}</span>
                  </div>
                </div>
              </div>

              <SurveyShareLink survey={survey} />

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-1 text-xs">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPreviewSurvey(survey)}
                    title="Preview Survey"
                    className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => void loadSurveyResponses(survey)}
                    title="View Response Analytics"
                    className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 cursor-pointer"
                  >
                    <BarChart2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDuplicate(survey)}
                    title="Duplicate Survey"
                    className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  <DownloadMenu compact title={`Download survey ${survey.title}`} csvLabel="CSV, responses only" extras={[{ label: 'Survey questionnaire (Word)', run: () => downloadQuestionnaire(surveyQuestionnaireHtml(survey), `Survey form ${survey.title}`) }]} onDownload={async format => {
                    const responsesBySurvey: Record<string, SurveyResponse[]> = {};
                    {
                      const response = await apiFetch(`/api/surveys/${encodeURIComponent(survey.id)}/responses`);
                      if (!response.ok) throw new Error('The responses could not be loaded. Try again.');
                      responsesBySurvey[survey.id] = await response.json();
                    }
                    const tables = surveysTables([survey], responsesBySurvey, window.location.origin);
                    await downloadTables(tables, format, `Survey ${survey.title}`, tables.length > 1 ? 1 : 0);
                  }} />
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => openEditModal(survey)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700 text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    onClick={() => setRemoveTarget(survey)}
                    title="Archive or delete survey"
                    aria-label={`Archive or delete survey ${survey.title}`}
                    className="px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {filteredSurveys.length === 0 && (
        <div className="text-center py-12 bg-white rounded-xl border border-slate-200">
          <ClipboardList className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h4 className="font-bold text-slate-700">No Surveys Found</h4>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            Try adjusting your search query or click "Create New Survey" to set up a new community questionnaire.
          </p>
        </div>
      )}

      {/* Survey Create / Edit Modal */}
      {removeTarget && (
        <RemoveSurveyDialog
          survey={removeTarget}
          onClose={() => setRemoveTarget(null)}
          onArchive={async survey => { const done = await deleteSurvey(survey.id); if (done) closeSurveyWindows(); return done; }}
          onDelete={async survey => { const done = await deleteSurvey(survey.id, { permanent: true }); if (done) closeSurveyWindows(); return done; }}
        />
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-6 space-y-5 border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-bold text-base text-slate-900">
                {editingSurvey ? 'Edit Community Survey' : 'Create New Community Survey'}
              </h3>
              <button 
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSurvey} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Survey Title *</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. 2026 Community Livelihood Needs Assessment"
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900 font-medium"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description / Purpose</label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Summarize survey objectives for the target community..."
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Instructions for Respondents</label>
                <input
                  type="text"
                  value={formInstructions}
                  onChange={(e) => setFormInstructions(e.target.value)}
                  placeholder="e.g. Please fill out this form objectively..."
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as any)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900 font-semibold"
                  >
                    <option value="draft">Draft (Private)</option>
                    <option value="published">Published (Active)</option>
                    <option value="closed">Archived (closed to responses)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={formStartDate}
                    onChange={(e) => setFormStartDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">End Date / Deadline</label>
                  <input
                    type="date"
                    value={formEndDate}
                    onChange={(e) => setFormEndDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Audience</label>
                  <input
                    type="text"
                    value={formAudience}
                    onChange={(e) => setFormAudience(e.target.value)}
                    placeholder="e.g. Municipal Fisherfolk & Farmers"
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Privacy Mode</label>
                  <div className="flex items-center gap-3 pt-2">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="privacy"
                        checked={formIsAnonymous}
                        onChange={() => setFormIsAnonymous(true)}
                        className="text-blue-800"
                      />
                      <span>Anonymous</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="privacy"
                        checked={!formIsAnonymous}
                        onChange={() => setFormIsAnonymous(false)}
                        className="text-blue-800"
                      />
                      <span>Ask Name/Email</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Questions Section */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wide">
                    Survey Questions ({questions.length})
                  </h4>
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    <label className={`px-2 py-1 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-900 ${importingWord ? 'cursor-wait opacity-60' : 'cursor-pointer'}`}>
                      {importingWord ? 'Importing…' : 'Import Word'}
                      <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" disabled={importingWord} onChange={event => { void importSurveyFromWord(event.target.files?.[0]); event.target.value = ''; }} />
                    </label>
                    <button
                      type="button"
                      onClick={() => addQuestion('rating_scale')}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      + Rating Scale
                    </button>
                    <button
                      type="button"
                      onClick={() => addQuestion('single_choice')}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      + Choice
                    </button>
                    <button
                      type="button"
                      onClick={() => addQuestion('text')}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      + Text
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {questions.map((q, idx) => (
                    <div key={q.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-start gap-2">
                      <span className="font-bold text-slate-400 mt-1 shrink-0">{idx + 1}.</span>
                      <div className="flex-1 space-y-1.5">
                        <input
                          type="text"
                          value={q.title}
                          onChange={(e) => updateQuestionText(q.id, e.target.value)}
                          className="w-full border border-slate-300 rounded p-1.5 text-xs text-slate-900 bg-white"
                        />
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="capitalize font-semibold text-blue-800">{q.type.replace('_', ' ')}</span>
                          <span>·</span>
                          <label className="flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.required}
                              onChange={(e) => {
                                setQuestions(questions.map(item => item.id === q.id ? { ...item, required: e.target.checked } : item));
                              }}
                            />
                            <span>Required</span>
                          </label>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeQuestion(q.id)}
                        className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-4 border-t border-slate-100">
                {editingSurvey && (
                  <button
                    type="button"
                    disabled={isSavingSurvey}
                    onClick={() => setRemoveTarget(editingSurvey)}
                    className="mr-auto px-4 py-2 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold flex items-center gap-1.5 disabled:cursor-wait disabled:opacity-60"
                  >
                    <Trash2 className="w-4 h-4" />
                    Delete survey
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewDraft(true)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold flex items-center gap-1.5"
                >
                  <Eye className="w-4 h-4" />
                  Preview
                </button>
                <button
                  type="button"
                  disabled={isSavingSurvey}
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold disabled:cursor-wait disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingSurvey}
                  className="px-5 py-2 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold disabled:cursor-wait disabled:opacity-60"
                >
                  {isSavingSurvey ? 'Saving Survey...' : 'Save Survey'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Survey Preview: the real participant page, never sends or saves anything */}
      {(previewDraft || previewSurvey) && previewData && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-slate-900/60 p-2 backdrop-blur-xs sm:p-6" role="dialog" aria-modal="true" aria-label="Survey preview">
          <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <span className="text-xs font-bold uppercase tracking-wider text-blue-800">Preview mode</span>
                <p className="truncate text-sm font-bold text-slate-900">{previewData.title}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!previewDraft && previewSurvey && (
                  <>
                    <button type="button" onClick={() => { const target = previewSurvey; setPreviewSurvey(null); openEditModal(target); }} className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                      <Edit3 className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button type="button" onClick={() => setRemoveTarget(previewSurvey)} className="flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50">
                      <Trash2 className="h-3.5 w-3.5" /> Delete survey
                    </button>
                  </>
                )}
                <button type="button" onClick={() => { setPreviewDraft(false); setPreviewSurvey(null); }} className="rounded-lg bg-blue-900 px-4 py-2 text-xs font-bold text-white hover:bg-blue-950">
                  {previewDraft ? 'Back to editing' : 'Close preview'}
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Suspense fallback={<p role="status" className="p-8 text-center text-sm text-slate-600">Loading preview…</p>}>
                <PublicSurveyView surveyId={previewData.id} theme={theme} previewSurvey={previewData} />
              </Suspense>
            </div>
          </div>
        </div>
      )}

      {/* Survey Responses & Analytics Modal */}
      {viewResponsesSurvey && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-6 space-y-4 border border-slate-200 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-xs uppercase font-bold text-blue-700 tracking-wider">Responses & Analytics</span>
                <h3 className="font-bold text-base text-slate-900">{viewResponsesSurvey.title}</h3>
              </div>
              <button onClick={() => { responsesRequestId.current += 1; setViewResponsesSurvey(null); }} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-xs text-slate-500 block">Total Completed</span>
                <span className="text-xl font-black text-slate-900">
                  {responsesLoading ? '…' : responsesError ? 'N/A' : surveyResponses.length}
                </span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-xs text-slate-500 block">Target Audience</span>
                <span className="text-xs font-bold text-slate-700 truncate block mt-1">{viewResponsesSurvey.targetAudience}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <span className="text-xs text-slate-500 block">Data Privacy</span>
                <span className="text-xs font-bold text-purple-700 block mt-1">RA 10173 Protected</span>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <h4 className="font-bold text-xs text-slate-900 uppercase">Question Distributions & Insights</h4>
              {responsesLoading && <p className="text-sm text-slate-500">Loading submitted responses…</p>}
              {responsesError && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <span>{responsesError}</span>
                  <button type="button" onClick={() => void loadSurveyResponses(viewResponsesSurvey)} className="font-bold underline">Retry</button>
                </div>
              )}
              {!responsesLoading && !responsesError && surveyResponses.length === 0 && (
                <p className="text-sm text-slate-500">No responses have been submitted for this survey yet.</p>
              )}
              {!responsesLoading && !responsesError && viewResponsesSurvey.questions?.map((q, idx) => {
                const answers = surveyResponses
                  .map(response => response.answers?.[q.id])
                  .filter(answer => answer !== undefined && answer !== null && answer !== '');
                const counts = new Map<string, number>();
                answers.forEach(answer => {
                  const values = Array.isArray(answer) ? answer : [answer];
                  values.forEach(value => counts.set(String(value), (counts.get(String(value)) || 0) + 1));
                });
                const ratingValues = answers.map(Number).filter(value => Number.isFinite(value) && value >= 1 && value <= 5);
                const ratingMean = ratingValues.length
                  ? (ratingValues.reduce((total, value) => total + value, 0) / ratingValues.length).toFixed(2)
                  : null;
                return <div key={q.id} className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2">
                  <div className="font-semibold text-xs text-slate-800">
                    {idx + 1}. {q.title}
                  </div>
                  {q.type === 'rating_scale' && (
                    <div className="flex items-center gap-3 text-xs">
                      <span className="font-bold text-blue-800 text-sm">
                        {ratingMean === null ? 'No rating responses' : `${ratingMean} / 5.00 Mean`}
                      </span>
                      {ratingValues.length > 0 && (
                        <span className="text-slate-500">
                          {Math.round((ratingValues.filter(value => value >= 4).length / ratingValues.length) * 100)}% rated 4 or 5
                        </span>
                      )}
                    </div>
                  )}
                  {(q.type === 'single_choice' || q.type === 'multiple_choice') && answers.length > 0 && (
                    <div className="text-xs text-slate-600 space-y-1">
                      {[...(q.options || [])].map(option => {
                        const count = counts.get(option) || 0;
                        const percentage = Math.round((count / answers.length) * 100);
                        return (
                          <div key={option} className="flex justify-between gap-3">
                            <span>{option}</span><span>{count} ({percentage}%)</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {q.type === 'text' && answers.length > 0 && (
                    <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded border border-slate-100 italic">
                      {answers.map(String).join(' · ')}
                    </div>
                  )}
                </div>
              })}
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-100">
              <button
                onClick={() => { responsesRequestId.current += 1; setViewResponsesSurvey(null); }}
                className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 font-semibold text-xs"
              >
                Close Insights
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
