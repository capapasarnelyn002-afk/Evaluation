export type SurveyAvailability = 'open' | 'not_found' | 'closed' | 'not_started' | 'ended';

export const SURVEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

export const SURVEY_MESSAGES: Record<Exclude<SurveyAvailability, 'open'>, { code: string; error: string }> = {
  not_found: { code: 'SURVEY_NOT_FOUND', error: 'This survey was not found. Check the link and try again.' },
  closed: { code: 'SURVEY_CLOSED', error: 'This survey is closed and is no longer accepting responses.' },
  not_started: { code: 'SURVEY_NOT_STARTED', error: 'This survey has not opened yet. Please try again on its start date.' },
  ended: { code: 'SURVEY_ENDED', error: 'This survey has ended and is no longer accepting responses.' },
};

/** Today's date (YYYY-MM-DD) in the campus time zone, so survey dates open and close at local midnight. */
export const todayInManila = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

interface SurveyLike {
  status?: string;
  startDate?: string;
  endDate?: string;
}

/** Drafts are never revealed. Only published surveys inside their date range accept responses. */
export const surveyAvailability = (survey: SurveyLike | null | undefined, today: string): SurveyAvailability => {
  if (!survey || survey.status === 'draft' || !survey.status) return 'not_found';
  if (survey.status !== 'published') return 'closed';
  if (survey.startDate && today < survey.startDate) return 'not_started';
  if (survey.endDate && today > survey.endDate) return 'ended';
  return 'open';
};

export interface PublicSurveyQuestion {
  id: string;
  title: string;
  description?: string;
  type: 'rating_scale' | 'single_choice' | 'multiple_choice' | 'text';
  required: boolean;
  options?: string[];
}

/** Only what a respondent needs to see: no status, no counts and no admin fields. */
export const toPublicSurvey = (survey: any) => ({
  id: String(survey.id),
  title: String(survey.title),
  description: String(survey.description ?? ''),
  instructions: survey.instructions ? String(survey.instructions) : '',
  isAnonymous: survey.isAnonymous !== false,
  targetAudience: String(survey.targetAudience ?? ''),
  startDate: String(survey.startDate ?? ''),
  endDate: String(survey.endDate ?? ''),
  questions: (Array.isArray(survey.questions) ? survey.questions : []).map((question: any): PublicSurveyQuestion => ({
    id: String(question.id),
    title: String(question.title),
    ...(question.description ? { description: String(question.description) } : {}),
    type: question.type,
    required: question.required === true,
    ...(Array.isArray(question.options) ? { options: question.options.map(String) } : {}),
  })),
});

export const toPublicSurveyListing = (survey: any) => ({
  id: String(survey.id),
  title: String(survey.title),
  description: String(survey.description ?? ''),
  targetAudience: String(survey.targetAudience ?? ''),
  endDate: String(survey.endDate ?? ''),
  questionCount: Array.isArray(survey.questions) ? survey.questions.length : 0,
});

const clean = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max) : '';

/** Identified surveys need a name; anonymous surveys never store one, even if a client sends it. */
export const readRespondent = (
  survey: { isAnonymous?: boolean },
  body: { respondentName?: unknown; respondentEmail?: unknown } | undefined
): { error: string } | { name?: string; email?: string } => {
  if (survey.isAnonymous !== false) return {};
  const name = clean(body?.respondentName, 120);
  if (name.length < 2) return { error: 'Please enter your name. This survey is not anonymous.' };
  const email = clean(body?.respondentEmail, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter a valid email address or leave it empty.' };
  return { name, ...(email ? { email } : {}) };
};

/** Path of the page where anyone can answer a survey. */
export const surveyPublicPath = (surveyId: string): string => `/survey/${encodeURIComponent(surveyId)}`;
