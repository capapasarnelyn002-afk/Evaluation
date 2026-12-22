import { DownloadMenu } from './DownloadMenu';
import { activitiesTables, downloadQuestionnaire, downloadTables, evaluationQuestionnaireHtml } from '../../utils/exportData';
import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { EvaluationShareLink } from './EvaluationShareLink';
import { bestTitleMatch } from '../../utils/titleMatch';
import { SendEvaluationDialog } from './SendEvaluationDialog';
import { Activity, ActivityType, ActivityStatus, EvaluationForm, EvaluationSubmission } from '../../types';
import { RemoveItemDialog } from './RemoveItemDialog';
import { EvaluationXlsxImportModal } from './EvaluationXlsxImportModal';
import { EvaluationPrintDocument, EvaluationPrintMode, startEvaluationPrint } from '../EvaluationPrintDocument';
import { 
  Plus, 
  ArrowLeft,
  Calendar, 
  MapPin, 
  Users, 
  Search, 
  Edit3, 
  Copy, 
  Archive, 
  FileText, 
  X,
  Eye,
  FileUp,
  Printer,
  Trash2
} from 'lucide-react';

export const EvaluationActivityManager: React.FC<{ onCreateSurvey?: (title: string) => void; onOpenSurveys?: () => void }> = ({ onCreateSurvey, onOpenSurveys }) => {
  const { 
    currentUser,
    activities, 
    evaluations, 
    forms, 
    surveys,
    createActivity, 
    updateActivity, 
    deleteActivity, 
    deleteForm,
    duplicateActivity, 
    theme,
    setSelectedActivityId,
    role,
    systemSettings,
    maskPII,
    addToast
  } = useApp();

  const [removeActivity, setRemoveActivity] = useState<Activity | null>(null);
  const [removeDraftForm, setRemoveDraftForm] = useState<EvaluationForm | null>(null);
  const [deletingEmptyDrafts, setDeletingEmptyDrafts] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  // Modal states
  const [showModal, setShowModal] = useState(false);
  const [sendTarget, setSendTarget] = useState<{ title: string; formId: string } | null>(null);
  const [editingActivity, setEditingActivity] = useState<Activity | null>(null);
  const [isSavingActivity, setIsSavingActivity] = useState(false);

  // Form state
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState<ActivityType>('training');
  const [formStatus, setFormStatus] = useState<ActivityStatus>('active');
  const [formDescription, setFormDescription] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formDate, setFormDate] = useState(new Date().toISOString().split('T')[0]);
  const [formDeadline, setFormDeadline] = useState('');
  const [formVenue, setFormVenue] = useState('SLSU-Hinunangan Campus');
  const [formBeneficiaries, setFormBeneficiaries] = useState('Community Members & Trainees');
  const [formDepartment, setFormDepartment] = useState('Faculty of Computer Studies and Information Technology (FCSIT)');
  const [formCoordinator, setFormCoordinator] = useState(currentUser.name);
  const [formSpeaker, setFormSpeaker] = useState('Faculty Extension Team');
  const [formTargetCount, setFormTargetCount] = useState(40);
  const createActivityId = React.useRef('');

  // Activity Details Modal
  const [detailActivity, setDetailActivity] = useState<Activity | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [printTarget, setPrintTarget] = useState<{ mode: EvaluationPrintMode; activity: Activity; evaluation?: EvaluationSubmission } | null>(null);
  const [printPaper, setPrintPaper] = useState<'A4' | 'Letter'>('A4');

  useEffect(() => {
    if (!printTarget) return;
    const clearPrint = () => setPrintTarget(null);
    window.addEventListener('afterprint', clearPrint, { once: true });
    const timer = window.setTimeout(() => startEvaluationPrint(printPaper), 100);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', clearPrint);
    };
  }, [printTarget, printPaper]);

  const openCreateModal = () => {
    setEditingActivity(null);
    setFormTitle('');
    setFormType('training');
    setFormStatus('active');
    setFormDescription('');
    setFormInstructions('');
    setFormDate(new Date().toISOString().split('T')[0]);
    setFormDeadline(new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]);
    setFormVenue('SLSU-Hinunangan Campus');
    setFormBeneficiaries('Community Members & Trainees');
    setFormDepartment('Faculty of Computer Studies and Information Technology (FCSIT)');
    setFormCoordinator(currentUser.name);
    setFormSpeaker('Faculty Extension Team');
    setFormTargetCount(40);
    createActivityId.current = `act-${crypto.randomUUID()}`;
    setShowModal(true);
  };

  const openEditModal = (act: Activity) => {
    setEditingActivity(act);
    setFormTitle(act.title);
    setFormType(act.activityType);
    setFormStatus(act.status);
    setFormDescription(act.description || '');
    setFormInstructions(act.instructions || '');
    setFormDate(act.date || new Date().toISOString().split('T')[0]);
    setFormDeadline(act.deadline || '');
    setFormVenue(act.venue || '');
    setFormBeneficiaries(act.targetBeneficiaries || '');
    setFormDepartment(act.organizingDepartment || '');
    setFormCoordinator(act.leadCoordinator || '');
    setFormSpeaker(act.trainerOrSpeaker || '');
    setFormTargetCount(act.totalTargetParticipants || 30);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || isSavingActivity) return;

    const payload: Partial<Activity> = {
      title: formTitle.trim(),
      activityType: formType,
      status: formStatus,
      description: formDescription.trim(),
      instructions: formInstructions.trim(),
      date: formDate,
      deadline: formDeadline,
      venue: formVenue.trim(),
      targetBeneficiaries: formBeneficiaries.trim(),
      organizingDepartment: formDepartment.trim(),
      leadCoordinator: formCoordinator.trim(),
      trainerOrSpeaker: formSpeaker.trim(),
      totalTargetParticipants: Number(formTargetCount),
      surveyMode: 'online',
      ...(!editingActivity ? { id: createActivityId.current } : {})
    };

    setIsSavingActivity(true);
    try {
      if (editingActivity) {
        await updateActivity(editingActivity.id, payload);
      } else {
        const created = await createActivity(payload);
        createActivityId.current = '';
        // Like Google Forms: the link is ready to send as soon as the event is created.
        if (created.assignedFormId) setSendTarget({ title: created.title, formId: created.assignedFormId });
      }
      setShowModal(false);
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Activity Not Saved',
        description: error instanceof Error ? error.message : 'Could not save this activity.'
      });
    } finally {
      setIsSavingActivity(false);
    }
  };

  // Draft evaluation forms are listed under the Draft filter so they can be found and removed.
  const draftForms = forms.filter(form => form.status === 'draft');
  const formResponses = (form: EvaluationForm) => evaluations.filter(entry => entry.formId === form.id).length;
  const emptyDrafts = draftForms.filter(form => form.sections.length === 0 && formResponses(form) === 0);

  const handleDeleteEmptyDrafts = async () => {
    if (emptyDrafts.length === 0) return;
    if (!window.confirm(`Delete ${emptyDrafts.length} empty draft form${emptyDrafts.length === 1 ? '' : 's'} permanently? They have no questions and no responses. This cannot be undone.`)) return;
    setDeletingEmptyDrafts(true);
    // deleteForm shows its own message for each form.
    for (const form of emptyDrafts) await deleteForm(form.id, { permanent: true });
    setDeletingEmptyDrafts(false);
  };

  const filteredActivities = activities.filter(act => {
    if (filterType !== 'all' && act.activityType !== filterType) return false;
    if (filterStatus !== 'all' && act.status !== filterStatus) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        act.title.toLowerCase().includes(q) ||
        act.description.toLowerCase().includes(q) ||
        act.venue.toLowerCase().includes(q) ||
        act.leadCoordinator.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      
      {/* Header & Primary Actions */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-bold text-base text-slate-900">
            Evaluation Activity Roster & Assignment Manager
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Create and schedule extension activities with automatically generated evaluation forms.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">Print paper
            <select aria-label="Print paper size" value={printPaper} onChange={event => setPrintPaper(event.target.value as 'A4' | 'Letter')} className="rounded border border-slate-300 bg-white px-2 py-2 text-xs">
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
            </select>
          </label>
          {role === 'admin' && <button
            onClick={() => setShowImportModal(true)}
            className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer shrink-0 hover:bg-slate-50"
          >
            <FileUp className="w-4 h-4" />
            <span>Import Excel or Word</span>
          </button>}
          <button
            onClick={openCreateModal}
            className="px-4 py-2.5 rounded-lg text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0 transition-opacity hover:opacity-90"
            style={{ backgroundColor: theme.primaryColor }}
          >
            <Plus className="w-4 h-4" />
            <span>New Evaluation Activity</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
        <div className="flex flex-1 items-center gap-2 w-full">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search activities by title, venue, or coordinator..."
            className="w-full bg-transparent focus:outline-none text-slate-900 placeholder-slate-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Activity Types</option>
            <option value="training">Training</option>
            <option value="livelihood">Livelihood</option>
            <option value="seminar">Seminar</option>
            <option value="outreach">Outreach</option>
            <option value="community_service">Community Service</option>
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active / Open</option>
            <option value="upcoming">Upcoming</option>
            <option value="completed">Completed</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      {/* Activities Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredActivities.map(act => {
          const actEvals = evaluations.filter(e => e.activityId === act.id);
          const evalCount = actEvals.length;
          const turnoutPct = act.totalTargetParticipants > 0
            ? Math.min(100, Math.round((evalCount / act.totalTargetParticipants) * 100))
            : 0;
          const ratedEvals = actEvals.filter(evaluation => evaluation.meanRating > 0);
          const avgRating = ratedEvals.length > 0
            ? (ratedEvals.reduce((a, b) => a + b.meanRating, 0) / ratedEvals.length).toFixed(2)
            : 'N/A';

          const assignedForm = forms.find(f => f.id === act.assignedFormId || f.activityId === act.id);

          return (
            <div 
              key={act.id} 
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-all space-y-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-extrabold uppercase px-2 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200">
                    {act.activityType}
                  </span>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full capitalize ${
                    act.status === 'active' ? 'bg-blue-100 text-blue-900' :
                    act.status === 'completed' ? 'bg-blue-100 text-blue-900' :
                    act.status === 'draft' ? 'bg-slate-100 text-slate-600' : 'bg-amber-100 text-amber-900'
                  }`}>
                    {act.status}
                  </span>
                </div>

                <h4 className="font-bold text-sm text-slate-900 leading-snug line-clamp-2">{act.title}</h4>
                <p className="text-xs text-slate-500 line-clamp-2 mt-1">{act.description}</p>

                <div className="space-y-1.5 text-xs text-slate-600 pt-3 border-t border-slate-100 mt-3">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Conducted: {act.date} {act.deadline && `(Deadline: ${act.deadline})`}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{act.venue}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">Resource: {act.trainerOrSpeaker}</span>
                  </div>
                  {assignedForm && (
                    <div className="flex items-center gap-2 text-blue-800 font-medium">
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Evaluation form: {assignedForm.title}</span>
                    </div>
                  )}
                </div>
                {onOpenSurveys && (() => {
                  const survey = bestTitleMatch([act.title], surveys, entry => entry.title, 0.5)?.item;
                  return (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <span className="font-semibold">Survey (before):</span>
                      {survey
                        ? <button type="button" onClick={onOpenSurveys} className="truncate text-blue-800 underline">{survey.title}</button>
                        : <><span className="text-slate-500">none yet</span>{onCreateSurvey && <button type="button" onClick={() => onCreateSurvey(`${act.title} – Needs Assessment Survey`)} className="font-semibold text-blue-800 underline">Create survey</button>}</>}
                    </div>
                  );
                })()}
                {assignedForm && <div className="mt-3 space-y-2"><EvaluationShareLink activity={act} form={assignedForm} /><button type="button" onClick={() => setSendTarget({ title: act.title, formId: assignedForm.id })} className="w-full rounded-lg bg-blue-800 px-3 py-2 text-xs font-bold text-white hover:bg-blue-900">Send (share link, QR code)</button></div>}
              </div>

              {/* Turnout Progress Bar */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Participation Turnout:</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {evalCount} / {act.totalTargetParticipants} ({turnoutPct}%)
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div 
                    className="h-full rounded-full transition-all"
                    style={{ 
                      width: `${turnoutPct}%`,
                      backgroundColor: turnoutPct >= 80 ? '#059669' : turnoutPct >= 50 ? '#d97706' : '#3b82f6'
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-slate-500">Mean Score:</span>
                  <span className="font-bold text-blue-900 tabular-nums">
                    {avgRating} {avgRating !== 'N/A' && '★'}
                  </span>
                </div>

                {/* Card Action Buttons */}
                <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 text-xs">
                  {assignedForm && <button
                    onClick={() => setPrintTarget({ mode: 'blank', activity: act })}
                    className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    title="Print Blank Form"
                    aria-label={`Print blank form for ${act.title}`}
                  ><Printer className="w-3.5 h-3.5" /></button>}
                  <button
                    onClick={() => setPrintTarget({ mode: 'summary', activity: act })}
                    className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    title="Print Evaluation Summary"
                    aria-label={`Print summary for ${act.title}`}
                  ><FileText className="w-3.5 h-3.5" /></button>
                  <button
                    onClick={() => setDetailActivity(act)}
                    className="flex-1 py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View</span>
                  </button>
                  <button
                    onClick={() => openEditModal(act)}
                    className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    title="Edit Activity"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => {
                      void duplicateActivity(act.id).catch(error => addToast({
                        type: 'error',
                        title: 'Activity Duplication Failed',
                        description: error instanceof Error ? error.message : 'The activity could not be duplicated.'
                      }));
                    }}
                    className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    title="Duplicate as Template"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <DownloadMenu compact bordered title={`Download activity ${act.title}`} csvLabel="CSV, evaluations only" extras={assignedForm ? [{ label: 'Questionnaire form (Word)', run: () => downloadQuestionnaire(evaluationQuestionnaireHtml(assignedForm, act), `Evaluation form ${assignedForm.title}`) }] : []} onDownload={async format => {
                    const tables = activitiesTables([act], evaluations.filter(entry => entry.activityId === act.id), forms, window.location.origin);
                    await downloadTables(tables, format, `Activity ${act.title}`, 1);
                  }} />
                  <button
                    onClick={() => setRemoveActivity(act)}
                    className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                    title="Archive or delete activity"
                  >
                    <Archive className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {filterStatus === 'draft' && filteredActivities.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No draft activities.</p>
      )}

      {filterStatus === 'draft' && (
        <section aria-labelledby="draft-forms-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 id="draft-forms-heading" className="text-sm font-bold text-slate-900">Draft evaluation forms ({draftForms.length})</h3>
              <p className="text-xs text-slate-500">Drafts are not shown to participants. Delete the ones you do not need.</p>
            </div>
            {emptyDrafts.length > 0 && (
              <button type="button" onClick={() => void handleDeleteEmptyDrafts()} disabled={deletingEmptyDrafts}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50">
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {deletingEmptyDrafts ? 'Deleting...' : `Delete all empty drafts (${emptyDrafts.length})`}
              </button>
            )}
          </div>
          {draftForms.length === 0 ? (
            <p className="text-sm text-slate-600">There are no draft evaluation forms.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {draftForms.map(form => {
                const responses = formResponses(form);
                const questions = form.sections.reduce((total, section) => total + (section.questions?.length || 0), 0);
                return (
                  <li key={form.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{form.title || 'Untitled form'}</p>
                      <p className="text-xs text-slate-500">
                        {form.sections.length === 0 ? 'Empty: no sections yet' : `${form.sections.length} section${form.sections.length === 1 ? '' : 's'} · ${questions} question${questions === 1 ? '' : 's'}`}
                        {' · '}{responses} response{responses === 1 ? '' : 's'}
                      </p>
                    </div>
                    <button type="button" onClick={() => setRemoveDraftForm(form)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      aria-label={`Archive or delete draft ${form.title || 'Untitled form'}`}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Modal: Create or Edit Activity */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full p-6 space-y-4 border border-slate-200 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <button type="button" onClick={() => setShowModal(false)} disabled={isSavingActivity} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#D9E4F0] px-2.5 text-xs font-semibold text-[#003366] hover:bg-[#EAF3FC] disabled:opacity-50">
                  <ArrowLeft className="h-4 w-4" />Back to activities
                </button>
                <h3 className="font-bold text-base text-slate-900">
                  {editingActivity ? 'Edit Evaluation Activity' : 'Create New Evaluation Activity'}
                </h3>
              </div>
              <button 
                type="button"
                onClick={() => setShowModal(false)}
                disabled={isSavingActivity}
                className="text-slate-400 hover:text-slate-700 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Activity Title:</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. Modern Web Development for Hinunangan Youth"
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              {editingActivity && (
                <EvaluationShareLink activity={editingActivity} form={forms.find(f => f.id === editingActivity.assignedFormId || f.activityId === editingActivity.id)} />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Activity Type:</label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as ActivityType)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  >
                    <option value="training">Skills Training</option>
                    <option value="livelihood">Livelihood Workshop</option>
                    <option value="seminar">Seminar / Lecture</option>
                    <option value="outreach">Community Outreach</option>
                    <option value="community_service">Community Service</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status:</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as ActivityStatus)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  >
                    <option value="active">Active (Open for Evaluation)</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="completed">Completed</option>
                    <option value="draft">Draft</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Participants:</label>
                  <input
                    type="number"
                    min="5"
                    max="500"
                    value={formTargetCount}
                    onChange={(e) => setFormTargetCount(parseInt(e.target.value, 10))}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Conduct Date:</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Evaluation Deadline:</label>
                  <input
                    type="date"
                    value={formDeadline}
                    onChange={(e) => setFormDeadline(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Venue / Location:</label>
                  <input
                    type="text"
                    required
                    value={formVenue}
                    onChange={(e) => setFormVenue(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Beneficiaries:</label>
                  <input
                    type="text"
                    required
                    value={formBeneficiaries}
                    onChange={(e) => setFormBeneficiaries(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Lead Coordinator:</label>
                  <input
                    type="text"
                    value={formCoordinator}
                    onChange={(e) => setFormCoordinator(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Speaker / Resource Person:</label>
                  <input
                    type="text"
                    value={formSpeaker}
                    onChange={(e) => setFormSpeaker(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Program Description:</label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Outline community deliverables and technology transfer objectives..."
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Special Evaluation Instructions for Beneficiaries:</label>
                <textarea
                  rows={2}
                  value={formInstructions}
                  onChange={(e) => setFormInstructions(e.target.value)}
                  placeholder="e.g. Please bring your student ID or signed attendance form for verification."
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  disabled={isSavingActivity}
                  className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingActivity}
                  className="px-5 py-2 rounded-lg text-white font-bold"
                  style={{ backgroundColor: theme.primaryColor }}
                >
                  {isSavingActivity ? 'Saving…' : editingActivity ? 'Save Changes' : 'Create Activity'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Details View Drawer / Modal */}
      {detailActivity && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full p-6 space-y-4 border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-xs font-extrabold uppercase px-2 py-0.5 rounded bg-blue-50 text-blue-900">
                  {detailActivity.activityType}
                </span>
                <h3 className="font-bold text-base text-slate-900 mt-1">{detailActivity.title}</h3>
              </div>
              <button onClick={() => setDetailActivity(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <p className="bg-slate-50 p-3 rounded-lg border border-slate-100 leading-relaxed">
                {detailActivity.description}
              </p>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block text-xs">Date & Venue</span>
                  <span className="font-bold text-slate-900">{detailActivity.date} · {detailActivity.venue}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-xs">Coordinator & Speaker</span>
                  <span className="font-bold text-slate-900">{detailActivity.leadCoordinator}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-xs">Evaluation form</span>
                  <span className="font-bold text-slate-900">{forms.find(form => form.id === detailActivity.assignedFormId || form.activityId === detailActivity.id)?.title || 'Generating'}</span>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-blue-50 border border-blue-100 text-xs">
                <div className="flex justify-between items-baseline mb-1">
                  <span className="font-bold text-blue-950">Participation Quota Progress</span>
                  <span className="font-extrabold text-blue-900 tabular-nums">
                    {evaluations.filter(e => e.activityId === detailActivity.id).length} / {detailActivity.totalTargetParticipants} submissions
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  Target Beneficiaries: {detailActivity.targetBeneficiaries}
                </p>
              </div>

              {role === 'admin' && <div className="space-y-2 border-t border-slate-100 pt-3">
                <h4 className="font-bold text-slate-800">Saved evaluations</h4>
                {evaluations.filter(item => item.activityId === detailActivity.id).map(item => (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded border border-slate-200 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{maskPII ? 'Respondent' : item.participantName}</p>
                      <p className="text-xs text-slate-500">{item.submittedAt.slice(0, 10)} · Mean {item.meanRating}</p>
                    </div>
                    <button type="button" onClick={() => setPrintTarget({ mode: 'completed', activity: detailActivity, evaluation: item })} className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold text-slate-700">
                      <Printer className="h-3.5 w-3.5" /> Print completed
                    </button>
                  </div>
                ))}
                {evaluations.every(item => item.activityId !== detailActivity.id) && <p className="text-xs text-slate-500">No saved evaluations for this activity.</p>}
              </div>}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => {
                  setSelectedActivityId(detailActivity.id);
                  setDetailActivity(null);
                  openEditModal(detailActivity);
                }}
                className="px-4 py-2 rounded-lg bg-slate-100 text-slate-800 font-bold text-xs"
              >
                Edit Activity
              </button>
              <button
                onClick={() => setDetailActivity(null)}
                className="px-4 py-2 rounded-lg text-white font-bold text-xs"
                style={{ backgroundColor: theme.primaryColor }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showImportModal && <EvaluationXlsxImportModal onClose={() => setShowImportModal(false)} />}
      {printTarget && <EvaluationPrintDocument
        mode={printTarget.mode}
        activity={printTarget.activity}
        form={forms.find(form => form.id === printTarget.activity.assignedFormId || form.activityId === printTarget.activity.id)}
        evaluation={printTarget.evaluation}
        theme={theme}
        institutionName={systemSettings.institutionName}
        showRespondent={!maskPII}
      />}

      {removeActivity && (
        <RemoveItemDialog
          kind="activity"
          title={removeActivity.title}
          responses={evaluations.filter(e => e.activityId === removeActivity.id).length}
          onClose={() => setRemoveActivity(null)}
          onArchive={() => deleteActivity(removeActivity.id)}
          onDelete={() => deleteActivity(removeActivity.id, { permanent: true })}
        />
      )}
      {removeDraftForm && (
        <RemoveItemDialog
          kind="form"
          title={removeDraftForm.title || 'Untitled form'}
          responses={formResponses(removeDraftForm)}
          onClose={() => setRemoveDraftForm(null)}
          onArchive={() => deleteForm(removeDraftForm.id)}
          onDelete={() => deleteForm(removeDraftForm.id, { permanent: true })}
        />
      )}
      {sendTarget && <SendEvaluationDialog title={sendTarget.title} formId={sendTarget.formId} onClose={() => setSendTarget(null)} />}
    </div>
  );
};
