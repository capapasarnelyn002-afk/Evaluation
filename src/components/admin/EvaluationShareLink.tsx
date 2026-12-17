import React from 'react';
import { Check, Copy, ExternalLink, Link2 } from 'lucide-react';
import type { Activity, EvaluationForm } from '../../types';
import { useApp } from '../../context/AppContext';

/** The evaluation link of one activity: the only link evaluators need. */
export const EvaluationShareLink: React.FC<{ activity: Activity; form?: EvaluationForm }> = ({ activity, form }) => {
  const { addToast } = useApp();
  const [copied, setCopied] = React.useState(false);
  const open = ['active', 'upcoming'].includes(activity.status);

  if (!form) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        The evaluation link appears here as soon as the evaluation form of this activity is ready.
      </p>
    );
  }

  const path = `/evaluate/${encodeURIComponent(form.id)}`;
  const url = `${window.location.origin}${path}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const field = document.createElement('textarea');
      field.value = url;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      const done = document.execCommand('copy');
      document.body.removeChild(field);
      if (!done) {
        addToast({ type: 'error', title: 'Could not copy', description: 'Select the link and copy it manually.' });
        return;
      }
    }
    setCopied(true);
    addToast({ type: 'success', title: 'Evaluation link copied', description: 'Give this link to the evaluators of this activity.' });
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-blue-900"><Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Evaluation link for evaluators</p>
      <div className="flex items-center gap-1.5">
        <input readOnly aria-label={`Evaluation link for ${activity.title}`} value={url} onFocus={event => event.currentTarget.select()} className="min-w-0 flex-1 truncate rounded-md border border-blue-200 bg-white px-2 py-1.5 text-xs text-slate-700" />
        <button type="button" onClick={() => void copy()} className="no-min-tap inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-blue-800 px-2.5 text-xs font-semibold text-white hover:bg-blue-900">
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />} {copied ? 'Copied' : 'Copy'}
        </button>
        <a href={path} target="_blank" rel="noreferrer" aria-label={`Open the evaluation of ${activity.title}`} className="no-min-tap inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-blue-200 bg-white text-blue-800 hover:bg-blue-100">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
      {!open && <p className="mt-1.5 text-xs text-amber-800">This activity is {activity.status}, so evaluators cannot answer yet. Set it to Active or Upcoming.</p>}
    </div>
  );
};
