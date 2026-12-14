import React, { useEffect, useRef, useState } from 'react';
import { Archive, LoaderCircle, Trash2, X } from 'lucide-react';
import type { Survey } from '../../types';

interface Props {
  survey: Survey;
  onClose: () => void;
  onArchive: (survey: Survey) => Promise<boolean>;
  onDelete: (survey: Survey) => Promise<boolean>;
}

/** Asks how to remove a survey: archive it (keep responses) or delete it permanently. */
export const RemoveSurveyDialog: React.FC<Props> = ({ survey, onClose, onArchive, onDelete }) => {
  const [busy, setBusy] = useState<'archive' | 'delete' | null>(null);
  const [understood, setUnderstood] = useState(false);
  const firstButton = useRef<HTMLButtonElement>(null);
  const responses = survey.responsesCount || 0;
  const alreadyArchived = survey.status === 'closed';

  useEffect(() => {
    firstButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const run = async (kind: 'archive' | 'delete') => {
    setBusy(kind);
    const done = await (kind === 'archive' ? onArchive(survey) : onDelete(survey));
    setBusy(null);
    if (done) onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-xs" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="remove-survey-title"
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="remove-survey-title" className="text-base font-bold text-slate-900">Remove this survey?</h3>
            <p className="mt-1 break-words text-sm text-slate-600">“{survey.title}” has {responses} response{responses === 1 ? '' : 's'}. Choose what should happen.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy !== null} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <section className="rounded-xl border border-slate-200 p-4">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Archive className="h-4 w-4 text-slate-600" aria-hidden="true" /> Archive</h4>
            <p className="mt-1 text-sm text-slate-600">Closes the survey so nobody can answer it. Every response is kept, and you can reopen the survey later by editing its status.</p>
            <button
              ref={firstButton}
              type="button"
              onClick={() => void run('archive')}
              disabled={busy !== null || alreadyArchived}
              className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === 'archive' ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Archive className="h-4 w-4" aria-hidden="true" />}
              {alreadyArchived ? 'Already archived' : busy === 'archive' ? 'Archiving...' : 'Archive survey'}
            </button>
          </section>

          <section className="rounded-xl border border-rose-200 bg-rose-50/50 p-4">
            <h4 className="flex items-center gap-2 text-sm font-bold text-rose-900"><Trash2 className="h-4 w-4" aria-hidden="true" /> Delete permanently</h4>
            <p className="mt-1 text-sm text-rose-900/80">Removes the survey{responses > 0 ? ` and all ${responses} response${responses === 1 ? '' : 's'}` : ''} from the database. This cannot be undone, and its public link stops working.</p>
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-rose-950">
              <input type="checkbox" checked={understood} onChange={event => setUnderstood(event.target.checked)} disabled={busy !== null} className="mt-0.5 h-5 w-5 shrink-0 accent-rose-700" />
              <span>I understand this cannot be undone.</span>
            </label>
            <button
              type="button"
              onClick={() => void run('delete')}
              disabled={busy !== null || !understood}
              className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === 'delete' ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              {busy === 'delete' ? 'Deleting...' : 'Delete permanently'}
            </button>
          </section>
        </div>

        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} disabled={busy !== null} className="min-h-10 rounded-lg px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
        </div>
      </div>
    </div>
  );
};
