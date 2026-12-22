import React, { useEffect, useRef, useState } from 'react';
import { isAnswerRequired } from '../utils/requiredQuestions';
import { stripHiddenAnswers, visibleQuestionIds } from '../utils/formLogic';
import { OfflineBanner, SavedOnDevicePanel } from './OfflineBanner';
import { DraftNotice } from './DraftNotice';
import { usePersistentDraft } from '../utils/usePersistentDraft';
import { offlineQueue, useOfflineQueue } from '../utils/offlineQueueStore';
import { isNetworkFailure } from '../utils/offlineQueue';
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, ChevronRight, CircleHelp, ClipboardCheck, Clock, ExternalLink, Inbox, ListChecks, LoaderCircle, MapPin, Search, Send } from 'lucide-react';
import { FormQuestion, WebsiteTheme } from '../types';
import { UniversityLogo } from './UniversityLogo';
import { SURVEYS_ENABLED } from '../features';

interface PublicActivity {
  title: string;
  description: string;
  date: string;
  venue: string;
}

interface PublicForm {
  id: string;
  title: string;
  description: string;
  instructions?: string;
  expiresAt?: string;
  sections: Array<{ id: string; title: string; description?: string; questions: FormQuestion[] }>;
}

interface PublicFormListing {
  id: string;
  title: string;
  activityTitle: string;
  activityDate: string;
  venue: string;
}

interface PublicSurveyListing {
  id: string;
  title: string;
  description: string;
  targetAudience: string;
  endDate: string;
  questionCount: number;
}

interface PublicFormResponse {
  form: PublicForm;
  activity: PublicActivity;
}

