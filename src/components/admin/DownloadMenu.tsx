import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';

/** One "Download" button with Excel and CSV choices. `onDownload` builds and saves the file. */
export const DownloadMenu: React.FC<{ extras?: Array<{ label: string; run: () => Promise<void> | void }>; bordered?: boolean; label?: string; title?: string; compact?: boolean; csvLabel?: string; disabled?: boolean; onDownload: (format: 'xlsx' | 'csv') => Promise<void> }> = ({ extras = [], bordered, label = 'Download', title, compact, csvLabel = 'CSV, one table', disabled, onDownload }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (format: 'xlsx' | 'csv' | number) => {
    setOpen(false); setBusy(true); setError('');
    try { if (typeof format === 'number') await extras[format].run(); else await onDownload(format); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The file could not be created.'); } finally { setBusy(false); }
  };
  return (
    <div className="relative shrink-0">
      <button type="button" title={title || label} aria-label={title || label} disabled={disabled || busy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)} className={compact ? (bordered ? 'p-1.5 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 cursor-pointer' : 'p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 cursor-pointer') : 'px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 font-bold text-xs flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-50'}>
        {busy ? <Loader2 className={compact ? 'w-4 h-4 animate-spin' : 'w-4 h-4 animate-spin'} /> : <Download className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />}{!compact && <span>{label}</span>}
      </button>
      {open && (
        <div role="menu" className={`absolute z-20 w-48 ${compact ? 'bottom-full mb-1 left-0' : 'right-0 mt-1'} rounded-lg border border-slate-200 bg-white shadow-lg text-xs`}>
          <button role="menuitem" type="button" onClick={() => void run('xlsx')} className="block w-full text-left px-3 py-2 hover:bg-slate-50">Excel (.xlsx), all sheets</button>
          {extras.map((extra, index) => <button key={extra.label} role="menuitem" type="button" onClick={() => void run(index)} className="block w-full text-left px-3 py-2 hover:bg-slate-50 border-t">{extra.label}</button>)}
          <button role="menuitem" type="button" onClick={() => void run('csv')} className="block w-full text-left px-3 py-2 hover:bg-slate-50 border-t">{csvLabel}</button>
        </div>
      )}
      {error && <p role="alert" className="absolute left-0 bottom-full mb-1 w-56 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-1.5 z-20">{error}</p>}
    </div>
  );
};
