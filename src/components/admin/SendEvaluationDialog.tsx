import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Facebook, Mail, MessageCircle, MessageSquare, X } from 'lucide-react';

/** "Send" window like Google Forms: the link to give to respondents, copy and share buttons, and a QR code. */
export const SendEvaluationDialog: React.FC<{ title: string; formId: string; onClose: () => void }> = ({ title, formId, onClose }) => {
  const url = `${window.location.origin}/evaluate/${encodeURIComponent(formId)}`;
  const allUrl = `${window.location.origin}/evaluate`;
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);
  const message = `Please evaluate "${title}": ${url}`;

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 220 }).then(setQr).catch(() => setQr(''));
  }, [url]);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const field = document.createElement('textarea');
      field.value = url; field.style.position = 'fixed'; field.style.opacity = '0';
      document.body.appendChild(field); field.select(); document.execCommand('copy'); document.body.removeChild(field);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  const share = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label={`Send ${title}`} onClick={onClose}>
      <div style={{ maxWidth: 460 }} className="max-h-[90vh] w-full overflow-y-auto rounded-xl bg-white p-5 shadow-xl" onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">Send evaluation</h2>
            <p className="mt-0.5 truncate text-xs text-slate-500">{title}</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="no-min-tap inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-100"><X className="h-4 w-4" aria-hidden="true" /></button>
        </div>
        <p className="mt-3 text-xs text-slate-600">Send only this link to the respondents. They open it and answer, with no account and no other step from you.</p>
        <div className="mt-3 flex gap-2">
          <input readOnly aria-label="Evaluation link" value={url} onFocus={event => event.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700" />
          <button type="button" onClick={() => void copy()} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-blue-800 px-3 text-xs font-bold text-white hover:bg-blue-900">
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a className={share} href={`mailto:?subject=${encodeURIComponent(`Evaluation: ${title}`)}&body=${encodeURIComponent(message)}`}><Mail className="h-4 w-4" aria-hidden="true" /> Email</a>
          <a className={share} href={`sms:?&body=${encodeURIComponent(message)}`}><MessageSquare className="h-4 w-4" aria-hidden="true" /> Text message</a>
          <a className={share} target="_blank" rel="noreferrer" href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}><Facebook className="h-4 w-4" aria-hidden="true" /> Facebook</a>
          <a className={share} target="_blank" rel="noreferrer" href={`https://m.me/?text=${encodeURIComponent(message)}`}><MessageCircle className="h-4 w-4" aria-hidden="true" /> Messenger</a>
        </div>
        {qr && (
          <div className="mt-4 flex items-center gap-4 rounded-lg border border-slate-200 p-3">
            <img src={qr} alt={`QR code of the evaluation link for ${title}`} width={110} height={110} />
            <p className="text-xs text-slate-600">Show or print this QR code at the venue. Participants scan it with their phone camera to open the evaluation.</p>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">Prefer one link for every event? Participants can also pick their event at <span className="font-semibold text-slate-700">{allUrl}</span>.</p>
      </div>
    </div>
  );
};
