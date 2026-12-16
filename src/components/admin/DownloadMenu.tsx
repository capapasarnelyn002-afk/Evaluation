import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';

/** One "Download" button with Excel and CSV choices. `onDownload` builds and saves the file. */
export const DownloadMenu: React.FC<{ label?: string; disabled?: boolean; onDownload: (format: 'xlsx' | 'csv') => Promise<void> }> = ({ label = 'Download', disabled, onDownload }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (format: 'xlsx' | 'csv') => {
    setOpen(false); setBusy(true); setError('');
    try { await onDownload(format); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The file could not be created.'); } finally { setBusy(false); }
  };
  return (
    <div className="relative shrink-0">
      <button type="button" disabled={disabled || busy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)} className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 font-bold text-xs flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-50">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}<span>{label}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-lg border border-slate-200 bg-white shadow-lg text-xs">
          <button role="menuitem" type="button" onClick={() => void run('xlsx')} className="block w-full text-left px-3 py-2 hover:bg-slate-50">Excel (.xlsx), all sheets</button>
          <button role="menuitem" type="button" onClick={() => void run('csv')} className="block w-full text-left px-3 py-2 hover:bg-slate-50 border-t">CSV, list only</button>
        </div>
      )}
      {error && <p role="alert" className="absolute right-0 mt-1 w-56 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-1.5 z-20">{error}</p>}
    </div>
  );
};
