import React from 'react';
import { CheckCircle2, RotateCcw } from 'lucide-react';

/** Tells the participant that their unfinished answers are kept on this device, and lets them start over. */
export const DraftNotice: React.FC<{ restored: boolean; savedAt: number | null; onStartOver: () => void }> = ({ restored, savedAt, onStartOver }) => {
  if (!restored && !savedAt) return null;
  return (
    <div aria-live="polite" className="mb-4">
      {restored && (
        <div role="status" className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 shadow-sm">
          <RotateCcw className="h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1"><span className="font-semibold">Your unfinished answers were restored.</span> They were saved on this device.</p>
          <button type="button" onClick={onStartOver} className="inline-flex min-h-10 shrink-0 items-center rounded-lg border border-sky-300 bg-white px-3 text-sm font-semibold text-sky-900 hover:bg-sky-100">Start over</button>
        </div>
      )}
      {savedAt && (
        <p className="flex items-center gap-2 px-1 text-xs text-slate-600">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          Answers are saved automatically on this device (last saved {new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).
        </p>
      )}
    </div>
  );
};
