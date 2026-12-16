import React, { useEffect, useMemo, useRef, useState } from 'react';
import { OfflineBanner, SavedOnDevicePanel } from './OfflineBanner';
import { DraftNotice } from './DraftNotice';
import { usePersistentDraft } from '../utils/usePersistentDraft';
import { offlineQueue, useOfflineQueue } from '../utils/offlineQueueStore';
import { isNetworkFailure } from '../utils/offlineQueue';
import { ArrowLeft, Check, CheckCircle2, ClockAlert, LoaderCircle, Lock, Send, ShieldCheck, SearchX } from 'lucide-react';
import type { WebsiteTheme } from '../types';
import { UniversityLogo } from './UniversityLogo';
import type { PublicSurveyQuestion } from '../utils/publicSurvey';

export interface PublicSurvey {
  id: string;
  title: string;
  description: string;
  instructions: string;
  isAnonymous: boolean;
  targetAudience: string;
  startDate: string;
  endDate: string;
  questions: PublicSurveyQuestion[];
}

interface LoadProblem {
  code: string;
  message: string;
  retry: boolean;
}

const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const RATING_LABELS = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

const publicApi = (path: string, init?: RequestInit) => fetch(path, {
  ...init,
  headers: { 'Content-Type': 'application/json', ...init?.headers },
  cache: 'no-store'
});

const isEmpty = (value: unknown) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

