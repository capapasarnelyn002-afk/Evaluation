import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { EvaluationActivityManager } from './EvaluationActivityManager';
import { EvaluationFormBuilder } from './EvaluationFormBuilder';
import { AdminSurveyManager } from './AdminSurveyManager';
import { bestTitleMatch } from '../../utils/titleMatch';
import { Calendar, ClipboardList, FileEdit } from 'lucide-react';
import { SURVEYS_ENABLED } from '../../features';

type Tab = 'activities' | 'forms' | 'surveys';

/** Activities, their Evaluation Forms (after) and Surveys (before) on one page; the data of the surveys and the evaluations stays separate. */
export const ActivitiesWithBuilder: React.FC<{ startOn?: Tab }> = ({ startOn = 'activities' }) => {
  const { activities, surveys } = useApp();
  const firstTab: Tab = !SURVEYS_ENABLED && startOn === 'surveys' ? 'activities' : startOn;
  const [tab, setTab] = useState<Tab>(firstTab);
  const [surveyTitle, setSurveyTitle] = useState('');
  useEffect(() => { setTab(firstTab); }, [firstTab]);

  const withoutSurvey = activities.filter(activity => !bestTitleMatch([activity.title], surveys, entry => entry.title, 0.5));
  const base = 'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors';
  const tabButton = (id: Tab, icon: React.ReactNode, label: string) => (
    <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={`${base} ${tab === id ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}>{icon} {label}</button>
  );
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={SURVEYS_ENABLED ? 'Activities, evaluation forms and surveys' : 'Activities and evaluation forms'} className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
        {tabButton('activities', <Calendar className="h-4 w-4" aria-hidden="true" />, `${SURVEYS_ENABLED ? '1. ' : ''}Activities (${activities.length})`)}
        {SURVEYS_ENABLED && tabButton('surveys', <ClipboardList className="h-4 w-4" aria-hidden="true" />, `2. Surveys (${surveys.length})`)}
        {tabButton('forms', <FileEdit className="h-4 w-4" aria-hidden="true" />, SURVEYS_ENABLED ? '3. Evaluation Forms' : 'Evaluation Forms')}
      </div>
      {SURVEYS_ENABLED && (
        <p className="px-1 text-xs text-slate-600">
          Order: <span className="font-semibold">1. Create the activity</span> → <span className="font-semibold">2. Survey</span> before the activity (needs and expectations) → <span className="font-semibold">3. Evaluation form</span> after the activity (ratings and comments).
        </p>
      )}
      {SURVEYS_ENABLED && tab === 'surveys' && withoutSurvey.length > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {withoutSurvey.length} of {activities.length} activities have no survey with a matching title yet: {withoutSurvey.slice(0, 3).map(activity => `"${activity.title}"`).join(', ')}{withoutSurvey.length > 3 ? ', …' : ''}. Open Activities and press "Create survey" on the activity.
        </p>
      )}
      {tab === 'activities' && (SURVEYS_ENABLED
        ? <EvaluationActivityManager onCreateSurvey={title => { setSurveyTitle(title); setTab('surveys'); }} onOpenSurveys={() => setTab('surveys')} />
        : <EvaluationActivityManager />)}
      {tab === 'forms' && <EvaluationFormBuilder />}
      {SURVEYS_ENABLED && tab === 'surveys' && <AdminSurveyManager createForTitle={surveyTitle} onCreateHandled={() => setSurveyTitle('')} />}
    </div>
  );
};
