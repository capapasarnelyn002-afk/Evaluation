import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { EvaluationActivityManager } from './EvaluationActivityManager';
import { EvaluationFormBuilder } from './EvaluationFormBuilder';
import { Calendar, FileEdit } from 'lucide-react';

/** Evaluation Activities and the Form Builder on one page (the builder is no longer a separate menu item). */
export const ActivitiesWithBuilder: React.FC<{ startOnBuilder?: boolean }> = ({ startOnBuilder = false }) => {
  const { forms, activities } = useApp();
  const [tab, setTab] = useState<'activities' | 'forms'>(startOnBuilder ? 'forms' : 'activities');
  useEffect(() => { if (startOnBuilder) setTab('forms'); }, [startOnBuilder]);

  const base = 'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors';
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Evaluation activities and forms" className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
        <button type="button" role="tab" aria-selected={tab === 'activities'} onClick={() => setTab('activities')}
          className={`${base} ${tab === 'activities' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
          <Calendar className="h-4 w-4" aria-hidden="true" /> Activities ({activities.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'forms'} onClick={() => setTab('forms')}
          className={`${base} ${tab === 'forms' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
          <FileEdit className="h-4 w-4" aria-hidden="true" /> Evaluation Forms ({forms.length})
        </button>
      </div>
      {tab === 'activities' ? <EvaluationActivityManager /> : <EvaluationFormBuilder />}
    </div>
  );
};