const formatDate = (value: string) => {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

/**
 * The page participants see at /survey/{id}. With `previewSurvey` it renders the very same page for an
 * administrator (any status, unsaved edits allowed) and never contacts the server or stores anything.
 */
export const PublicSurveyView: React.FC<{ surveyId: string; theme: WebsiteTheme; previewSurvey?: PublicSurvey }> = ({ surveyId, theme, previewSurvey }) => {
  const isPreview = Boolean(previewSurvey);
  const [survey, setSurvey] = useState<PublicSurvey | null>(null);
  const [problem, setProblem] = useState<LoadProblem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [previewChecked, setPreviewChecked] = useState(false);
  const idempotencyKey = useRef('');
  const [queuedId, setQueuedId] = useState<string | null>(null);
  // Unfinished answers (not the name, email or consent) are kept on this device and restored after a refresh.
  const draft = usePersistentDraft<{ answers: Record<string, unknown> }>(
    survey && !isPreview && !submitted ? `survey:${survey.id}` : null,
    { answers },
    saved => setAnswers(saved.answers && typeof saved.answers === 'object' ? saved.answers : {}),
    value => Object.values(value.answers || {}).some(item => !(item === undefined || item === null || item === '' || (Array.isArray(item) && item.length === 0)))
  );
  const offline = useOfflineQueue();
  const questionRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    if (previewSurvey) {
      setSurvey(previewSurvey);
      setProblem(null);
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    const storageKey = `slsu_public_survey_${surveyId}`;
    let stored: string | null = null;
    try { stored = window.sessionStorage.getItem(storageKey); } catch { /* private mode: a fresh token is fine */ }
    idempotencyKey.current = stored && UUID_V4.test(stored) ? stored : crypto.randomUUID();
    try { window.sessionStorage.setItem(storageKey, idempotencyKey.current); } catch { /* optional */ }

    setIsLoading(true);
    setProblem(null);
    setSurvey(null);
    const load = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await publicApi(`/api/public/surveys/${encodeURIComponent(surveyId)}`, { signal: controller.signal });
          const data = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : null;
          if (response.ok) {
            if (!data?.survey || !Array.isArray(data.survey.questions)) throw new Error('The survey service returned an invalid survey.');
            setSurvey(data.survey as PublicSurvey);
            return;
          }
          if (response.status === 503 && attempt < 2) {
            await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            continue;
          }
          setProblem({ code: data?.code || 'ERROR', message: data?.error || 'This survey could not be loaded.', retry: response.status >= 500 });
          return;
        } catch (cause) {
          if (controller.signal.aborted) return;
          if (cause instanceof TypeError && navigator.onLine && attempt < 2) {
            await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            continue;
          }
          setProblem({
            code: 'NETWORK',
            message: cause instanceof TypeError && !navigator.onLine ? 'Internet connection unavailable. Reconnect and try again.' : cause instanceof Error ? cause.message : 'This survey could not be loaded.',
            retry: true
          });
          return;
        }
      }
    };
    void load().finally(() => { if (!controller.signal.aborted) setIsLoading(false); });
    return () => controller.abort();
  }, [surveyId, reloadKey, previewSurvey]);

  const answered = useMemo(
    () => (survey ? survey.questions.filter(question => !isEmpty(answers[question.id])).length : 0),
    [survey, answers]
  );
  const total = survey?.questions.length ?? 0;

  const setAnswer = (id: string, value: unknown) => {
    setAnswers(previous => ({ ...previous, [id]: value }));
    setErrors(previous => {
      if (!previous[id]) return previous;
      const { [id]: _removed, ...rest } = previous;
      return rest;
    });
  };

  const validate = (current: PublicSurvey): Record<string, string> => {
    const found: Record<string, string> = {};
    for (const question of current.questions) {
      if (question.required && isEmpty(answers[question.id])) found[question.id] = 'This question is required.';
    }
    if (!current.isAnonymous) {
      if (name.trim().length < 2) found.__name = 'Please enter your name.';
      if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.__email = 'Enter a valid email address or leave it empty.';
    }
    if (!consent) found.__consent = 'Please confirm the privacy notice to submit.';
    return found;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!survey || isSubmitting) return;
    setFormError('');
    setPreviewChecked(false);
    const found = validate(survey);
    setErrors(found);
    const firstKey = [...survey.questions.map(question => question.id), '__name', '__email', '__consent'].find(key => found[key]);
    if (firstKey) {
      const target = questionRefs.current[firstKey];
      target?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      target?.querySelector<HTMLElement>('input,textarea,button')?.focus({ preventScroll: true });
      return;
    }

    if (isPreview) {
      setPreviewChecked(true);
      return;
    }

    const submissionBody = JSON.stringify({
      answers: Object.fromEntries(Object.entries(answers).filter(([, value]) => !isEmpty(value))),
      consentAccepted: true,
      ...(survey.isAnonymous ? {} : { respondentName: name.trim(), respondentEmail: email.trim() })
    });
    setIsSubmitting(true);
    try {
      const response = await publicApi(`/api/public/surveys/${encodeURIComponent(survey.id)}/responses`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey.current },
        body: submissionBody,
        signal: AbortSignal.timeout(25_000)
      });
      const data = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : null;
      if (response.ok) {
        draft.clear();
        try { window.sessionStorage.removeItem(`slsu_public_survey_${survey.id}`); } catch { /* optional */ }
        setSubmitted(true);
        window.scrollTo({ top: 0 });
        return;
      }
      if (response.status === 404 || response.status === 409) {
        setSurvey(null);
        setProblem({ code: data?.code || 'ERROR', message: data?.error || 'This survey is no longer open.', retry: false });
        return;
      }
      if (response.status === 429) setFormError('Too many submissions from this network. Please wait a few minutes and try again.');
      else setFormError(typeof data?.error === 'string' ? data.error : 'Your response could not be saved. Please try again.');
    } catch (cause) {
      if (isNetworkFailure(cause) || !navigator.onLine) {
        // No connection: keep the response on this device and send it later with the same Idempotency-Key.
        const saved = offlineQueue.enqueue({
          id: idempotencyKey.current,
          kind: 'survey',
          targetId: survey.id,
          title: survey.title,
          path: `/api/public/surveys/${encodeURIComponent(survey.id)}/responses`,
          body: submissionBody
        });
        if (saved) {
          draft.clear();
          try { window.sessionStorage.removeItem(`slsu_public_survey_${survey.id}`); } catch { /* optional */ }
          setQueuedId(idempotencyKey.current);
          window.scrollTo({ top: 0 });
        } else {
          setFormError('There is no internet connection and this device could not save your response. Keep this page open and press Submit again when the connection is back.');
        }
      } else {
        setFormError('Your response could not be sent. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // When a queued response has been delivered, switch to the normal thank-you screen.
  const queuedEntry = queuedId ? offline.items.find(item => item.id === queuedId) : undefined;
  useEffect(() => {
    if (queuedId && !queuedEntry) {
      setQueuedId(null);
      setSubmitted(true);
    }
  }, [queuedId, queuedEntry]);

  const card = 'rounded-xl border border-slate-200 bg-white shadow-sm';
  const inputClass = 'min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-base text-slate-900 outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20';

  const renderQuestion = (question: PublicSurveyQuestion, index: number) => {
    const value = answers[question.id];
    const error = errors[question.id];
    const labelId = `sq-${question.id}-label`;
    return (
      <div
        key={question.id}
        ref={node => { questionRefs.current[question.id] = node; }}
        role="group"
        aria-labelledby={labelId}
        aria-describedby={error ? `sq-${question.id}-error` : undefined}
        className={`${card} p-4 sm:p-5 ${error ? 'border-rose-400 bg-rose-50/40' : ''}`}
      >
        <p id={labelId} className="text-base font-semibold text-slate-900">
          <span className="mr-1.5 text-slate-500">{index + 1}.</span>{question.title}
          {question.required && <span className="ml-1 text-rose-700" aria-hidden="true">*</span>}
          {question.required && <span className="sr-only"> (required)</span>}
        </p>
        {question.description && <p className="mt-1 text-sm text-slate-600">{question.description}</p>}

        <div className="mt-3">
          {question.type === 'rating_scale' && (
            <div>
              <div role="radiogroup" aria-labelledby={labelId} className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map(score => {
                  const selected = value === score;
                  return (
                    <button
                      key={score}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`${score} of 5, ${RATING_LABELS[score - 1]}`}
                      onClick={() => setAnswer(question.id, score)}
                      className={`relative flex min-h-14 items-center justify-center rounded-lg border text-lg font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] focus-visible:ring-offset-2 ${selected ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
                    >
                      {score}
                      {selected && <Check className="absolute right-1 top-1 h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 flex justify-between text-xs text-slate-600" aria-hidden="true"><span>1 · Poor</span><span>5 · Excellent</span></div>
            </div>
          )}

          {question.type === 'single_choice' && (
            <div className="space-y-2">
              {(question.options || []).map(option => {
                const selected = value === option;
                return (
                  <label key={option} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-base has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand-primary)] ${selected ? 'border-[var(--brand-primary)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--choice-selected-text,#003366)]' : 'border-slate-300 bg-white hover:bg-slate-50'}`}>
                    <input type="radio" className="sr-only" name={question.id} checked={selected} onChange={() => setAnswer(question.id, option)} />
                    <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]' : 'border-slate-400'}`}>{selected && <span className="h-2 w-2 rounded-full bg-white" />}</span>
                    <span className="min-w-0 break-words">{option}</span>
                  </label>
                );
              })}
            </div>
          )}

          {question.type === 'multiple_choice' && (
            <div className="space-y-2">
              <p className="text-xs text-slate-600">Select all that apply.</p>
              {(question.options || []).map(option => {
                const list = Array.isArray(value) ? (value as string[]) : [];
                const selected = list.includes(option);
                return (
                  <label key={option} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-base has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand-primary)] ${selected ? 'border-[var(--brand-primary)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--choice-selected-text,#003366)]' : 'border-slate-300 bg-white hover:bg-slate-50'}`}>
                    <input type="checkbox" className="sr-only" checked={selected} onChange={() => setAnswer(question.id, selected ? list.filter(item => item !== option) : [...list, option])} />
                    <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 ${selected ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white' : 'border-slate-400'}`}>{selected && <Check className="h-3.5 w-3.5" />}</span>
                    <span className="min-w-0 break-words">{option}</span>
                  </label>
                );
              })}
            </div>
          )}

          {question.type === 'text' && (
            <textarea
              aria-labelledby={labelId}
              rows={4}
              maxLength={10000}
              value={typeof value === 'string' ? value : ''}
              onChange={event => setAnswer(question.id, event.target.value)}
              className={`${inputClass} py-2.5`}
            />
          )}
        </div>
        {error && <p id={`sq-${question.id}-error`} role="alert" className="mt-2 text-sm font-medium text-rose-700">{error}</p>}
      </div>
    );
  };

  const renderProblem = () => {
    const closed = problem && ['SURVEY_CLOSED', 'SURVEY_ENDED', 'SURVEY_NOT_STARTED'].includes(problem.code);
    const Icon = closed ? ClockAlert : SearchX;
    return (
      <section className={`${card} p-8 text-center sm:p-12`}>
        <Icon className="mx-auto h-12 w-12 text-slate-400" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-bold text-[var(--brand-accent)]">{closed ? 'This survey is not open' : 'Survey unavailable'}</h1>
        <p role={problem?.retry ? 'alert' : 'status'} className="mx-auto mt-2 max-w-md text-sm text-slate-600">{problem?.message}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {problem?.retry && <button type="button" onClick={() => setReloadKey(current => current + 1)} className="min-h-11 rounded-lg bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-accent)]">Try again</button>}
          <a href="/evaluate" className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-5 text-sm font-semibold text-[var(--brand-accent)] hover:bg-[var(--choice-selected-bg,#EAF3FC)]">See open evaluations and surveys</a>
        </div>
      </section>
    );
  };

  return (
    <div className={isPreview ? 'min-h-full px-3 py-5 text-slate-800 sm:px-6' : 'min-h-[100dvh] px-3 py-6 text-slate-800 sm:px-6 sm:py-10'} style={{ backgroundColor: theme.pageBgColor }}>
      <div className="mx-auto max-w-3xl">
        {!isPreview && <OfflineBanner readyPaths={[`/api/public/surveys/${encodeURIComponent(surveyId)}`]} />}
        {!isPreview && <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onStartOver={() => { draft.clear(); setAnswers({}); setErrors({}); }} />}
        {isPreview && (
          <p role="note" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">
            Preview: this is exactly what participants will see. You can try it, but nothing is sent or saved.
          </p>
        )}
        <header
          className="mb-5 flex items-center justify-between gap-3 rounded-xl border bg-white px-4 py-4 shadow-sm sm:px-6"
          style={{ backgroundColor: theme.headerBackgroundColor || theme.headerBgColor, color: theme.headerTextColor, borderColor: theme.headerBorderColor }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <UniversityLogo alt="Southern Leyte State University" className="h-12 w-14 shrink-0" />
            <div className="min-w-0">
              <p className="truncate text-xs font-bold uppercase tracking-wide" style={{ color: theme.primaryColor }}>{theme.headerTitle || theme.siteName}</p>
              <p className="truncate text-sm font-semibold" style={{ color: theme.headerTextColor }}>{theme.headerSubtitle || theme.siteTagline}</p>
            </div>
          </div>
          {isPreview ? (
            <span className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold opacity-70" style={{ color: theme.accentColor }}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">All forms</span>
            </span>
          ) : (
            <a href="/evaluate" className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold hover:bg-slate-50" style={{ color: theme.accentColor }}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">All forms</span><span className="sr-only sm:hidden">All forms</span>
            </a>
          )}
        </header>

        {isLoading ? (
          <section className={`${card} p-8 text-center`} role="status"><LoaderCircle className="mx-auto h-6 w-6 animate-spin text-[var(--brand-primary)]" aria-hidden="true" /><p className="mt-3 text-sm text-slate-600">Loading survey…</p></section>
        ) : problem || !survey ? (
          renderProblem()
        ) : queuedEntry && queuedEntry.status === 'pending' ? (
          <SavedOnDevicePanel
            title={survey.title}
            online={offline.online}
            sending={offline.sending}
            onAnother={() => window.location.assign(`/survey/${encodeURIComponent(survey.id)}`)}
            listHref="/evaluate"
            cardClass={card}
          />
        ) : submitted ? (
          <section className={`${card} p-8 text-center sm:p-12`}>
            <CheckCircle2 className="mx-auto h-14 w-14 text-[var(--brand-secondary)]" aria-hidden="true" />
            <h1 className="mt-4 text-2xl font-bold text-[var(--brand-accent)]">Thank you!</h1>
            <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">Your response to “{survey.title}” has been saved. Your answers help improve SLSU extension services.</p>
            <a href="/evaluate" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-accent)]">See other open evaluations and surveys</a>
          </section>
        ) : (
          <form noValidate onSubmit={event => void handleSubmit(event)} className="space-y-4">
            <section className={`${card} p-5 sm:p-6`}>
              <h1 className="text-2xl font-bold text-[var(--brand-accent)]">{survey.title}</h1>
              {survey.description && <p className="mt-2 text-sm text-slate-700">{survey.description}</p>}
              <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-600">
                {survey.targetAudience && <div><dt className="inline font-semibold">For: </dt><dd className="inline">{survey.targetAudience}</dd></div>}
                {survey.endDate && <div><dt className="inline font-semibold">Open until: </dt><dd className="inline">{formatDate(survey.endDate)}</dd></div>}
              </dl>
              {survey.instructions && <p className="mt-4 rounded-lg border border-[var(--notice-border,#BFD7EE)] bg-[var(--notice-bg,#EAF3FC)] px-3 py-2.5 text-sm text-[var(--notice-text,#1E293B)]">{survey.instructions}</p>}
              <p className="mt-4 flex items-start gap-2 text-sm text-slate-700">
                {survey.isAnonymous ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" /> : <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />}
                {survey.isAnonymous ? 'This survey is anonymous. Your name is not collected.' : 'This survey is not anonymous. Your name is saved with your answers.'}
              </p>
              <p className="mt-3 text-xs text-slate-600">Fields marked <span className="text-rose-700">*</span> are required.</p>
            </section>

            <div className="sticky top-0 z-10 -mx-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:shadow-sm">
              <div className="flex items-baseline justify-between gap-3 text-sm"><span className="truncate font-semibold text-[var(--brand-accent)]">{survey.title}</span><span className="shrink-0 text-slate-600">{answered} of {total} answered</span></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Survey progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered}>
                <div className="h-full rounded-full bg-[var(--brand-primary)] transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${total ? (answered / total) * 100 : 0}%` }} />
              </div>
            </div>

            {survey.questions.map(renderQuestion)}

            {!survey.isAnonymous && (
              <section className={`${card} space-y-4 p-4 sm:p-5`}>
                <h2 className="text-base font-semibold text-slate-900">Your details</h2>
                <div ref={node => { questionRefs.current.__name = node; }}>
                  <label htmlFor="survey-name" className="mb-1.5 block text-sm font-semibold text-slate-700">Full name <span className="text-rose-700" aria-hidden="true">*</span></label>
                  <input id="survey-name" type="text" autoComplete="name" required maxLength={120} value={name} onChange={event => { setName(event.target.value); setErrors(previous => ({ ...previous, __name: '' })); }} aria-invalid={Boolean(errors.__name)} aria-describedby={errors.__name ? 'survey-name-error' : undefined} className={inputClass} />
                  {errors.__name && <p id="survey-name-error" role="alert" className="mt-1.5 text-sm font-medium text-rose-700">{errors.__name}</p>}
                </div>
                <div ref={node => { questionRefs.current.__email = node; }}>
                  <label htmlFor="survey-email" className="mb-1.5 block text-sm font-semibold text-slate-700">Email <span className="font-normal text-slate-500">(optional)</span></label>
                  <input id="survey-email" type="email" autoComplete="email" maxLength={200} value={email} onChange={event => { setEmail(event.target.value); setErrors(previous => ({ ...previous, __email: '' })); }} aria-invalid={Boolean(errors.__email)} aria-describedby={errors.__email ? 'survey-email-error' : undefined} className={inputClass} />
                  {errors.__email && <p id="survey-email-error" role="alert" className="mt-1.5 text-sm font-medium text-rose-700">{errors.__email}</p>}
                </div>
              </section>
            )}

            <section ref={node => { questionRefs.current.__consent = node; }} className={`${card} p-4 sm:p-5 ${errors.__consent ? 'border-rose-400 bg-rose-50/40' : ''}`}>
              <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-800">
                <input type="checkbox" checked={consent} onChange={event => { setConsent(event.target.checked); setErrors(previous => ({ ...previous, __consent: '' })); }} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand-primary)]" aria-describedby={errors.__consent ? 'survey-consent-error' : undefined} />
                <span>I agree that my answers may be collected and used by SLSU-Hinunangan to improve its extension services, in line with the Data Privacy Act of 2012.</span>
              </label>
              {errors.__consent && <p id="survey-consent-error" role="alert" className="mt-2 text-sm font-medium text-rose-700">{errors.__consent}</p>}
            </section>

            {formError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{formError}</p>}
            {Object.keys(errors).some(key => errors[key]) && <p role="alert" className="text-sm font-medium text-rose-700">Please fix the highlighted items above, then submit again.</p>}

            {previewChecked && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">Preview only: your answers passed the checks. Nothing was sent or saved.</p>}

            <button type="submit" disabled={isSubmitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary)] px-5 text-base font-bold text-white transition-colors hover:bg-[var(--brand-accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Send className="h-5 w-5" aria-hidden="true" />}
              {isSubmitting ? 'Submitting…' : 'Submit survey'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
