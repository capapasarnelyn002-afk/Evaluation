import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudOff, LoaderCircle, RefreshCw, TriangleAlert, WifiOff, X } from 'lucide-react';
import { offlineQueue, useOfflineQueue } from '../utils/offlineQueueStore';
import { MAX_QUEUED_SUBMISSIONS, pendingCount } from '../utils/offlineQueue';
import { isStoredOffline } from '../utils/registerServiceWorker';

const bar = 'mb-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-sm';

/**
 * Status line shown at the top of the public pages: offline notice, responses waiting on this
 * device, "sent" confirmation, and (for a form page) whether it can be opened without internet.
 */
export const OfflineBanner: React.FC<{ readyPaths?: string[] }> = ({ readyPaths }) => {
  const { items, online, sending, sentAt, sentCount } = useOfflineQueue();
  const pending = pendingCount(items);
  const rejected = items.filter(item => item.status === 'rejected');
  const [showSent, setShowSent] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!sentAt) return;
    setShowSent(true);
    const timer = window.setTimeout(() => setShowSent(false), 9000);
    return () => window.clearTimeout(timer);
  }, [sentAt]);

  const readyKey = (readyPaths || []).join('|');
  useEffect(() => {
    if (!readyKey) { setReady(false); return; }
    let cancelled = false;
    const paths = readyKey.split('|');
    const check = () => { void isStoredOffline(paths).then(value => { if (!cancelled) setReady(value); }); };
    const timers = [window.setTimeout(check, 1500), window.setTimeout(check, 5000)];
    return () => { cancelled = true; timers.forEach(window.clearTimeout); };
  }, [readyKey]);

  return (
    <div aria-live="polite">
      {rejected.map(item => (
        <div key={item.id} role="alert" className={`${bar} border-rose-200 bg-rose-50 text-rose-900`}>
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">A saved response could not be sent{item.title ? ` (${item.title})` : ''}.</span>{' '}
            {item.error}
          </p>
          <button type="button" onClick={() => offlineQueue.dismiss(item.id)} aria-label="Dismiss this message" className="-m-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-rose-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}

      {showSent && pending === 0 && (
        <div role="status" className={`${bar} border-emerald-200 bg-emerald-50 text-emerald-900`}>
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1"><span className="font-semibold">{sentCount === 1 ? 'Your saved response was sent.' : `${sentCount} saved responses were sent.`}</span> Thank you!</p>
        </div>
      )}

      {pending >= Math.floor(MAX_QUEUED_SUBMISSIONS * 0.8) && (
        <div role="alert" className={`${bar} border-amber-300 bg-amber-50 text-amber-900`}>
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1"><span className="font-semibold">This device is almost full ({pending} of {MAX_QUEUED_SUBMISSIONS} saved responses).</span> Connect to the internet soon so they can be sent. Do not clear this browser&apos;s data.</p>
        </div>
      )}

      {pending > 0 ? (
        <div role="status" className={`${bar} ${online ? 'border-sky-200 bg-sky-50 text-sky-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {sending ? <LoaderCircle className="mt-0.5 h-5 w-5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <CloudOff className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />}
          <p className="min-w-0 flex-1">
            <span className="font-semibold">{pending === 1 ? '1 response is saved on this device.' : `${pending} responses are saved on this device.`}</span>{' '}
            {online ? (sending ? 'Sending now…' : items.some(item => item.status === 'pending' && item.attempts > 0) ? 'The last attempt did not reach the server. It is still safe on this device and will be tried again automatically.' : 'It will be sent automatically.') : 'It will be sent automatically when the internet is back. Please keep this browser and do not clear its data.'}
          </p>
          {online && !sending && (
            <button type="button" onClick={() => void offlineQueue.flush()} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 text-sm font-semibold text-sky-900 hover:bg-sky-100">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />Send now
            </button>
          )}
        </div>
      ) : !online ? (
        <div role="status" className={`${bar} border-amber-200 bg-amber-50 text-amber-900`}>
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1"><span className="font-semibold">You are offline.</span> You can still fill out a form you opened before. Your answers will be saved on this device and sent when the internet is back.</p>
        </div>
      ) : ready ? (
        <p className="mb-4 flex items-center gap-2 px-1 text-xs text-slate-600">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          This page is saved on your device, so it also works without internet.
        </p>
      ) : null}
    </div>
  );
};

/** Shown instead of the thank-you screen while the response is still waiting on this device. */
export const SavedOnDevicePanel: React.FC<{
  title: string;
  online: boolean;
  sending: boolean;
  onAnother: () => void;
  /** Leave out on a page opened from a direct link, so the participant sees only that form. */
  listHref?: string;
  cardClass: string;
}> = ({ title, online, sending, onAnother, listHref, cardClass }) => (
  <section className={`${cardClass} p-8 text-center sm:p-12`} role="status">
    <CloudOff className="mx-auto h-14 w-14 text-amber-600" aria-hidden="true" />
    <h1 className="mt-4 text-2xl font-bold text-[var(--brand-accent)]">Saved on this device</h1>
    <p className="mx-auto mt-2 max-w-lg text-sm text-slate-700">
      There is no internet connection right now, so your response to “{title}” was saved on this phone or computer.
      It will be sent automatically as soon as the internet is back. Please keep this browser and do not clear its data until it is sent.
    </p>
    <div className="mt-6 flex flex-wrap justify-center gap-3">
      {online && (
        <button type="button" disabled={sending} onClick={() => void offlineQueue.flush()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-accent)] disabled:opacity-60">
          {sending ? <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}Send now
        </button>
      )}
      <button type="button" onClick={onAnother} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-[var(--brand-accent)] hover:bg-slate-50">Fill out another response</button>
      {listHref && <a href={listHref} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-[var(--brand-accent)] hover:bg-slate-50">All evaluations</a>}
    </div>
  </section>
);