/** "2026-12-07" -> "Dec 7, 2026". Anything that is not a plain date is shown as it was saved. */
const formatListDate = (value: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return value || '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

interface ListingCardProps {
  href: string;
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  meta: Array<{ icon: React.ReactNode; text: string }>;
  action: string;
}

/** One tappable row of the public list. Colors that matter come from the page theme; borders and text stay neutral so any theme stays readable. */
const ListingCard: React.FC<ListingCardProps> = ({ href, icon, title, subtitle, meta, action }) => (
  <a
    href={href}
    className="group flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-[border-color,box-shadow] duration-150 hover:border-[color-mix(in_srgb,var(--brand-primary)_45%,white)] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)] sm:p-5"
  >
    <span
      aria-hidden="true"
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
      style={{ backgroundColor: 'color-mix(in srgb, var(--brand-primary) 12%, white)', color: 'var(--brand-primary)' }}
    >
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-base font-semibold leading-snug text-slate-900">{title}</span>
      {subtitle && <span className="mt-0.5 line-clamp-2 block text-sm leading-relaxed text-slate-600">{subtitle}</span>}
      {meta.length > 0 && (
        <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-slate-600">
          {meta.map((item, index) => (
            <span key={index} className="inline-flex min-w-0 items-center gap-1.5">
              <span aria-hidden="true" className="shrink-0 text-slate-400">{item.icon}</span>
              <span className="min-w-0">{item.text}</span>
            </span>
          ))}
        </span>
      )}
    </span>
    <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold" style={{ color: 'var(--brand-primary)' }}>
      <span className="hidden sm:inline">{action}</span>
      <ChevronRight aria-hidden="true" className="h-5 w-5 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
    </span>
  </a>
);

const SectionHeading: React.FC<{ title: string; count: number }> = ({ title, count }) => (
  <h2 className="flex items-center gap-2 pt-2 text-lg font-semibold text-slate-900">
    {title}
    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700">{count}</span>
  </h2>
);

const publicApi = (path: string, init?: RequestInit) => fetch(path, {
  ...init,
  headers: { 'Content-Type': 'application/json', ...init?.headers },
  cache: 'no-store'
});

const emptyAnswer = (value: unknown) =>
  value === undefined || value === null || value === '' ||
  (Array.isArray(value) && value.length === 0);

const isInfoQuestion = (question: FormQuestion) => ['instructions', 'section_title'].includes(question.type);

const questionError = (question: FormQuestion, value: unknown): string => {
  if (!isAnswerRequired(question) || isInfoQuestion(question)) return '';
  if (emptyAnswer(value)) return 'This question is required.';
  if (question.type === 'multiple_choice') {
    const min = question.minSelections || 1;
    return Array.isArray(value) && value.length >= min ? '' : `Select at least ${min}.`;
  }
  if (['rubric_table', 'multiple_choice_grid', 'checkbox_grid'].includes(question.type)) {
    if (!value || typeof value !== 'object') return 'Answer every row.';
    return (question.criteria || []).some(row => emptyAnswer((value as Record<string, unknown>)[row])) ? 'Answer every row.' : '';
  }
  return '';
};

const RatingChoices: React.FC<{
  question: FormQuestion;
  value: unknown;
  name: string;
  onChange: (value: number | string) => void;
}> = ({ question, value, name, onChange }) => {
  const min = question.scaleMin ?? 1;
  const max = question.scaleMax ?? 5;
  const labels = question.type === 'likert_scale' ? question.scaleLabels : undefined;
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={question.label}>
      {Array.from({ length: max - min + 1 }, (_, index) => {
        const score = min + index;
        const label = labels?.[index] || String(score);
        const selected = String(value ?? '') === String(score);
        return (
          <label key={score} className={`min-h-11 cursor-pointer rounded-lg border px-3 py-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-[var(--brand-primary)] focus-within:ring-offset-2 ${selected ? 'border-[var(--brand-primary)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--choice-selected-text,#003366)]' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
            <input className="sr-only" type="radio" name={name} value={score} required={isAnswerRequired(question)} checked={selected} onChange={() => onChange(score)} />
            <span className="inline-flex items-center gap-1.5 font-semibold">{selected && <Check className="h-4 w-4" aria-hidden="true" />}{label}</span>
          </label>
        );
      })}
    </div>
  );
};

const QuestionField: React.FC<{
  question: FormQuestion;
  number: number;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
}> = ({ question, number, value, error, onChange }) => {
  const options = question.options || [];
  const rows = question.criteria || [];
  const name = `question-${question.id}`;
  if (question.type === 'instructions' || question.type === 'section_title') {
    return <p className="rounded-lg border border-[var(--notice-border,#BFD7EE)] bg-[var(--notice-bg,#EAF3FC)] p-3 text-sm text-[var(--notice-text,#1E293B)]">{question.description || question.label}</p>;
  }

  const choiceOptions = question.type === 'yes_no' ? ['Yes', 'No'] : options;
  const isRatingType = ['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'].includes(question.type);
  return (
    <div id={`q-${question.id}`} role="group" aria-labelledby={`${name}-label`} className={`-m-3 scroll-mt-28 space-y-3 rounded-lg p-3 transition-colors ${error ? 'bg-rose-50 ring-1 ring-rose-300' : ''}`}>
      <p id={`${name}-label`} className="font-semibold text-[var(--brand-accent)]">
        {number}. {question.label}{isAnswerRequired(question) && <span className="text-rose-600"> *</span>}
      </p>
      {question.description && <p className="text-sm text-slate-600">{question.description}</p>}
      {isRatingType && (
        <p className="text-sm italic text-slate-600">
          Instruction: select one rating from {question.scaleMin ?? 1} to {question.scaleMax ?? 5}
          {question.scaleMinLabel || question.scaleMaxLabel
            ? ` (${question.scaleMin ?? 1} = ${question.scaleMinLabel || 'lowest'}, ${question.scaleMax ?? 5} = ${question.scaleMaxLabel || 'highest'})`
            : ''}.
        </p>
      )}

      {isRatingType && (
        <RatingChoices question={question} value={value} name={name} onChange={next => onChange(next)} />
      )}

      {['single_choice', 'yes_no'].includes(question.type) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {choiceOptions.map(option => (
            <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm ${value === option ? 'border-[var(--brand-primary)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--choice-selected-text,#003366)]' : 'border-slate-200'}`}>
              <input type="radio" name={name} value={option} required={isAnswerRequired(question)} checked={value === option} onChange={() => onChange(option)} />
              <span className="flex-1">{option}</span>
              {value === option && <Check className="h-4 w-4 shrink-0 text-[var(--brand-primary)]" aria-hidden="true" />}
            </label>
          ))}
        </div>
      )}

      {question.type === 'dropdown' && (
        <select aria-label={question.label} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-3 text-sm" required={isAnswerRequired(question)} value={String(value ?? '')} onChange={event => onChange(event.target.value)}>
          <option value="">Select an answer</option>
          {options.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      )}

      {question.type === 'multiple_choice' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {options.map(option => {
            const selected = Array.isArray(value) && value.includes(option);
            return (
              <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm ${selected ? 'border-[var(--brand-primary)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--choice-selected-text,#003366)]' : 'border-slate-200'}`}>
                <input type="checkbox" checked={selected} onChange={event => onChange(event.target.checked ? [...(Array.isArray(value) ? value : []), option] : (Array.isArray(value) ? value.filter(item => item !== option) : []))} />
                <span className="flex-1">{option}</span>
                {selected && <Check className="h-4 w-4 shrink-0 text-[var(--brand-primary)]" aria-hidden="true" />}
              </label>
            );
          })}
        </div>
      )}

      {['short_text', 'paragraph', 'long_text', 'email', 'date', 'time', 'number'].includes(question.type) && (
        question.type === 'paragraph' || question.type === 'long_text'
          ? <textarea aria-label={question.label} rows={4} maxLength={10000} required={isAnswerRequired(question)} value={String(value ?? '')} onChange={event => onChange(event.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-3 text-sm focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-blue-100" />
          : <input
              aria-label={question.label}
              type={question.type === 'short_text' ? 'text' : question.type}
              maxLength={question.type === 'short_text' || question.type === 'email' ? 10000 : undefined}
              required={isAnswerRequired(question)}
              value={String(value ?? '')}
              onChange={event => onChange(question.type === 'number' ? (event.target.value === '' ? '' : Number(event.target.value)) : event.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-3 text-sm focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
      )}

      {['rubric_table', 'multiple_choice_grid', 'checkbox_grid'].includes(question.type) && (
        <div className="space-y-3">
          {rows.map(row => {
            const rowValue = value && typeof value === 'object' ? (value as Record<string, unknown>)[row] : undefined;
            return (
              <div key={row} className="rounded-lg border border-slate-200 p-3">
                <p className="mb-2 text-sm font-medium text-slate-800">{row}</p>
                <div className="flex flex-wrap gap-2">
                  {question.type === 'rubric_table'
                    ? Array.from({ length: (question.scaleMax ?? 5) - (question.scaleMin ?? 1) + 1 }, (_, index) => {
                        const score = (question.scaleMin ?? 1) + index;
                        const label = options[index] || String(score);
                        return <label key={score} className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-slate-200 px-3 py-2 text-sm">
                          <input type="radio" name={`${name}-${row}`} required={isAnswerRequired(question)} checked={Number(rowValue) === score} onChange={() => onChange({ ...(value as object || {}), [row]: score })} />
                          {label}
                        </label>;
                      })
                    : options.map(option => {
                        const selected = question.type === 'multiple_choice_grid'
                          ? rowValue === option
                          : Array.isArray(rowValue) && rowValue.includes(option);
                        return <label key={option} className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-slate-200 px-3 py-2 text-sm">
                          <input
                            type={question.type === 'multiple_choice_grid' ? 'radio' : 'checkbox'}
                            name={`${name}-${row}`}
                            required={isAnswerRequired(question) && question.type === 'multiple_choice_grid'}
                            checked={selected}
                            onChange={event => {
                              if (question.type === 'multiple_choice_grid') onChange({ ...(value as object || {}), [row]: option });
                              else {
                                const selectedOptions = Array.isArray(rowValue) ? rowValue as string[] : [];
                                onChange({ ...(value as object || {}), [row]: event.target.checked ? [...selectedOptions, option] : selectedOptions.filter(item => item !== option) });
                              }
                            }}
                          />
                          {option}
                        </label>;
                      })}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    </div>
  );
};

export const PublicEvaluationView: React.FC<{ formId?: string; theme: WebsiteTheme }> = ({ formId, theme }) => {
  const [bundle, setBundle] = useState<PublicFormResponse | null>(null);
  const [forms, setForms] = useState<PublicFormListing[]>([]);
  const [openSurveys, setOpenSurveys] = useState<PublicSurveyListing[]>([]);
  const [listSearch, setListSearch] = useState('');
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [comments, setComments] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [evaluatorType, setEvaluatorType] = useState<'' | 'student' | 'outsider'>('');
  const [reloadKey, setReloadKey] = useState(0);
  const [step, setStep] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const idempotencyKey = useRef<string>(crypto.randomUUID());
  const [queuedId, setQueuedId] = useState<string | null>(null);
  const offline = useOfflineQueue();
  // Unfinished answers are kept on this device and restored after a refresh or a closed browser.
  const draft = usePersistentDraft<{ answers: Record<string, unknown>; comments: string; step: number }>(
    bundle && !submitted ? `evaluation:${bundle.form.id}` : null,
    { answers, comments, step },
    saved => {
      setAnswers(saved.answers && typeof saved.answers === 'object' ? saved.answers : {});
      setComments(typeof saved.comments === 'string' ? saved.comments : '');
      setStep(Math.min(Math.max(0, Number(saved.step) || 0), bundle?.form.sections.length ?? 0));
    },
    value => Object.keys(value.answers || {}).length > 0 || Boolean((value.comments || '').trim())
  );

  useEffect(() => {
    const controller = new AbortController();
    if (formId) {
      const tokenStorageKey = `slsu_public_submission_${formId}`;
      const storedToken = window.sessionStorage.getItem(tokenStorageKey);
      const token = storedToken && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(storedToken)
        ? storedToken
        : crypto.randomUUID();
      idempotencyKey.current = token;
      window.sessionStorage.setItem(tokenStorageKey, token);
    }
    setIsLoading(true);
    setError('');
    setBundle(null);
    setForms([]);
    setOpenSurveys([]);
    setStep(0);
    setFieldErrors({});
    const path = formId ? `/api/public/forms/${encodeURIComponent(formId)}` : '/api/public/forms';
    const load = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await publicApi(path, { signal: controller.signal });
          if (!response.headers.get('Content-Type')?.includes('application/json')) {
            throw new Error('The evaluation service returned an invalid response. Please try again.');
          }
          const data = await response.json();
          if (!response.ok) {
            if (response.status === 503 && attempt < 2) {
              await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
              continue;
            }
            if (response.status === 404) throw new Error('This evaluation was not found.');
            if (response.status === 409) throw new Error('This evaluation has not been published yet.');
            if (response.status === 410) throw new Error(data?.code === 'TARGET_REACHED' && typeof data?.error === 'string' ? data.error : 'This evaluation is closed.');
            if (response.status === 503) throw new Error('The evaluation database is temporarily unavailable. Please try again.');
            throw new Error(typeof data?.error === 'string' ? data.error : 'The evaluation could not be loaded.');
          }
          if (formId) {
            if (!data?.form || !data?.activity || !Array.isArray(data.form.sections)) throw new Error('The evaluation service returned an invalid form.');
            setBundle(data as PublicFormResponse);
          } else {
            if (!Array.isArray(data)) throw new Error('The evaluation service returned an invalid list.');
            setForms(data as PublicFormListing[]);
            // Open surveys are a bonus on this page, so a failure here must not hide the evaluations.
            if (SURVEYS_ENABLED) try {
              const surveyResponse = await publicApi('/api/public/surveys', { signal: controller.signal });
              const surveyData = surveyResponse.ok ? await surveyResponse.json() : [];
              if (Array.isArray(surveyData)) setOpenSurveys(surveyData as PublicSurveyListing[]);
            } catch { /* optional section */ }
          }
          return;
        } catch (cause) {
          if (controller.signal.aborted) return;
          if (cause instanceof TypeError && navigator.onLine && attempt < 2) {
            await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            continue;
          }
          if (cause instanceof TypeError && !navigator.onLine) {
            setError('Internet connection unavailable. Reconnect and try again.');
          } else if (cause instanceof Error) {
            setError(cause.message);
          } else {
            setError('The evaluation could not be loaded.');
          }
          return;
        }
      }
    };
    void load().finally(() => { if (!controller.signal.aborted) setIsLoading(false); });
    return () => controller.abort();
  }, [formId, reloadKey]);

  const goBack = () => {
    if (submitted) {
      window.location.replace('/evaluate');
      return;
    }
    if (formId) window.location.assign('/evaluate');
    else if (window.history.length > 1) window.history.back();
    else window.location.assign('/');
  };

  const sections = bundle?.form.sections ?? [];
  const lastStep = sections.length;

  // Questions with a "show only if" rule appear only when the earlier answer matches.
  const shown = visibleQuestionIds(sections, answers);
  const shownIn = (index: number) => (sections[index]?.questions ?? []).filter(question => shown.has(question.id));

  const sectionErrors = (index: number) => {
    const found: Record<string, string> = {};
    for (const question of shownIn(index)) {
      const message = questionError(question, answers[question.id]);
      if (message) found[question.id] = message;
    }
    return found;
  };

  const focusQuestion = (id: string) => {
    window.setTimeout(() => {
      const element = document.getElementById(`q-${id}`);
      if (!element) return;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      element.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    }, 60);
  };

  const goToStep = (next: number) => {
    setStep(next);
    setError('');
    window.scrollTo({ top: 0 });
  };

  const handleNext = () => {
    const found = sectionErrors(step);
    const firstId = shownIn(step).find(question => found[question.id])?.id;
    if (firstId) {
      setFieldErrors(found);
      focusQuestion(firstId);
      return;
    }
    setFieldErrors({});
    goToStep(step + 1);
  };

  const updateAnswer = (id: string, value: unknown) => {
    setAnswers(current => ({ ...current, [id]: value }));
    setFieldErrors(current => {
      if (!current[id]) return current;
      const { [id]: _removed, ...rest } = current;
      return rest;
    });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!bundle) return;
    if (step < lastStep) {
      handleNext();
      return;
    }
    if (!evaluatorType) {
      setError('Please choose whether you are a student or an outsider before submitting.');
      return;
    }
    if (!consentAccepted) {
      setError('Please confirm the consent statement before submitting.');
      return;
    }
    for (let index = 0; index < sections.length; index++) {
      const found = sectionErrors(index);
      const firstId = shownIn(index).find(question => found[question.id])?.id;
      if (firstId) {
        setFieldErrors(found);
        goToStep(index);
        setError(`Some required questions in "${sections[index].title || `Section ${index + 1}`}" still need an answer.`);
        focusQuestion(firstId);
        return;
      }
    }
    setIsSubmitting(true);
    setError('');
    try {
      const response = await publicApi(`/api/public/forms/${encodeURIComponent(bundle.form.id)}/submissions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey.current },
        body: JSON.stringify({ answers: stripHiddenAnswers(sections, answers), comments, consentAccepted, participantCategory: evaluatorType === 'student' ? 'youth_student' : 'community_member' }),
        signal: AbortSignal.timeout(25_000)
      });
      if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('The submission service returned an invalid response.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The evaluation could not be submitted.');
      draft.clear();
      setSubmitted(true);
    } catch (cause) {
      if (isNetworkFailure(cause) || !navigator.onLine) {
        // No connection: keep the response on this device and send it later with the same Idempotency-Key.
        const saved = offlineQueue.enqueue({
          id: idempotencyKey.current,
          kind: 'evaluation',
          targetId: bundle.form.id,
          title: bundle.activity.title,
          path: `/api/public/forms/${encodeURIComponent(bundle.form.id)}/submissions`,
          body: JSON.stringify({ answers: stripHiddenAnswers(sections, answers), comments, consentAccepted, participantCategory: evaluatorType === 'student' ? 'youth_student' : 'community_member' })
        });
        if (saved) {
          draft.clear();
          try { window.sessionStorage.removeItem(`slsu_public_submission_${bundle.form.id}`); } catch { /* optional */ }
          setQueuedId(idempotencyKey.current);
          window.scrollTo({ top: 0 });
        } else {
          setError('There is no internet connection and this device could not save your response. Keep this page open and press Submit again when the connection is back.');
        }
      } else {
        setError(cause instanceof Error ? cause.message : 'The evaluation could not be submitted.');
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

  // Once an evaluation is sent, the browser Back button must not reopen the form.
  useEffect(() => {
    if (!submitted) return;
    window.history.pushState({ evaluationSent: true }, '', window.location.href);
    const keepOnThankYou = () => window.history.pushState({ evaluationSent: true }, '', window.location.href);
    window.addEventListener('popstate', keepOnThankYou);
    return () => window.removeEventListener('popstate', keepOnThankYou);
  }, [submitted]);

  const startAnother = () => {
    window.location.assign(formId ? `/evaluate/${encodeURIComponent(formId)}` : '/evaluate');
  };

  return (
    <main
      className="min-h-[100dvh] px-3 py-6 text-slate-800 sm:px-6 sm:py-10"
      style={{ backgroundColor: theme.pageBgColor }}
    >
      <div className="mx-auto max-w-3xl">
        <OfflineBanner readyPaths={formId ? [`/api/public/forms/${encodeURIComponent(formId)}`] : ['/api/public/forms']} />
        <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onStartOver={() => { draft.clear(); setAnswers({}); setComments(''); setStep(0); setFieldErrors({}); }} />
        <header
          className="mb-5 flex items-center justify-between gap-3 rounded-xl border bg-white px-4 py-4 shadow-sm sm:px-6"
          style={{
            backgroundColor: theme.headerBackgroundColor || theme.headerBgColor,
            color: theme.headerTextColor,
            borderColor: theme.headerBorderColor,
            fontFamily: theme.headerFontFamily,
            fontSize: theme.headerFontSize
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <UniversityLogo alt="Southern Leyte State University" className="h-12 w-14 shrink-0" />
            <div className="min-w-0">
              <p className="truncate text-xs font-bold uppercase tracking-wide" style={{ color: theme.primaryColor }}>
                {theme.headerTitle || theme.siteName}
              </p>
              <p className="truncate text-sm font-semibold" style={{ color: theme.headerTextColor }}>
                {theme.headerSubtitle || theme.siteTagline}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={goBack}
            aria-label={formId ? 'All evaluations' : 'Back'}
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)]"
            style={{ color: theme.accentColor }}
          >
            <ArrowLeft className="h-4 w-4" /><span className="hidden sm:inline">{formId ? 'All evaluations' : 'Back'}</span>
          </button>
        </header>

        {isLoading ? (
          <section className="rounded-xl border border-slate-200 bg-white p-8 text-center"><LoaderCircle className="mx-auto h-6 w-6 animate-spin text-[var(--brand-primary)]" /><p className="mt-3 text-sm text-slate-600">Loading evaluation…</p></section>
        ) : error && !bundle ? (
          <section className="rounded-xl border border-rose-200 bg-white p-6 text-center">
            <p role="alert" className="text-sm text-rose-700">{error}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <button type="button" onClick={() => setReloadKey(current => current + 1)} className="min-h-11 rounded-lg bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white">Retry</button>
              {formId ? <a href="/evaluate" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-[var(--brand-accent)]">View available evaluations <ExternalLink className="h-4 w-4" /></a> : <button type="button" onClick={goBack} className="min-h-11 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-[var(--brand-accent)]">Back</button>}
            </div>
          </section>
        ) : !formId ? (
          <section className="space-y-5">
            <div className="px-1 pb-1">
              <p className="text-sm font-semibold" style={{ color: 'var(--brand-primary)' }}>Public feedback</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Public Activity Evaluations</h1>
              <p className="mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-slate-600">{SURVEYS_ENABLED ? 'Select an active extension activity or an open survey to share your feedback.' : 'Select an active extension activity to share your feedback.'} No account is needed.</p>
            </div>
            {(() => {
              const term = listSearch.trim().toLowerCase();
              const matches = (...values: Array<string | undefined>) => !term || values.some(value => (value || '').toLowerCase().includes(term));
              const shownForms = forms.filter(form => matches(form.activityTitle, form.title, form.venue));
              const shownSurveys = openSurveys.filter(item => matches(item.title, item.description, item.targetAudience));
              const total = forms.length + openSurveys.length;
              if (total === 0) {
                return (
                  <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
                    <Inbox aria-hidden="true" className="mx-auto h-10 w-10 text-slate-400" />
                    <p className="mt-3 text-base font-semibold text-slate-900">Nothing to answer right now</p>
                    <p className="mt-1 text-sm text-slate-600">{SURVEYS_ENABLED ? 'There are no active public evaluations or surveys right now.' : 'There are no active public evaluations right now.'} Please check back later.</p>
                  </div>
                );
              }
              return (
                <>
                  {total >= 6 && (
                    <div className="relative">
                      <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={listSearch}
                        onChange={event => setListSearch(event.target.value)}
                        aria-label={SURVEYS_ENABLED ? 'Search evaluations and surveys' : 'Search evaluations'}
                        placeholder={SURVEYS_ENABLED ? 'Search by activity, venue or survey title' : 'Search by activity or venue'}
                        className="min-h-12 w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 text-base text-slate-900 placeholder:text-slate-500 focus:border-[var(--brand-primary)] focus:outline-2 focus:outline-[var(--brand-primary)] sm:text-sm"
                      />
                    </div>
                  )}
                  {term && shownForms.length === 0 && shownSurveys.length === 0 && (
                    <p role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">Nothing matches &ldquo;{listSearch.trim()}&rdquo;. Try a different word.</p>
                  )}
                  {shownSurveys.length > 0 && (
                    <div className="space-y-3">
                      <SectionHeading title="Surveys · before the activity" count={shownSurveys.length} />
                      {shownSurveys.map(item => (
                        <ListingCard
                          key={item.id}
                          href={`/survey/${encodeURIComponent(item.id)}`}
                          icon={<ListChecks className="h-6 w-6" />}
                          title={item.title}
                          subtitle={item.description || undefined}
                          meta={[
                            { icon: <CircleHelp className="h-3.5 w-3.5" />, text: `${item.questionCount} question${item.questionCount === 1 ? '' : 's'}` },
                            ...(item.targetAudience ? [{ icon: <ClipboardCheck className="h-3.5 w-3.5" />, text: `For ${item.targetAudience}` }] : []),
                            ...(item.endDate ? [{ icon: <Clock className="h-3.5 w-3.5" />, text: `Open until ${formatListDate(item.endDate)}` }] : []),
                          ]}
                          action="Take survey"
                        />
                      ))}
                    </div>
                  )}
                  {shownForms.length > 0 && (
                    <div className="space-y-3">
                      {openSurveys.length > 0 && <SectionHeading title="Evaluations · after the activity" count={shownForms.length} />}
                      {shownForms.map(form => (
                        <ListingCard
                          key={form.id}
                          href={`/evaluate/${encodeURIComponent(form.id)}`}
                          icon={<ClipboardCheck className="h-6 w-6" />}
                          title={form.activityTitle}
                          subtitle={form.title && form.title !== form.activityTitle ? form.title : undefined}
                          meta={[
                            ...(form.activityDate ? [{ icon: <CalendarDays className="h-3.5 w-3.5" />, text: formatListDate(form.activityDate) }] : []),
                            ...(form.venue ? [{ icon: <MapPin className="h-3.5 w-3.5" />, text: form.venue }] : []),
                          ]}
                          action="Evaluate"
                        />
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </section>
        ) : bundle && queuedEntry && queuedEntry.status === 'pending' ? (
          <SavedOnDevicePanel
            title={bundle.activity.title}
            online={offline.online}
            sending={offline.sending}
            onAnother={startAnother}
            listHref="/evaluate"
            cardClass="rounded-xl border border-slate-200 bg-white shadow-sm"
          />
        ) : bundle && submitted ? (
          <section className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm sm:p-12">
            <CheckCircle2 className="mx-auto h-14 w-14 text-[var(--brand-secondary)]" />
            <h1 className="mt-4 text-2xl font-bold text-[var(--brand-accent)]">Thank you for your feedback</h1>
            <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">Your evaluation for {bundle.activity.title} has been saved. Your responses help improve SLSU extension services.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button type="button" onClick={goBack} className="min-h-11 rounded-lg bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-accent)]">Done</button>
            </div>
          </section>
        ) : bundle ? (
          <form noValidate onSubmit={event => void handleSubmit(event)} className="space-y-4">
            <div className="sticky top-0 z-10 -mx-3 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:shadow-sm">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-semibold text-[var(--brand-accent)]">{bundle.activity.title}</span>
                <span className="shrink-0 text-slate-600">{step < lastStep ? `Section ${step + 1} of ${lastStep}` : 'Review and submit'}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Evaluation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(((step + 1) / (lastStep + 1)) * 100)}>
                <div className="h-full rounded-full bg-[var(--brand-primary)] transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${((step + 1) / (lastStep + 1)) * 100}%` }} />
              </div>
            </div>

            {step === 0 && (
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
                <p className="text-sm font-semibold text-[var(--brand-secondary)]">Extension activity evaluation</p>
                <h1 className="mt-2 text-2xl font-bold text-[var(--brand-accent)]">{bundle.activity.title}</h1>
                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{bundle.activity.description}</p>
                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-600">
                  <span>{bundle.activity.date}</span><span>{bundle.activity.venue}</span>
                </div>
                <div className="mt-6 border-t border-slate-200 pt-5">
                  <h2 className="text-lg font-bold text-[var(--brand-accent)]">{bundle.form.title}</h2>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{bundle.form.description}</p>
                  {bundle.form.instructions && <p className="mt-3 rounded-lg border border-[var(--notice-border,#BFD7EE)] bg-[var(--notice-bg,#EAF3FC)] p-3 text-sm text-[var(--notice-text,#1E293B)]">{bundle.form.instructions}</p>}
                </div>
              </section>
            )}

            {step < lastStep ? (
              <section key={sections[step].id} className="flex flex-col gap-8 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
                <div>
                  <h2 className="text-lg font-bold text-[var(--brand-accent)]">{sections[step].title || `Section ${step + 1}`}</h2>
                  {sections[step].description && <p className="mt-1 text-sm text-slate-600">{sections[step].description}</p>}
                </div>
                {shownIn(step).map((question, questionIndex) => (
                  <QuestionField key={question.id} question={question} number={questionIndex + 1} value={answers[question.id]} error={fieldErrors[question.id]} onChange={value => updateAnswer(question.id, value)} />
                ))}
                {shownIn(step).length === 0 && <p className="text-sm text-slate-600">No questions in this section apply to your answers. Press Next to continue.</p>}
              </section>
            ) : (
              <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
                <div>
                  <h2 className="text-lg font-bold text-[var(--brand-accent)]">Review and submit</h2>
                  <p className="mt-1 text-sm text-slate-600">Check your answers, add any comments, then submit.</p>
                </div>
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                  {sections.map((section, index) => {
                    const questions = section.questions.filter(question => !isInfoQuestion(question) && shown.has(question.id));
                    const answered = questions.filter(question => !emptyAnswer(answers[question.id])).length;
                    return (
                      <li key={section.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-800">{section.title || `Section ${index + 1}`}</p>
                          <p className="text-slate-600">{answered} of {questions.length} answered</p>
                        </div>
                        <button type="button" onClick={() => goToStep(index)} className="min-h-10 shrink-0 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-[var(--brand-accent)] hover:bg-[var(--choice-selected-bg,#EAF3FC)]">Edit</button>
                      </li>
                    );
                  })}
                </ul>
                <label className="block text-sm font-semibold text-[var(--brand-accent)]">Comments and suggestions <span className="font-normal text-slate-600">(optional)</span>
                  <textarea value={comments} onChange={event => setComments(event.target.value)} maxLength={5000} rows={4} className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-3 text-sm focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-blue-100" placeholder="Share any additional feedback…" />
                </label>
                <fieldset>
                  <legend className="text-sm font-semibold text-[var(--brand-accent)]">I am a <span className="text-rose-600">*</span></legend>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {([['student', 'Student'], ['outsider', 'Outsider (community member)']] as const).map(([value, label]) => (
                      <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm ${evaluatorType === value ? 'border-[var(--brand-primary)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--choice-selected-text,#003366)]' : 'border-slate-200'}`}>
                        <input type="radio" name="evaluator-type" value={value} checked={evaluatorType === value} onChange={() => { setEvaluatorType(value); setError(''); }} />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="flex items-start gap-3 text-sm text-slate-700">
                  <input type="checkbox" checked={consentAccepted} onChange={event => setConsentAccepted(event.target.checked)} className="mt-1 h-4 w-4 accent-[var(--brand-primary)]" />
                  <span>I agree that my anonymous responses may be used for evaluation, reporting, and improvement of this extension activity.</span>
                </label>
              </section>
            )}

            {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

            <div className="flex items-center justify-between gap-3">
              {step > 0
                ? <button type="button" onClick={() => goToStep(step - 1)} className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 text-sm font-semibold text-[var(--brand-accent)] hover:bg-[var(--choice-selected-bg,#EAF3FC)]"><ArrowLeft className="h-4 w-4" />Back</button>
                : <span />}
              {step < lastStep ? (
                <button type="submit" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary)] px-6 text-sm font-bold text-white hover:bg-[var(--brand-accent)]">
                  {step === lastStep - 1 ? 'Review answers' : 'Next'}<ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button type="submit" disabled={isSubmitting || !consentAccepted || !evaluatorType} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary)] px-6 text-sm font-bold text-white hover:bg-[var(--brand-accent)] disabled:cursor-not-allowed disabled:opacity-60">
                  {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {isSubmitting ? 'Submitting…' : 'Submit evaluation'}
                </button>
              )}
            </div>
          </form>
        ) : null}
        {theme.footerEnabled !== false && (
          <footer
            className="mt-10 border-t px-4 py-6 text-center text-sm"
            style={{
              backgroundColor: theme.footerBackgroundColor,
              color: theme.footerTextColor,
              borderColor: theme.footerBorderColor,
              fontFamily: theme.footerFontFamily,
              fontSize: theme.footerFontSize,
              padding: theme.footerPadding
            }}
          >
            <UniversityLogo alt="" className="mx-auto mb-2 h-10 w-12" />
            <p className="font-semibold">{theme.footerTitle || theme.siteName}</p>
            <p>{theme.footerSubtitle || theme.siteTagline}</p>
          </footer>
        )}
      </div>
    </main>
  );
};

