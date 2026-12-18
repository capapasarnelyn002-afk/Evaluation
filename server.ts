import express from 'express';
import { isMandatoryRating } from './src/utils/requiredQuestions.js';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { checkDatabaseHealth } from './lib/databaseHealth.js';
import { normalizeActivityInput } from './src/utils/activityInput.js';
import { createControlNumber, createEvaluationId } from './src/utils/evaluationIdentifiers.js';
import { deviceKind, isSessionAllowed, readDeviceSessions, registerSession, releaseSession, replacedMessage, sessionIdFromToken, type DeviceKind, type DeviceSessions } from './src/utils/deviceSessions.js';
import { SHEET_SERIAL_PATTERN, alreadySavedMessage, classifySave, savedSheetFrom, sheetControlNumber, sheetMark, type SavedSheet } from './src/utils/sheetSerial.js';
import { stripHiddenAnswers, validateFormLogic, visibleQuestionIds } from './src/utils/formLogic.js';
import { sanitizeLoginPage } from './src/utils/loginPage.js';
import { createLoginThrottle } from './src/utils/loginThrottle.js';
import { THEME_SCHEMA_VERSION, migrateLegacyTheme as migrateLegacyThemeColors } from './src/utils/legacyTheme.js';
import {
  SURVEY_ID_PATTERN, SURVEY_MESSAGES, readRespondent, surveyAvailability, toPublicSurvey, toPublicSurveyListing, todayInManila
} from './src/utils/publicSurvey.js';

dotenv.config({ path: ['.env.local', '.env'] });

export const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '10mb' }));
app.set('trust proxy', 1);
const loginThrottle = createLoginThrottle();

const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)?.replace(/\/+$/, '');
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_SECRET;
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

let persistenceQueue = Promise.resolve();
let lastSnapshotHydratedAt = 0;
let snapshotRefreshPromise: Promise<void> | undefined;

app.use((req, res, next) => {
  const isStateMutation =
    req.path.startsWith('/api/') &&
    !req.path.startsWith('/api/ai/') &&
    !req.path.startsWith('/api/auth/') &&
    !/^\/api\/public\/forms\/[^/]+\/submissions$/.test(req.path) &&
    !/^\/api\/public\/surveys\/[^/]+\/responses$/.test(req.path) &&
    req.path !== '/api/account/password' &&
    req.path !== '/api/theme' &&
    req.path !== '/api/theme/reset' &&
    req.path !== '/api/settings' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);

  if (isStateMutation) {
    const sendJson = res.json.bind(res);
    let saveStarted = false;
    res.json = ((body: unknown) => {
      if (res.statusCode >= 400 || saveStarted) return sendJson(body);
      saveStarted = true;

      const currentSave = persistenceQueue.then(() => saveServerState());
      persistenceQueue = currentSave.catch((error: unknown) => {
        console.error('Failed to persist application data to Supabase:', error);
      });
      void currentSave.then(
        () => sendJson(body),
        (error: unknown) => {
          console.error('Failed to persist application data to Supabase:', error);
          if (!res.headersSent) {
            res.status(500);
            sendJson({ error: 'The database could not save this change.' });
          }
        }
      );
      return res;
    }) as typeof res.json;
  }

  next();
});

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
  next();
});

app.use('/api', async (req, res, next) => {
  const isConfigurationRoute = ['/theme', '/theme/reset', '/settings', '/public/config'].includes(req.path);
  if (req.method === 'GET' || isConfigurationRoute) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Vary', 'Authorization');
  }
  if (['/health', '/database/status', '/auth/logout'].includes(req.path) || req.path.startsWith('/public/forms') || req.path.startsWith('/public/surveys')) return next();

  try {
    await persistenceQueue;
    if (!isConfigurationRoute && Date.now() - lastSnapshotHydratedAt > 1000) {
      snapshotRefreshPromise ||= hydrateServerState().finally(() => { snapshotRefreshPromise = undefined; });
      await snapshotRefreshPromise;
    }
    return next();
  } catch (error) {
    console.error('Failed to synchronize application state from Supabase:', error);
    return res.status(503).json({ error: 'The application database is temporarily unavailable.' });
  }
});

// Initialize Gemini SDK with User-Agent as instructed by skill
const geminiApiKey = process.env.GEMINI_API_KEY;
let ai: GoogleGenAI | null = null;
if (geminiApiKey) {
  ai = new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// In-memory data store for server-side persistence during session
interface ServerActivity {
  id: string;
  title: string;
  activityType: 'training' | 'livelihood' | 'seminar' | 'outreach' | 'community_service';
  description: string;
  instructions?: string;
  date: string;
  startDate?: string;
  deadline?: string;
  venue: string;
  targetBeneficiaries: string;
  organizingDepartment: string;
  leadCoordinator: string;
  trainerOrSpeaker: string;
  status: 'active' | 'completed' | 'upcoming' | 'draft' | 'archived';
  surveyMode?: 'online' | 'offline';
  totalTargetParticipants: number;
  assignedFormId?: string;
  createdAt?: string;
}

interface ServerEvaluation {
  id: string;
  activityId: string;
  formId?: string;
  formSnapshot?: any;
  customAnswers?: Record<string, unknown>;
  participantName: string;
  participantEmail: string;
  participantPhone?: string;
  participantCategory: string;
  controlNumber: string;
  verificationMethod: string;
  coreRatings: Record<string, number>;
  specificRatings: Record<string, number>;
  meanRating: number;
  comments: {
    strengths: string;
    improvements: string;
    suggestions: string;
  };
  sentiment: {
    overall: 'positive' | 'neutral' | 'negative';
    score: number;
    topics: string[];
    concernUrgency: 'low' | 'medium' | 'high' | 'critical';
  };
  submissionSource: 'online' | 'offline_synced';
  submittedAt: string;
  syncedAt?: string;
  deviceInfo: string;
  verified: boolean;
  consentAccepted: boolean;
  adminFollowUpStatus?: 'none' | 'pending' | 'in_progress' | 'resolved';
  adminNotes?: string;
}

interface AuditLog {
  id: string;
  timestamp: string;
  adminName: string;
  action: string;
  resourceId: string;
  participantControlNumber?: string;
  reason: string;
  ipAddress?: string;
}

export interface ServerUser {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'participant';
  department: string;
  title: string;
  status: 'active' | 'inactive';
  lastLogin: string;
}

const users: ServerUser[] = [];

let systemSettings = {
  institutionName: 'Southern Leyte State University - Hinunangan Campus',
  campusCode: 'SLSU-HIN',
  leadDepartment: 'Faculty of Computer Studies and Information Technology (FCSIT)',
  minimumTurnoutTargetPct: 80,
  targetSatisfactionMean: 4.00,
  autoSyncOnReconnect: true,
  enableDataPrivacyMasking: true,
  accreditationCycle: 'AACCUP Level III Re-Accreditation (May 2026)',
  academicYear: '2025-2026'
};

const activities: ServerActivity[] = [];

const evaluations: ServerEvaluation[] = [];

const auditLogs: AuditLog[] = [];

/** Thrown when a valid sign-in no longer holds its place: another laptop (or cellphone) signed in to the same account. */
class SessionReplacedError extends Error {
  constructor(public readonly kind: DeviceKind) { super(replacedMessage(kind)); }
}

interface AuthenticatedAccount extends ServerUser { deviceSessions: DeviceSessions | null; sessionId: string }

/**
 * Validates the access token with Supabase and returns the account. Unless `allowUnregistered` is set, the sign-in
 * must also hold one of the account's two device slots (one laptop, one cellphone).
 */
async function getAuthenticatedAccount(accessToken: string, options: { allowUnregistered?: boolean; userAgent?: string } = {}): Promise<AuthenticatedAccount | null> {
  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error('Supabase authentication configuration is missing.');
  }

  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: supabasePublishableKey, Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) return null;

  const authUser = await response.json() as { id?: string; app_metadata?: unknown };
  if (!authUser.id) return null;
  const account = users.find(user => user.id === authUser.id);
  if (!account || account.status !== 'active') return null;

  const deviceSessions = readDeviceSessions(authUser.app_metadata);
  const sessionId = sessionIdFromToken(accessToken);
  if (!options.allowUnregistered && !isSessionAllowed(deviceSessions, sessionId)) throw new SessionReplacedError(deviceKind(options.userAgent));
  return Object.assign({}, account, { deviceSessions, sessionId });
}

app.use('/api', async (req, res, next) => {
  const isPublicFormRead = req.method === 'GET' && /^\/public\/forms(?:\/[^/]+)?$/.test(req.path);
  const isPublicSubmission = req.method === 'POST' && /^\/public\/forms\/[^/]+\/submissions$/.test(req.path);
  const isPublicSurveyRead = req.method === 'GET' && /^\/public\/surveys(?:\/[^/]+)?$/.test(req.path);
  const isPublicSurveySubmission = req.method === 'POST' && /^\/public\/surveys\/[^/]+\/responses$/.test(req.path);
  if (
    isPublicFormRead ||
    isPublicSubmission ||
    isPublicSurveyRead ||
    isPublicSurveySubmission ||
    ['/public/config', '/auth/login', '/auth/refresh', '/auth/me', '/auth/logout', '/auth/claim-session', '/database/status', '/health'].includes(req.path)
  ) return next();

  const accessToken = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!accessToken) return res.status(401).json({ error: 'A valid sign-in session is required.' });

  try {
    const account = await getAuthenticatedAccount(accessToken, { userAgent: req.get('user-agent') });
    if (!account) return res.status(401).json({ error: 'Your sign-in session is invalid or has expired.' });
    res.locals.user = account;

    if (account.role !== 'admin') return res.status(403).json({ error: 'Administrator access is required.' });

    return next();
  } catch (error) {
    if (error instanceof SessionReplacedError) return res.status(401).json({ code: 'SESSION_REPLACED', error: error.message });
    console.error('Supabase API authentication failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
});

// Helper for local heuristic sentiment & topic classification
function analyzeSentimentAndTopics(commentsText: string) {
  const lower = commentsText.toLowerCase();
  
  let posCount = 0;
  let negCount = 0;

  const positiveWords = ['patient', 'excellent', 'useful', 'great', 'outstanding', 'gentle', 'clear', 'helpful', 'high quality', 'beneficial', 'timely', 'success', 'good', 'well', 'enthusiastic'];
  const negativeWords = ['interrupted', 'sluggish', 'buzzing', 'slow', 'hot', 'late', 'ran out', 'limited', 'dizzy', 'poor', 'bad', 'problem', 'delay', 'lack', 'noisy', 'echo'];

  positiveWords.forEach(w => { if (lower.includes(w)) posCount++; });
  negativeWords.forEach(w => { if (lower.includes(w)) negCount++; });

  let score = 0.5;
  let overall: 'positive' | 'neutral' | 'negative' = 'positive';

  if (posCount > negCount) {
    score = Math.min(1.0, 0.5 + (posCount - negCount) * 0.15);
    overall = 'positive';
  } else if (negCount > posCount) {
    score = Math.max(-1.0, 0.0 - (negCount - posCount) * 0.25);
    overall = 'negative';
  } else {
    score = 0.2;
    overall = 'neutral';
  }

  const topics: string[] = [];
  if (lower.includes('lab') || lower.includes('venue') || lower.includes('aircon') || lower.includes('wifi') || lower.includes('internet') || lower.includes('acoustic') || lower.includes('shade') || lower.includes('sound') || lower.includes('facilities') || lower.includes('room')) {
    topics.push('facilities');
  }
  if (lower.includes('trainer') || lower.includes('speaker') || lower.includes('patient') || lower.includes('mastery') || lower.includes('explained') || lower.includes('lecture') || lower.includes('teach')) {
    topics.push('speaker_mastery');
  }
  if (lower.includes('material') || lower.includes('module') || lower.includes('handout') || lower.includes('booklet') || lower.includes('presentation') || lower.includes('kit') || lower.includes('slides')) {
    topics.push('learning_materials');
  }
  if (lower.includes('snack') || lower.includes('food') || lower.includes('catering') || lower.includes('transport') || lower.includes('pen') || lower.includes('logistics') || lower.includes('tent')) {
    topics.push('logistics');
  }
  if (lower.includes('time') || lower.includes('schedule') || lower.includes('late') || lower.includes('flow') || lower.includes('started') || lower.includes('duration') || lower.includes('hours')) {
    topics.push('time_management');
  }
  if (lower.includes('community') || lower.includes('barangay') || lower.includes('livelihood') || lower.includes('income') || lower.includes('farmer') || lower.includes('fisherfolk') || lower.includes('needs')) {
    topics.push('community_needs');
  }
  if (topics.length === 0) {
    topics.push('organization');
  }

  let concernUrgency: 'low' | 'medium' | 'high' | 'critical' = 'low';
  if (lower.includes('accident') || lower.includes('injury') || lower.includes('collapsed') || lower.includes('threat')) {
    concernUrgency = 'critical';
  } else if (lower.includes('dizzy') || lower.includes('ran out') || lower.includes('late') || lower.includes('hot sun')) {
    concernUrgency = 'medium';
  } else if (negCount >= 2) {
    concernUrgency = 'medium';
  }

  return { overall, score, topics, concernUrgency };
}

// REST API Endpoints

// 1. Get activities
app.get('/api/activities', (_req, res) => {
  const enhanced = activities.map(act => {
    const actEvals = evaluations.filter(e => e.activityId === act.id);
    const ratedEvals = actEvals.filter(e => e.meanRating > 0);
    const evalCount = actEvals.length;
    const avgRating = ratedEvals.length > 0
      ? Number((ratedEvals.reduce((acc, curr) => acc + curr.meanRating, 0) / ratedEvals.length).toFixed(2))
      : 0;
    return {
      ...act,
      evaluatedParticipants: evalCount,
      averageRating: avgRating
    };
  });
  res.json(enhanced);
});

// 2. Create activity
app.post('/api/activities', (req, res) => {
  const parsed = normalizeActivityInput(req.body, true);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  if (!parsed.value) return res.status(400).json({ error: 'An activity object is required.' });
  const activityInput = parsed.value;
  // Every activity is online; devices without a connection use the offline queue instead.
  const surveyMode = 'online' as const;

  const requestedId = typeof req.body.id === 'string' && /^act-[\da-f-]{36}$/i.test(req.body.id)
    ? req.body.id
    : `act-${randomUUID()}`;
  const existingActivity = activities.find(activity => activity.id === requestedId);
  if (existingActivity) {
    Object.assign(existingActivity, {
      ...activityInput,
      id: requestedId,
      assignedFormId: existingActivity.assignedFormId,
      surveyMode
    });
    const form = ensureActivityEvaluationForm(existingActivity);
    return res.json({ activity: existingActivity, form });
  }

  const newActivity: ServerActivity = {
    id: requestedId,
    title: activityInput.title!,
    activityType: activityInput.activityType ?? 'training',
    description: activityInput.description ?? '',
    instructions: activityInput.instructions ?? '',
    date: activityInput.date ?? new Date().toISOString().split('T')[0],
    startDate: activityInput.startDate,
    deadline: activityInput.deadline,
    venue: activityInput.venue ?? 'SLSU-Hinunangan',
    targetBeneficiaries: activityInput.targetBeneficiaries ?? 'Community members',
    organizingDepartment: activityInput.organizingDepartment ?? 'Faculty of Computer Studies and Information Technology',
    leadCoordinator: activityInput.leadCoordinator ?? 'Extension Coordinator',
    trainerOrSpeaker: activityInput.trainerOrSpeaker ?? 'Faculty Resource Speaker',
    status: activityInput.status ?? 'active',
    surveyMode,
    totalTargetParticipants: activityInput.totalTargetParticipants ?? 30
  };
  const form = ensureActivityEvaluationForm(newActivity);
  activities.unshift(newActivity);
  res.status(201).json({ activity: newActivity, form });
});

// 3. Get evaluations (supports filter by activityId)
app.get('/api/evaluations', (req, res) => {
  const { activityId, source } = req.query;
  const account = res.locals.user as ServerUser;
  let list = account.role === 'admin'
    ? [...evaluations]
    : evaluations.filter(evaluation => evaluation.participantEmail.toLowerCase() === account.email.toLowerCase());
  if (activityId && typeof activityId === 'string') {
    list = list.filter(e => e.activityId === activityId);
  }
  if (source && typeof source === 'string') {
    list = list.filter(e => e.submissionSource === source);
  }
  res.json(list);
});

// 4. Submit single evaluation
app.post('/api/evaluations', (req, res) => {
  const payload = req.body;
  const account = res.locals.user as ServerUser;
  if (account.role !== 'admin') {
    payload.participantName = account.name;
    payload.participantEmail = account.email;
  }
  if (!payload.activityId || !payload.participantName || !payload.participantEmail) {
    res.status(400).json({ error: 'Missing mandatory fields (activityId, participantName, participantEmail)' });
    return;
  }

  const activity = activities.find(item => item.id === payload.activityId);
  if (!activity) return res.status(404).json({ error: 'Evaluation activity not found.' });
  let submittedForm: any;
  let submittedCoreRatings = payload.coreRatings || {};
  let submittedWeightedMean: number | undefined;
  if (payload.formId) {
    submittedForm = evaluationForms.find(form => form.id === payload.formId);
    if (!submittedForm) return res.status(404).json({ error: 'Evaluation form not found.' });
    if (submittedForm.status !== 'published' && payload.submissionSource !== 'offline_synced') {
      return res.status(409).json({ error: 'This evaluation form is not published.' });
    }
    if (activity.assignedFormId !== submittedForm.id) return res.status(400).json({ error: 'This form is not assigned to the selected activity.' });
  } else if (activity.assignedFormId) {
    return res.status(400).json({ error: 'The assigned evaluation form is required.' });
  }

  let submittedSpecificRatings = payload.specificRatings || {};
  if (submittedForm) {
    const answers = payload.customAnswers;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return res.status(400).json({ error: 'Form answers are required.' });
    const questions = submittedForm.sections.flatMap((section: any) => section.questions || []);
    const questionIds = new Set(questions.map((question: any) => question.id));
    if (Object.keys(answers).some(questionId => !questionIds.has(questionId))) return res.status(400).json({ error: 'The submission contains answers for unknown questions.' });
    for (const question of questions) {
      const answer = answers[question.id];
      const isEmpty = answer === undefined || answer === null || answer === '' || (Array.isArray(answer) && answer.length === 0);
      if ((question.required || (payload.submissionSource !== 'offline_synced' && isMandatoryRating(question))) && isEmpty) return res.status(400).json({ error: `A response is required for "${question.label}".` });
      if (isEmpty) continue;
      if (['single_choice', 'dropdown'].includes(question.type) && !(question.options || []).includes(answer)) return res.status(400).json({ error: `The response for "${question.label}" is not an allowed option.` });
      if (question.type === 'yes_no' && !['Yes', 'No'].includes(answer)) return res.status(400).json({ error: `The response for "${question.label}" must be Yes or No.` });
      if (question.type === 'multiple_choice' && (!Array.isArray(answer) || answer.some(option => !(question.options || []).includes(option)))) return res.status(400).json({ error: `The response for "${question.label}" contains an invalid option.` });
      if (question.type === 'multiple_choice' && ((question.minSelections !== undefined && answer.length < question.minSelections) || (question.maxSelections !== undefined && answer.length > question.maxSelections))) return res.status(400).json({ error: `The response for "${question.label}" has an invalid number of selections.` });
      if (['rating_scale', 'star_rating', 'likert_scale'].includes(question.type)) {
        const min = question.scaleMin ?? 1;
        const max = question.scaleMax ?? 5;
        if (!Number.isInteger(answer) || answer < min || answer > max) return res.status(400).json({ error: `The response for "${question.label}" must be a whole number from ${min} to ${max}.` });
      }
      if (question.type === 'rubric_table') {
        if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return res.status(400).json({ error: `The response for "${question.label}" must include rubric ratings.` });
        const criteria: string[] = question.criteria || [];
        if (Object.keys(answer).some(criterion => !criteria.includes(criterion))) return res.status(400).json({ error: `The response for "${question.label}" includes an unknown criterion.` });
        const min = question.scaleMin ?? 1;
        const max = question.scaleMax ?? 5;
        if (criteria.some(criterion => question.required && !Number.isInteger(answer[criterion])) || Object.values(answer).some((score: any) => !Number.isInteger(score) || score < min || score > max)) return res.status(400).json({ error: `The response for "${question.label}" must rate every criterion from ${min} to ${max}.` });
      }
      if (question.type === 'instructions') continue;
      if (question.type === 'number' && (typeof answer !== 'number' || !Number.isFinite(answer))) return res.status(400).json({ error: `The response for "${question.label}" must be a number.` });
      if (['short_text', 'long_text'].includes(question.type) && typeof answer !== 'string') return res.status(400).json({ error: `The response for "${question.label}" must be text.` });
      if (typeof answer === 'string' && answer.length > 10000) return res.status(400).json({ error: `The response for "${question.label}" is too long.` });
      if (question.type === 'email' && (typeof answer !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer))) return res.status(400).json({ error: `The response for "${question.label}" must be a valid email address.` });
      if (question.type === 'date') {
        if (typeof answer !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(answer)) return res.status(400).json({ error: `The response for "${question.label}" must be a valid date.` });
        const date = new Date(`${answer}T00:00:00.000Z`);
        if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== answer) return res.status(400).json({ error: `The response for "${question.label}" must be a valid date.` });
      }
    }
    submittedSpecificRatings = Object.fromEntries(questions.flatMap((question: any) => {
      const answer = answers[question.id];
      if (['rating_scale', 'star_rating', 'likert_scale'].includes(question.type) && Number.isInteger(answer)) return [[question.id, answer]];
      if (question.type === 'rubric_table' && answer && typeof answer === 'object') return Object.entries(answer).map(([criterion, score]) => [`${question.id}:${criterion}`, score]);
      return [];
    }));
    let weightedScoreTotal = 0;
    let totalWeight = 0;
    for (const question of questions) {
      const answer = answers[question.id];
      if (['rating_scale', 'star_rating', 'likert_scale'].includes(question.type) && Number.isInteger(answer)) {
        const weight = question.weight ?? 1;
        weightedScoreTotal += answer * weight;
        totalWeight += weight;
      } else if (question.type === 'rubric_table' && answer && typeof answer === 'object') {
        const criteria: string[] = question.criteria || [];
        const weightPerCriterion = (question.weight ?? criteria.length) / Math.max(criteria.length, 1);
        for (const criterion of criteria) {
          const score = answer[criterion];
          if (Number.isInteger(score)) {
            weightedScoreTotal += score * weightPerCriterion;
            totalWeight += weightPerCriterion;
          }
        }
      }
    }
    submittedWeightedMean = totalWeight > 0 ? Number((weightedScoreTotal / totalWeight).toFixed(2)) : 0;
    submittedCoreRatings = {};
  }

  // Duplicate prevention check: One evaluation per participant per activity
  const existing = evaluations.find(
    e => e.activityId === payload.activityId &&
      (e.participantEmail.toLowerCase() === payload.participantEmail.toLowerCase() ||
       (payload.participantPhone && e.participantPhone === payload.participantPhone) ||
       (payload.controlNumber && e.controlNumber === payload.controlNumber))
  );

  if (existing) {
    res.status(409).json({
      error: 'DUPLICATE_SUBMISSION',
      message: 'An evaluation for this participant and activity has already been recorded in SLSU system.',
      existingControlNumber: existing.controlNumber
    });
    return;
  }

  const allComments = `${payload.comments?.strengths || ''} ${payload.comments?.improvements || ''} ${payload.comments?.suggestions || ''}`;
  const sentimentAnalysis = analyzeSentimentAndTopics(allComments);

  // Compute mean rating
  const coreVals = Object.values(submittedCoreRatings) as number[];
  const specVals = Object.values(submittedSpecificRatings) as number[];
  const allRatings = [...coreVals, ...specVals];
  const meanRating = submittedForm
    ? submittedWeightedMean || 0
    : allRatings.length > 0
    ? Number((allRatings.reduce((a, b) => a + b, 0) / allRatings.length).toFixed(2))
    : 0;

  const controlNumber = payload.controlNumber || createControlNumber();

  const newEval: ServerEvaluation = {
    id: createEvaluationId('online'),
    activityId: payload.activityId,
    formId: payload.formId,
    formSnapshot: submittedForm,
    customAnswers: payload.customAnswers && typeof payload.customAnswers === 'object' ? payload.customAnswers : undefined,
    participantName: payload.participantName,
    participantEmail: payload.participantEmail,
    participantPhone: payload.participantPhone || '',
    participantCategory: payload.participantCategory || 'community_member',
    controlNumber,
    verificationMethod: payload.verificationMethod || 'student_id',
    coreRatings: submittedCoreRatings,
    specificRatings: submittedSpecificRatings,
    meanRating,
    comments: {
      strengths: payload.comments?.strengths || '',
      improvements: payload.comments?.improvements || '',
      suggestions: payload.comments?.suggestions || ''
    },
    sentiment: {
      overall: sentimentAnalysis.overall,
      score: sentimentAnalysis.score,
      topics: sentimentAnalysis.topics,
      concernUrgency: sentimentAnalysis.concernUrgency
    },
    submissionSource: payload.submissionSource || 'online',
    submittedAt: payload.submittedAt || new Date().toISOString(),
    syncedAt: payload.submissionSource === 'offline_synced' ? new Date().toISOString() : undefined,
    deviceInfo: payload.deviceInfo || 'Web Browser',
    verified: true,
    consentAccepted: payload.consentAccepted !== false,
    adminFollowUpStatus: 'none'
  };

  evaluations.unshift(newEval);
  res.status(201).json(newEval);
});

// 5. Offline Sync Endpoint (Batch synchronizes evaluations collected on laptop or local field server)
app.post('/api/sync', (req, res) => {
  const { batch } = req.body;
  if (!Array.isArray(batch)) {
    res.status(400).json({ error: 'Batch must be an array of evaluations' });
    return;
  }
  const account = res.locals.user as ServerUser;
  if (account.role !== 'admin' && batch.some((item: Partial<ServerEvaluation>) =>
    typeof item.participantEmail !== 'string' || item.participantEmail.toLowerCase() !== account.email.toLowerCase()
  )) {
    return res.status(403).json({ error: 'You can only synchronize evaluations for your signed-in account.' });
  }

  const results: { syncedCount: number; duplicateCount: number; items: ServerEvaluation[] } = {
    syncedCount: 0,
    duplicateCount: 0,
    items: []
  };

  batch.forEach((item: Partial<ServerEvaluation>) => {
    if (!item.activityId || !item.participantName || !item.participantEmail) return;

    // Duplicate check
    const existing = evaluations.find(
      e => e.activityId === item.activityId &&
        (e.participantEmail.toLowerCase() === item.participantEmail!.toLowerCase() ||
         (item.controlNumber && e.controlNumber === item.controlNumber))
    );

    if (existing) {
      results.duplicateCount++;
      return;
    }

    const allComments = `${item.comments?.strengths || ''} ${item.comments?.improvements || ''} ${item.comments?.suggestions || ''}`;
    const sentimentAnalysis = analyzeSentimentAndTopics(allComments);

    const coreVals = (Object.values(item.coreRatings || {}) as number[]).filter(value => Number.isFinite(value) && value > 0);
    const specVals = (Object.values(item.specificRatings || {}) as number[]).filter(value => Number.isFinite(value) && value > 0);
    const allRatings = [...coreVals, ...specVals];
    const meanRating = allRatings.length > 0
      ? Number((allRatings.reduce((a, b) => a + b, 0) / allRatings.length).toFixed(2))
      : 0;

    const newEval: ServerEvaluation = {
      id: item.id || createEvaluationId('offline_synced'),
      activityId: item.activityId!,
      formId: item.formId,
      formSnapshot: item.formSnapshot || evaluationForms.find(form => form.id === item.formId),
      customAnswers: item.customAnswers,
      participantName: account.role === 'admin' ? item.participantName! : account.name,
      participantEmail: account.role === 'admin' ? item.participantEmail! : account.email,
      participantPhone: item.participantPhone || '',
      participantCategory: item.participantCategory || 'community_member',
      controlNumber: item.controlNumber || createControlNumber(),
      verificationMethod: item.verificationMethod || 'offline_form',
      coreRatings: item.coreRatings || {},
      specificRatings: item.specificRatings || {},
      meanRating,
      comments: {
        strengths: item.comments?.strengths || '',
        improvements: item.comments?.improvements || '',
        suggestions: item.comments?.suggestions || ''
      },
      sentiment: {
        overall: sentimentAnalysis.overall,
        score: sentimentAnalysis.score,
        topics: sentimentAnalysis.topics,
        concernUrgency: sentimentAnalysis.concernUrgency
      },
      submissionSource: 'offline_synced',
      submittedAt: item.submittedAt || new Date().toISOString(),
      syncedAt: new Date().toISOString(),
      deviceInfo: item.deviceInfo || 'Offline Field Device',
      verified: true,
      consentAccepted: true,
      adminFollowUpStatus: 'none'
    };

    evaluations.unshift(newEval);
    results.syncedCount++;
    results.items.push(newEval);
  });

  res.json({
    success: true,
    message: `Batch sync complete: ${results.syncedCount} synchronized, ${results.duplicateCount} duplicate(s) reconciled.`,
    syncedCount: results.syncedCount,
    duplicateCount: results.duplicateCount,
    items: results.items
  });
});

// 6. Update Admin Follow-up Status
app.patch('/api/evaluations/:id/status', (req, res) => {
  const { id } = req.params;
  const { status, notes } = req.body || {};
  if (!['none', 'pending', 'in_progress', 'resolved'].includes(status)) {
    return res.status(400).json({ error: 'Choose a valid evaluation follow-up status.' });
  }
  if (notes !== undefined && (typeof notes !== 'string' || notes.length > 5000)) {
    return res.status(400).json({ error: 'Follow-up notes cannot exceed 5000 characters.' });
  }
  const evalItem = evaluations.find(e => e.id === id);
  if (!evalItem) {
    res.status(404).json({ error: 'Evaluation not found' });
    return;
  }

  evalItem.adminFollowUpStatus = status || evalItem.adminFollowUpStatus;
  if (notes !== undefined) evalItem.adminNotes = notes;

  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: (res.locals.user as ServerUser).name,
    action: 'STATUS_UPDATE',
    resourceId: id,
    participantControlNumber: evalItem.controlNumber,
    reason: `Updated follow-up status to ${status}. Notes: ${notes || 'none'}`
  });

  res.json(evalItem);
});

// 7. Audit Logging (Compliant with Data Privacy Act RA 10173)
app.get('/api/audit-logs', (_req, res) => {
  res.json(auditLogs);
});

app.post('/api/audit-logs', (req, res) => {
  const { action, resourceId, participantControlNumber, reason } = req.body || {};
  if (
    typeof action !== 'string' || !action.trim() || action.length > 100 ||
    typeof resourceId !== 'string' || !resourceId.trim() || resourceId.length > 200 ||
    typeof reason !== 'string' || !reason.trim() || reason.length > 1000 ||
    (participantControlNumber !== undefined &&
      (typeof participantControlNumber !== 'string' || participantControlNumber.length > 100))
  ) {
    return res.status(400).json({ error: 'Provide a valid audit action, resource, and reason.' });
  }
  const account = res.locals.user as ServerUser;
  const newLog: AuditLog = {
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: account.name,
    action: action.trim(),
    resourceId: resourceId.trim(),
    participantControlNumber,
    reason: reason.trim(),
    ipAddress: req.ip
  };
  auditLogs.unshift(newLog);
  res.status(201).json(newLog);
});

// 8. AI-Assisted Feedback Analysis & Executive Report Generation via Gemini API
app.post('/api/ai/executive-report', async (req, res) => {
  const { activityId, focusAreas, timeFrame } = req.body;
  
  // Collect matching activity and evaluations
  const targetActivity = activityId ? activities.find(a => a.id === activityId) : null;
  const targetEvals = activityId
    ? evaluations.filter(e => e.activityId === activityId)
    : evaluations;

  const totalCount = targetEvals.length;
  if (totalCount === 0) {
    res.status(400).json({ error: 'No evaluations available to generate report.' });
    return;
  }
  if (!ai) {
    res.status(503).json({ error: 'AI reporting is unavailable because GEMINI_API_KEY is not configured.' });
    return;
  }

  const ratedEvals = targetEvals.filter(e => e.meanRating > 0);
  const avgRating = ratedEvals.length > 0
    ? Number((ratedEvals.reduce((total, evaluation) => total + evaluation.meanRating, 0) / ratedEvals.length).toFixed(2))
    : 0;
  const positiveCount = targetEvals.filter(e => e.sentiment.overall === 'positive').length;
  const neutralCount = targetEvals.filter(e => e.sentiment.overall === 'neutral').length;
  const negativeCount = targetEvals.filter(e => e.sentiment.overall === 'negative').length;

  const sampleComments = targetEvals.map(e => ({
    category: e.participantCategory,
    rating: e.meanRating,
    strengths: e.comments.strengths,
    improvements: e.comments.improvements,
    suggestions: e.comments.suggestions
  }));

  const prompt = `
You are the AI Data Analytics & Institutional Reporting Engine for Southern Leyte State University (SLSU) - Hinunangan Campus, specifically for the Faculty of Computer Studies and Information Technology (FCSIT) and the Office of Extension Services.

Generate a comprehensive, formal AI-Assisted Executive Report for Extension Activity Evaluation.
Target Scope: ${targetActivity ? `Activity: "${targetActivity.title}" (${targetActivity.activityType.toUpperCase()})` : 'All Extension Activities Combined'}
Total Participants Evaluated: ${totalCount}
Average Likert Rating (out of 5.0): ${avgRating}
Sentiment Breakdown: ${positiveCount} Positive (${Math.round((positiveCount/totalCount)*100)}%), ${neutralCount} Neutral, ${negativeCount} Negative.
Focus Areas Requested: ${focusAreas || 'Comprehensive (Facilities, Trainer Mastery, Logistics, Community Impact, Recommendations)'}
Reporting Period: ${timeFrame || 'Academic Year 2025-2026'}

Here are actual participant comments and feedback:
${JSON.stringify(sampleComments, null, 2)}

Provide a structured JSON output with the following schema:
{
  "reportTitle": "Title of the Executive Report",
  "generatedDate": "Formatted date",
  "executiveSummary": "2-3 well-articulated paragraphs highlighting institutional performance, participation, and primary findings.",
  "keyPerformanceIndicators": [
    { "metric": "Overall Participant Satisfaction", "value": "Percentage or score", "status": "Excellent|Good|Needs Attention", "benchmark": "Target 85%" }
  ],
  "recurringStrengths": [
    { "topic": "Name of topic (e.g. Trainer Mastery, Hands-on Application)", "summary": "Detailed summary with direct feedback context", "sentimentRatio": "e.g. 95% Positive" }
  ],
  "criticalWeaknesses": [
    { "topic": "Name of pain point (e.g. Venue Internet Bandwidth, Tent Shade, Audio Echo)", "summary": "Detailed observation of repeated complaints", "severity": "Low|Medium|High" }
  ],
  "aiActionableRecommendations": [
    {
      "category": "Logistics & Facilities|Curriculum & Content|Trainer Capability|Community Partnership",
      "recommendation": "Clear, specific actionable step for SLSU-Hinunangan",
      "expectedImpact": "Anticipated improvement in future extension delivery",
      "responsibleUnit": "FCSIT / General Services Office / Extension Coordinator / LGU Liaison",
      "priority": "High|Medium|Low"
    }
  ],
  "evidenceQuotes": [
    { "quote": "Direct excerpt from feedback", "theme": "Facilities|Trainer|Logistics" }
  ],
  "policyNotice": "Note stating this report is AI-assisted decision support for the University Extension Council pursuant to CHED and SLSU quality assurance guidelines."
}
Return only valid JSON.
`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.3
      }
    });

    const responseText = response.text || '';
    try {
      const parsed = JSON.parse(responseText);
      res.json({
        source: 'gemini-3.8-flash',
        report: parsed
      });
      return;
    } catch (parseErr) {
      console.error('Gemini returned an invalid executive report:', parseErr);
      res.status(502).json({ error: 'AI returned an invalid executive report.' });
      return;
    }
  } catch (apiError) {
    console.error('Gemini executive report request failed:', apiError);
    res.status(502).json({ error: 'AI could not generate the executive report.' });
    return;
  }
});

// 9. AI Quick Insights & Natural Language Query Endpoint
app.post('/api/ai/quick-insights', async (req, res) => {
  const { question } = req.body;
  if (!question) {
    res.status(400).json({ error: 'Question parameter is required.' });
    return;
  }
  if (!ai) {
    res.status(503).json({ error: 'AI insights are unavailable because GEMINI_API_KEY is not configured.' });
    return;
  }

  const prompt = `
You are the AI Data Analytics Assistant for SLSU-Hinunangan Extension Services Evaluation System.
A university administrator asked: "${question}"

Here is the current evaluation dataset:
Total activities: ${activities.length}
Total evaluations: ${evaluations.length}
Evaluations summary:
${JSON.stringify(evaluations.map(e => ({
  activityId: e.activityId,
  category: e.participantCategory,
  rating: e.meanRating,
  strengths: e.comments.strengths,
  improvements: e.comments.improvements,
  suggestions: e.comments.suggestions
})), null, 2)}

Provide a concise, direct, evidence-based answer (2-4 paragraphs) citing real participant feedback and providing 2 actionable bullet points for SLSU extension faculty.
`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
      config: { temperature: 0.2 }
    });
    res.json({ answer: response.text });
    return;
  } catch (err) {
    console.error('Gemini quick insights error:', err);
    res.status(502).json({ error: 'AI could not answer this question.' });
    return;
  }
});

// ==========================================
// AUTHENTICATION ENDPOINTS
// ==========================================
// An administrator account can be signed in on one laptop and one cellphone at the same time (see src/utils/deviceSessions.ts).
// Signing in takes the slot of its device kind; a sign-in that lost its slot is refused by the API and by token refresh.
async function saveDeviceSessions(userId: string, deviceSessions: DeviceSessions): Promise<void> {
  if (!supabaseUrl || !supabaseSecretKey) throw new Error('Supabase account management is not configured on the server.');
  const response = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    headers: {
      apikey: supabaseSecretKey,
      ...(supabaseSecretKey.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${supabaseSecretKey}` }),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ app_metadata: { device_sessions: deviceSessions } })
  });
  if (!response.ok) throw new Error(`Supabase could not save the device sessions (HTTP ${response.status}).`);
}

async function registerDeviceSession(userId: string, appMetadata: unknown, accessToken: string, userAgent: string | undefined) {
  const sid = sessionIdFromToken(accessToken);
  if (!sid) return; // a token without a session id cannot be tracked; it stays unrestricted
  try {
    await saveDeviceSessions(userId, registerSession(readDeviceSessions(appMetadata), deviceKind(userAgent), sid, new Date().toISOString()));
  } catch (error) {
    console.error('Could not register the device session:', error);
  }
}

app.post('/api/auth/claim-session', async (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'A valid sign-in session is required.' });
  try {
    const account = await getAuthenticatedAccount(token, { allowUnregistered: true });
    if (!account || account.role !== 'admin') return res.status(401).json({ error: 'Your sign-in session is invalid or has expired.' });
    const already = account.sessionId && [account.deviceSessions?.laptop?.sid, account.deviceSessions?.phone?.sid].includes(account.sessionId);
    if (!already) await registerDeviceSession(account.id, { device_sessions: account.deviceSessions }, token, req.get('user-agent'));
    return res.json({ success: true });
  } catch (error) {
    console.error('Claiming the sign-in session failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  const loginIp = req.ip || 'unknown';
  const waitSeconds = loginThrottle.retryAfterSeconds(loginIp, email);
  if (waitSeconds > 0) {
    res.setHeader('Retry-After', String(waitSeconds));
    return res.status(429).json({ error: `Too many failed sign-in attempts. Please try again in ${Math.ceil(waitSeconds / 60)} minute(s).` });
  }
  if (!supabaseUrl || !supabasePublishableKey) {
    return res.status(503).json({ error: 'Supabase authentication is not configured on the server.' });
  }

  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password })
    });
    if (!authResponse.ok) {
      const errorBody = await authResponse.text();
      if (
        authResponse.status >= 500 ||
        authResponse.status === 429 ||
        /invalid api key|no api key|invalid jwt/i.test(errorBody)
      ) {
        console.error(`Supabase sign-in service returned HTTP ${authResponse.status}.`);
        return res.status(502).json({ error: 'The authentication service is unavailable. Check the Supabase server configuration.' });
      }
      loginThrottle.recordFailure(loginIp, email);
      return res.status(401).json({ error: 'Could not sign in. Please check your credentials and try again.' });
    }

    const authData = await authResponse.json() as { access_token?: string; refresh_token?: string; user?: { id?: string; app_metadata?: unknown } };
    const user = users.find(account => account.id === authData.user?.id);
    if (!user) return res.status(403).json({ error: 'Your Supabase account does not have an application profile yet.' });
    if (user.status !== 'active') return res.status(403).json({ error: 'This account has been deactivated.' });
    if (user.role !== 'admin') return res.status(403).json({ error: 'Only administrator accounts can access the system dashboard.' });
    if (!authData.access_token) throw new Error('Supabase authentication response did not include an access token.');

    loginThrottle.recordSuccess(loginIp, email);
    await registerDeviceSession(user.id, authData.user?.app_metadata, authData.access_token, req.get('user-agent'));
    const lastLogin = new Date().toISOString();
    await supabaseStateRequest(`users?id=eq.${encodeURIComponent(user.id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({ lastLogin })
    });
    user.lastLogin = lastLogin;
    return res.json({ token: authData.access_token, refreshToken: authData.refresh_token, user });
  } catch (error) {
    console.error('Supabase sign-in failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
});

app.post('/api/auth/refresh', async (req, res) => {
  const { refreshToken } = req.body || {};
  if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > 2048) {
    return res.status(400).json({ error: 'A refresh token is required.' });
  }
  if (!supabaseUrl || !supabasePublishableKey) {
    return res.status(503).json({ error: 'Supabase authentication is not configured on the server.' });
  }
  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken })
    });
    if (!authResponse.ok) {
      if (authResponse.status >= 500 || authResponse.status === 429) return res.status(502).json({ error: 'The authentication service is unavailable.' });
      return res.status(401).json({ error: 'Your sign-in session has expired. Please sign in again.' });
    }
    const data = await authResponse.json() as { access_token?: string; refresh_token?: string; user?: { id?: string; app_metadata?: unknown } };
    const user = users.find(account => account.id === data.user?.id);
    if (!data.access_token || !user || user.status !== 'active' || user.role !== 'admin') {
      return res.status(401).json({ error: 'Your sign-in session has expired. Please sign in again.' });
    }
    if (!isSessionAllowed(readDeviceSessions(data.user?.app_metadata), sessionIdFromToken(data.access_token))) {
      return res.status(401).json({ code: 'SESSION_REPLACED', error: replacedMessage(deviceKind(req.get('user-agent'))) });
    }
    return res.json({ token: data.access_token, refreshToken: data.refresh_token });
  } catch (error) {
    console.error('Supabase token refresh failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'A valid sign-in session is required.' });
  if (!supabaseUrl || !supabasePublishableKey) {
    return res.status(503).json({ error: 'Supabase authentication is not configured on the server.' });
  }

  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: supabasePublishableKey, Authorization: `Bearer ${token}` }
    });
    if (!authResponse.ok) return res.status(401).json({ error: 'Your sign-in session has expired.' });

    const authUser = await authResponse.json() as { id?: string; app_metadata?: unknown };
    const user = users.find(account => account.id === authUser.id);
    if (!user || user.status !== 'active') return res.status(403).json({ error: 'No active application profile is available for this account.' });
    if (user.role !== 'admin') return res.status(403).json({ error: 'Only administrator accounts can access the system dashboard.' });
    // A Google sign-in is registered right after this check (claim-session), so a session that is not registered yet is let through here.
    if (!isSessionAllowed(readDeviceSessions(authUser.app_metadata), sessionIdFromToken(token))) return res.status(401).json({ code: 'SESSION_REPLACED', error: replacedMessage(deviceKind(req.get('user-agent'))) });
    return res.json({ user });
  } catch (error) {
    console.error('Supabase session validation failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (token) {
    if (!supabaseUrl || !supabasePublishableKey) {
      return res.status(503).json({ error: 'Supabase authentication is not configured on the server.' });
    }
    try {
      // Free this device's place so another laptop (or cellphone) can sign in without waiting; best effort.
      try {
        const account = await getAuthenticatedAccount(token, { allowUnregistered: true });
        if (account?.sessionId && account.deviceSessions) await saveDeviceSessions(account.id, releaseSession(account.deviceSessions, account.sessionId));
      } catch (releaseError) { console.error('Could not release the device session:', releaseError); }
      const authResponse = await fetch(`${supabaseUrl}/auth/v1/logout`, {
        method: 'POST',
        headers: { apikey: supabasePublishableKey, Authorization: `Bearer ${token}` }
      });
      if (!authResponse.ok) {
        console.error(`Supabase sign-out service returned HTTP ${authResponse.status}.`);
        return res.status(authResponse.status === 401 ? 401 : 502).json({
          error: authResponse.status === 401
            ? 'Your sign-in session has expired.'
            : 'The authentication service is unavailable.'
        });
      }
    } catch (error) {
      console.error('Supabase sign-out failed:', error);
      return res.status(502).json({ error: 'The authentication service is unavailable.' });
    }
  }
  return res.json({ success: true });
});

app.get('/api/health', async (_req, res) => {
  const result = await checkDatabaseHealth();
  return res.status(result.statusCode).json(result.body);
});

app.get('/api/database/status', async (_req, res) => {
  const result = await checkDatabaseHealth();
  return res.status(result.body.database === 'connected' ? 200 : 503).json({
    connected: result.body.database === 'connected',
    schemaReady: result.body.schema === 'ready',
    configurationReady: result.body.configuration === 'ready',
    hint: result.statusCode === 200 ? undefined : result.body.configuration === 'missing'
      ? 'Supabase environment configuration is incomplete.'
      : result.body.database === 'connected'
      ? 'The application database schema is incomplete. Ask an administrator to run the schema audit.'
      : 'The application cannot reach Supabase. Check the project status and Vercel environment configuration.'
  });
});

// ==========================================
// USER ACCOUNTS & RBAC MANAGEMENT
// ==========================================
app.get('/api/users', (_req, res) => {
  res.json(users);
});

app.patch('/api/users/:id/role', (req, res) => {
  const { id } = req.params;
  const { role, status, department, title } = req.body || {};
  if (role !== undefined && !['admin', 'participant'].includes(role)) return res.status(400).json({ error: 'Choose a valid account role.' });
  if (status !== undefined && !['active', 'inactive'].includes(status)) return res.status(400).json({ error: 'Choose a valid account status.' });
  if (department !== undefined && (typeof department !== 'string' || department.length > 200)) return res.status(400).json({ error: 'Department cannot exceed 200 characters.' });
  if (title !== undefined && (typeof title !== 'string' || title.length > 200)) return res.status(400).json({ error: 'Title cannot exceed 200 characters.' });
  const targetUser = users.find(u => u.id === id);
  if (!targetUser) {
    return res.status(404).json({ error: 'User account not found' });
  }

  if (role !== undefined) targetUser.role = role;
  if (status !== undefined) targetUser.status = status;
  if (department !== undefined) targetUser.department = department.trim();
  if (title !== undefined) targetUser.title = title.trim();

  // Log in audit log
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'USER_ROLE_MODIFIED',
    resourceId: id,
    reason: `Updated user ${targetUser.email} to role: ${targetUser.role}, status: ${targetUser.status}`
  });

  res.json(targetUser);
});

app.post('/api/users', async (req, res) => {
  const { name, email, role, department, title } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 200 || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ error: 'Enter a name and a valid email address.' });
  }
  if (role !== undefined && !['admin', 'participant'].includes(role)) return res.status(400).json({ error: 'Choose a valid account role.' });
  if (department !== undefined && (typeof department !== 'string' || department.length > 200)) return res.status(400).json({ error: 'Department cannot exceed 200 characters.' });
  if (title !== undefined && (typeof title !== 'string' || title.length > 200)) return res.status(400).json({ error: 'Title cannot exceed 200 characters.' });
  if (!supabaseUrl || !supabaseSecretKey) {
    return res.status(503).json({ error: 'Supabase account management is not configured on the server.' });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const existing = users.find(u => u.email.toLowerCase() === normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'A user account with this email already exists.' });
  }

  let invitedUser: { id?: string };
  try {
    const inviteResponse = await fetch(`${supabaseUrl}/auth/v1/invite`, {
      method: 'POST',
      headers: {
        apikey: supabaseSecretKey,
        ...(supabaseSecretKey.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${supabaseSecretKey}` }),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: normalizedEmail, data: { name: name.trim() } })
    });
    if (!inviteResponse.ok) {
      const errorText = await inviteResponse.text();
      console.error(`Supabase invitation failed (${inviteResponse.status}): ${errorText}`);
      return res.status(502).json({ error: 'Supabase could not send the account invitation.' });
    }
    const inviteData = await inviteResponse.json() as { id?: string; user?: { id?: string } };
    invitedUser = { id: inviteData.id || inviteData.user?.id };
  } catch (error) {
    console.error('Supabase invitation request failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
  if (!invitedUser.id) return res.status(502).json({ error: 'Supabase invitation did not return a user ID.' });

  const newUser: ServerUser = {
    id: invitedUser.id,
    name: name.trim(),
    email: normalizedEmail,
    role: role || 'participant',
    department: department?.trim() || 'SLSU Hinunangan',
    title: title?.trim() || 'Staff Member',
    status: 'active',
    lastLogin: new Date().toISOString()
  };

  users.push(newUser);
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'USER_CREATED',
    resourceId: newUser.id,
    reason: `Created user account for ${newUser.name} (${newUser.role})`
  });
  res.status(201).json(newUser);
});

// ==========================================
// TRAINER PERFORMANCE METRICS ENDPOINT
// ==========================================
app.get('/api/trainer/metrics', (req, res) => {
  const { trainerName } = req.query;
  const queryName = typeof trainerName === 'string' ? trainerName.toLowerCase() : '';

  // Find activities matching this trainer or speaker
  const trainerActivities = activities.filter(a => {
    if (!queryName) return true;
    return a.trainerOrSpeaker.toLowerCase().includes(queryName) ||
      a.leadCoordinator.toLowerCase().includes(queryName);
  });

  const actIds = trainerActivities.map(a => a.id);
  const trainerEvals = evaluations.filter(e => actIds.includes(e.activityId));

  // Extract trainer mastery ratings (specificRatings.trainerMastery or speakerEngagement)
  const masteryScores: number[] = [];
  const materialsScores: number[] = [];
  const applicationScores: number[] = [];

  trainerEvals.forEach(e => {
    if (e.specificRatings?.trainerMastery) masteryScores.push(e.specificRatings.trainerMastery);
    if (e.specificRatings?.speakerEngagement) masteryScores.push(e.specificRatings.speakerEngagement);
    if (e.specificRatings?.learningMaterials) materialsScores.push(e.specificRatings.learningMaterials);
    if (e.specificRatings?.practicalApplication) applicationScores.push(e.specificRatings.practicalApplication);
  });

  const avgMastery = masteryScores.length > 0
    ? Number((masteryScores.reduce((a, b) => a + b, 0) / masteryScores.length).toFixed(2))
    : 0;

  const avgMaterials = materialsScores.length > 0
    ? Number((materialsScores.reduce((a, b) => a + b, 0) / materialsScores.length).toFixed(2))
    : 0;

  const avgApplication = applicationScores.length > 0
    ? Number((applicationScores.reduce((a, b) => a + b, 0) / applicationScores.length).toFixed(2))
    : 0;

  const comments = trainerEvals.map(e => ({
    activityId: e.activityId,
    activityTitle: activities.find(a => a.id === e.activityId)?.title || 'Activity',
    date: e.submittedAt,
    rating: e.meanRating,
    strengths: e.comments.strengths,
    improvements: e.comments.improvements,
    suggestions: e.comments.suggestions,
    sentiment: e.sentiment.overall
  }));

  res.json({
    trainerName: trainerName || 'All Faculty Resource Speakers',
    totalSessionsConducted: trainerActivities.length,
    totalEvaluationsReceived: trainerEvals.length,
    averageMasteryScore: avgMastery,
    averageMaterialsScore: avgMaterials,
    averageApplicationScore: avgApplication,
    sessions: trainerActivities,
    feedbackComments: comments
  });
});

// ==========================================
// PARTICIPANT PERSONAL EVALUATIONS ENDPOINT
// ==========================================
app.get('/api/participant/evaluations', (req, res) => {
  const account = res.locals.user as ServerUser;
  const requestedEmail = typeof req.query.email === 'string' ? req.query.email : account.email;
  const email = account.role === 'admin' ? requestedEmail : account.email;
  const participantEvals = evaluations.filter(
    e => e.participantEmail.toLowerCase() === email.toLowerCase().trim()
  );

  const enhanced = participantEvals.map(e => {
    const act = activities.find(a => a.id === e.activityId);
    return {
      ...e,
      activity: act
    };
  });

  res.json(enhanced);
});

// ==========================================
// SYSTEM SETTINGS & BENCHMARKS ENDPOINTS
// ==========================================
app.get('/api/settings', async (_req, res) => {
  try {
    const configuration = await loadSystemSettingsConfiguration();
    systemSettings = configuration.data;
    setConfigurationHeaders(res, configuration.version, configuration.updatedAt);
    return res.json(systemSettings);
  } catch (error) {
    console.error('Failed to load institutional settings:', error);
    return res.status(503).json({ error: 'Institutional settings are temporarily unavailable.' });
  }
});

app.patch('/api/settings', async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'A valid settings configuration is required.' });
  }
  const stringSettings = ['institutionName', 'campusCode', 'leadDepartment', 'accreditationCycle', 'academicYear'];
  const numericSettings = ['minimumTurnoutTargetPct', 'targetSatisfactionMean'];
  const booleanSettings = ['autoSyncOnReconnect', 'enableDataPrivacyMasking'];
  const allowedSettings = new Set([...stringSettings, ...numericSettings, ...booleanSettings]);
  for (const [key, value] of Object.entries(req.body)) {
    if (!allowedSettings.has(key)) return res.status(400).json({ error: `Unknown system setting: ${key}.` });
    if (stringSettings.includes(key) && typeof value !== 'string') return res.status(400).json({ error: `${key} must be text.` });
    if (numericSettings.includes(key) && (typeof value !== 'number' || !Number.isFinite(value))) return res.status(400).json({ error: `${key} must be a finite number.` });
    if (booleanSettings.includes(key) && typeof value !== 'boolean') return res.status(400).json({ error: `${key} must be true or false.` });
  }
  const expectedVersion = parseExpectedConfigurationVersion(req, res);
  if (expectedVersion === null) return;

  try {
    const configuration = await loadSystemSettingsConfiguration();
    const nextSettings = { ...configuration.data, ...req.body };
    const auditLog = {
      id: `log-${randomUUID()}`,
      timestamp: new Date().toISOString(),
      adminName: 'Administrator',
      action: 'SYSTEM_SETTINGS_UPDATED',
      resourceId: 'system_settings',
      reason: 'Updated institutional accreditation benchmarks and sync configuration.'
    };
    const saved = await saveSystemSettings(nextSettings, auditLog, expectedVersion);
    systemSettings = saved.data;
    auditLogs.unshift(auditLog);
    setConfigurationHeaders(res, saved.version, saved.updatedAt);
    return res.json(systemSettings);
  } catch (error) {
    console.error('Failed to save institutional settings:', error);
    if (isConfigurationVersionConflict(error)) {
      return res.status(409).json({ error: 'Settings changed on another device. Reload the latest settings before saving again.' });
    }
    return res.status(503).json({ error: 'Institutional settings could not be saved to the database.' });
  }
});

// ==========================================
// EVALUATION FORM BUILDER DATA & ENDPOINTS
// ==========================================
let evaluationForms: any[] = [];

type PublicFormLookup =
  | { form: any; activity: ServerActivity; status?: never; code?: never; error?: never }
  | { form?: never; activity?: never; status: number; code: string; error: string };

const TARGET_REACHED_MESSAGE = 'This evaluation is closed because all expected evaluators have already responded.';

// Once every expected participant (the activity's target number) has an evaluation, the public link stops accepting
// answers. The admin can reopen it by raising the target number on the activity.
async function activityTargetReached(activity: ServerActivity): Promise<boolean> {
  const target = Number(activity.totalTargetParticipants);
  if (!Number.isFinite(target) || target <= 0) return false;
  const response = await supabaseStateRequest(`evaluations?activityId=eq.${encodeURIComponent(activity.id)}&select=id&limit=${Math.floor(target)}`);
  const rows = await response.json() as Array<{ id: string }>;
  if (!Array.isArray(rows)) throw new Error('Supabase returned invalid evaluation count JSON.');
  return rows.length >= target;
}

async function loadPublicFormBundle(formId: string): Promise<PublicFormLookup> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(formId)) {
    return { status: 400, code: 'INVALID_EVALUATION_ID', error: 'Invalid evaluation link.' };
  }
  const formResponse = await supabaseStateRequest(`evaluation_forms?id=eq.${encodeURIComponent(formId)}&select=*&limit=1`);
  const formRows = await formResponse.json() as any[];
  if (!Array.isArray(formRows)) throw new Error('Supabase returned invalid evaluation form JSON.');
  const form = formRows[0];
  if (!form) return { status: 404, code: 'EVALUATION_NOT_FOUND', error: 'This evaluation was not found.' };
  if (form.status !== 'published') {
    return { status: form.status === 'draft' ? 409 : 410, code: form.status === 'draft' ? 'NOT_PUBLISHED' : 'EVALUATION_CLOSED', error: form.status === 'draft' ? 'This evaluation has not been published yet.' : 'This evaluation is closed.' };
  }
  if (form.publicEnabled === false) return { status: 410, code: 'EVALUATION_CLOSED', error: 'This evaluation is closed.' };

  const activityPath = form.activityId
    ? `activities?id=eq.${encodeURIComponent(form.activityId)}&select=*&limit=1`
    : `activities?assignedFormId=eq.${encodeURIComponent(formId)}&select=*&limit=1`;
  const activityResponse = await supabaseStateRequest(activityPath);
  let activityRows = await activityResponse.json() as ServerActivity[];
  if (!Array.isArray(activityRows)) throw new Error('Supabase returned invalid activity JSON.');
  if (!activityRows[0] && form.activityId) {
    const fallbackResponse = await supabaseStateRequest(`activities?assignedFormId=eq.${encodeURIComponent(formId)}&select=*&limit=1`);
    activityRows = await fallbackResponse.json() as ServerActivity[];
    if (!Array.isArray(activityRows)) throw new Error('Supabase returned invalid activity JSON.');
  }
  const activity = activityRows[0];
  if (!activity || !['active', 'upcoming'].includes(activity.status)) {
    return { status: 410, code: 'EVALUATION_CLOSED', error: 'This evaluation is closed.' };
  }
  const today = new Date().toISOString().slice(0, 10);
  const expiration = form.expiresAt || activity.deadline;
  if (expiration && expiration < today) return { status: 410, code: 'EVALUATION_CLOSED', error: 'This evaluation is closed.' };
  if (!Array.isArray(form.sections)) throw new Error('Published evaluation form sections are invalid.');
  return { form, activity };
}

function isEmptyAnswer(value: unknown) {
  return value === undefined || value === null || value === '' ||
    (Array.isArray(value) && value.length === 0);
}

type PublicValidationQuestion = {
  id: string;
  label: string;
  type: string;
  required: boolean;
  options?: string[];
  criteria?: string[];
  scaleMin?: number;
  scaleMax?: number;
  minSelections?: number;
  maxSelections?: number;
};

type PublicValidationForm = {
  sections: Array<{ questions: PublicValidationQuestion[] }>;
};

export function validatePublicAnswers(form: PublicValidationForm, answers: unknown, rules: { requireRatings?: boolean } = {}): string | null {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return 'Form answers are required.';
  const values = answers as Record<string, unknown>;
  const questions = (form.sections || []).flatMap((section: any) => section.questions || []);
  const questionIds = new Set(questions.map((question: any) => question.id));
  if (Object.keys(values).some(id => !questionIds.has(id))) return 'The submission contains answers for unknown questions.';

  // A question hidden by its show-only-if rule is not required and any answer sent for it is ignored.
  const shown = visibleQuestionIds(form.sections || [], values);
  for (const question of questions) {
    const answer = values[question.id];
    if (['instructions', 'section_title'].includes(question.type)) continue;
    if (!shown.has(question.id)) continue;
    if ((question.required || (rules.requireRatings && isMandatoryRating(question))) && isEmptyAnswer(answer)) return `A response is required for "${question.label}".`;
    if (isEmptyAnswer(answer)) continue;

    const options: string[] = Array.isArray(question.options) ? question.options : [];
    if (['single_choice', 'dropdown'].includes(question.type) && (typeof answer !== 'string' || !options.includes(answer))) {
      return `The response for "${question.label}" is not an allowed option.`;
    }
    if (question.type === 'yes_no' && !['Yes', 'No'].includes(String(answer))) return `The response for "${question.label}" must be Yes or No.`;
    if (['multiple_choice', 'checkbox_grid'].includes(question.type)) {
      const selections = question.type === 'multiple_choice' ? answer : Object.values((answer || {}) as object).flatMap(value => Array.isArray(value) ? value : []);
      if (!Array.isArray(selections) || selections.some(option => typeof option !== 'string' || !options.includes(option))) {
        return `The response for "${question.label}" contains an invalid option.`;
      }
      if (question.type === 'multiple_choice' &&
        ((question.minSelections !== undefined && selections.length < question.minSelections) ||
         (question.maxSelections !== undefined && selections.length > question.maxSelections))) {
        return `The response for "${question.label}" has an invalid number of selections.`;
      }
    }
    if (['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'].includes(question.type)) {
      const min = question.scaleMin ?? 1;
      const max = question.scaleMax ?? 5;
      if (!Number.isInteger(answer) || Number(answer) < min || Number(answer) > max) {
        return `The response for "${question.label}" must be a whole number from ${min} to ${max}.`;
      }
    }
    if (['rubric_table', 'multiple_choice_grid', 'checkbox_grid'].includes(question.type)) {
      if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return `The response for "${question.label}" must include valid row responses.`;
      const rows: string[] = question.criteria || [];
      const rowAnswers = answer as Record<string, unknown>;
      if (Object.keys(rowAnswers).some(row => !rows.includes(row))) return `The response for "${question.label}" contains an unknown row.`;
      for (const row of rows) {
        const rowAnswer = rowAnswers[row];
        if (question.required && isEmptyAnswer(rowAnswer)) return `A response is required for every row in "${question.label}".`;
        if (isEmptyAnswer(rowAnswer)) continue;
        if (question.type === 'rubric_table') {
          if (!Number.isInteger(rowAnswer) || Number(rowAnswer) < (question.scaleMin ?? 1) || Number(rowAnswer) > (question.scaleMax ?? 5)) {
            return `The response for "${question.label}" contains an invalid rating.`;
          }
        } else if (question.type === 'multiple_choice_grid') {
          if (typeof rowAnswer !== 'string' || !options.includes(rowAnswer)) return `The response for "${question.label}" contains an invalid option.`;
        } else if (!Array.isArray(rowAnswer) || rowAnswer.some(option => typeof option !== 'string' || !options.includes(option))) {
          return `The response for "${question.label}" contains an invalid option.`;
        }
      }
    }
    if (['short_text', 'long_text', 'paragraph', 'email', 'date', 'time'].includes(question.type)) {
      if (typeof answer !== 'string' || answer.length > 10000) return `The response for "${question.label}" must be text of at most 10,000 characters.`;
      if (question.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer)) return `The response for "${question.label}" must be a valid email address.`;
      if (question.type === 'date') {
        const date = new Date(`${answer}T00:00:00.000Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(answer) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== answer) {
          return `The response for "${question.label}" must be a valid date.`;
        }
      }
      if (question.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(answer)) return `The response for "${question.label}" must be a valid time.`;
    }
    if (question.type === 'number' && (typeof answer !== 'number' || !Number.isFinite(answer))) return `The response for "${question.label}" must be a number.`;
    if (typeof answer === 'string' && answer.length > 10000) return `The response for "${question.label}" is too long.`;
  }
  return null;
}

app.get('/api/public/forms', async (_req, res) => {
  try {
    const [formsResponse, activitiesResponse] = await Promise.all([
      supabaseStateRequest('evaluation_forms?status=eq.published&publicEnabled=eq.true&select=id,title,activityId,expiresAt'),
      supabaseStateRequest('activities?status=in.(active,upcoming)&select=id,title,date,venue,deadline,surveyMode,assignedFormId')
    ]);
    const publicForms = await formsResponse.json() as Array<{ id: string; title: string; activityId?: string; expiresAt?: string }>;
    const availableActivities = await activitiesResponse.json() as ServerActivity[];
    if (!Array.isArray(publicForms) || !Array.isArray(availableActivities)) throw new Error('Supabase returned invalid public form JSON.');
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(publicForms.flatMap(form => {
      const activity = availableActivities.find(item => item.id === form.activityId || item.assignedFormId === form.id);
      if (!activity) return [];
      const expiration = form.expiresAt || activity.deadline;
      if (expiration && expiration < today) return [];
      return [{ id: form.id, title: form.title, activityTitle: activity.title, activityDate: activity.date, venue: activity.venue }];
    }));
  } catch (error) {
    console.error('Failed to retrieve public evaluations from Supabase:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Evaluations are temporarily unavailable. Please try again.' });
  }
});

app.get('/api/public/forms/:id', async (req, res) => {
  try {
    const lookup = await loadPublicFormBundle(req.params.id);
    if (lookup.status !== undefined) return res.status(lookup.status).json({ code: lookup.code, error: lookup.error });
    const { form, activity } = lookup;
    if (await activityTargetReached(activity)) return res.status(410).json({ code: 'TARGET_REACHED', error: TARGET_REACHED_MESSAGE });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      form: {
        id: form.id,
        title: form.title,
        description: form.description,
        instructions: form.instructions,
        sections: form.sections,
        expiresAt: form.expiresAt || activity.deadline
      },
      activity: {
        title: activity.title,
        description: activity.description,
        date: activity.date,
        venue: activity.venue
      }
    });
  } catch (error) {
    console.error('Failed to retrieve public evaluation from Supabase:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'This evaluation is temporarily unavailable. Please try again.' });
  }
});

function scoreAnswers(questions: any[], answers: Record<string, unknown>): { specificRatings: Record<string, number>; meanRating: number } {
  const specificRatings = Object.fromEntries(questions.flatMap((question: any) => {
    const answer = answers[question.id];
    if (['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'].includes(question.type) && Number.isInteger(answer)) return [[question.id, answer]];
    if (question.type === 'rubric_table' && answer && typeof answer === 'object') {
      return Object.entries(answer as Record<string, number>).map(([criterion, score]) => [`${question.id}:${criterion}`, score]);
    }
    return [];
  }));
  let weightedScoreTotal = 0;
  let totalWeight = 0;
  for (const question of questions) {
    const answer = answers[question.id];
    if (['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'].includes(question.type) && Number.isInteger(answer)) {
      const weight = question.weight ?? 1;
      weightedScoreTotal += Number(answer) * weight;
      totalWeight += weight;
    } else if (question.type === 'rubric_table' && answer && typeof answer === 'object') {
      const criteria: string[] = question.criteria || [];
      const weightPerCriterion = (question.weight ?? criteria.length) / Math.max(criteria.length, 1);
      for (const criterion of criteria) {
        const score = (answer as Record<string, unknown>)[criterion];
        if (Number.isInteger(score)) {
          weightedScoreTotal += Number(score) * weightPerCriterion;
          totalWeight += weightPerCriterion;
        }
      }
    }
  }
  const meanRating = totalWeight > 0 ? Number((weightedScoreTotal / totalWeight).toFixed(2)) : 0;
  return { specificRatings, meanRating };
}

app.post('/api/public/forms/:id/submissions', async (req, res) => {
  let bundle: { form: any; activity: ServerActivity };
  try {
    const lookup = await loadPublicFormBundle(req.params.id);
    if (lookup.status !== undefined) return res.status(lookup.status).json({ code: lookup.code, error: lookup.error });
    bundle = lookup;
  } catch (error) {
    console.error('Failed to load public evaluation before submission:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Submissions are temporarily unavailable. Please try again.' });
  }

  const idempotencyKey = req.get('Idempotency-Key') || '';
  if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(idempotencyKey)) {
    return res.status(400).json({ error: 'A valid submission token is required. Reload the page and try again.' });
  }
  const controlNumber = `PUB-${idempotencyKey}`;
  try {
    const priorResponse = await supabaseStateRequest(`evaluations?controlNumber=eq.${encodeURIComponent(controlNumber)}&select=id&limit=1`);
    const priorRows = await priorResponse.json() as Array<{ id: string }>;
    if (!Array.isArray(priorRows)) throw new Error('Supabase returned invalid submission lookup JSON.');
    if (priorRows[0]) return res.status(200).json({ success: true, submissionId: priorRows[0].id });
    if (await activityTargetReached(bundle.activity)) return res.status(410).json({ code: 'TARGET_REACHED', error: TARGET_REACHED_MESSAGE });
  } catch (error) {
    console.error('Failed to check public submission idempotency:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Submissions are temporarily unavailable. Please try again.' });
  }

  const rateKey = createHash('sha256')
    .update(`${bundle.form.id}:${req.ip || req.socket.remoteAddress || 'unknown'}`)
    .digest('hex');
  try {
    const rateResponse = await supabaseStateRequest('rpc/reserve_public_evaluation_submission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: rateKey, p_limit: 8, p_window_seconds: 900 })
    });
    const allowed = await rateResponse.json() as boolean;
    if (!allowed) return res.status(429).json({ error: 'Too many submissions from this network. Please try again later.' });
  } catch (error) {
    console.error('Public evaluation rate-limit check failed:', error);
    return res.status(503).json({ error: 'Submissions are temporarily unavailable. Please try again later.' });
  }

  const validationError = validatePublicAnswers(bundle.form, req.body?.answers, { requireRatings: true });
  if (validationError) return res.status(400).json({ error: validationError });
  if (req.body?.consentAccepted !== true) return res.status(400).json({ error: 'Please confirm the privacy notice before submitting.' });

  const answers = stripHiddenAnswers(bundle.form.sections || [], req.body.answers as Record<string, unknown>);
  const commentsInput = typeof req.body?.comments === 'string' ? req.body.comments : '';
  if (commentsInput.length > 5000) return res.status(400).json({ error: 'Comments must be 5,000 characters or fewer.' });
  const commentsText = commentsInput.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  const questions = (bundle.form.sections || []).flatMap((section: any) => section.questions || []);
  const { specificRatings, meanRating } = scoreAnswers(questions, answers);
  const sentiments = analyzeSentimentAndTopics(commentsText);
  const receivedAt = new Date().toISOString();
  const queuedHeader = req.get('X-Queued-At') || '';
  const queuedAtOnDevice = queuedHeader && !Number.isNaN(Date.parse(queuedHeader)) && queuedHeader.length <= 40 ? new Date(queuedHeader).toISOString() : '';
  const submission: ServerEvaluation = {
    id: `eval-${randomUUID()}`,
    activityId: bundle.activity.id,
    formId: bundle.form.id,
    formSnapshot: structuredClone(bundle.form),
    customAnswers: structuredClone(answers),
    participantName: 'Anonymous Participant',
    participantEmail: '',
    participantCategory: req.body?.participantCategory === 'youth_student' ? 'youth_student' : 'community_member',
    controlNumber,
    verificationMethod: 'public_link',
    coreRatings: {},
    specificRatings,
    meanRating,
    comments: { strengths: '', improvements: '', suggestions: commentsText },
    sentiment: sentiments,
    submissionSource: queuedAtOnDevice ? 'offline_synced' : 'online',
    // The server's clock is the official time of receipt; the device's own clock is only recorded for information.
    submittedAt: receivedAt,
    syncedAt: queuedAtOnDevice ? receivedAt : undefined,
    deviceInfo: queuedAtOnDevice ? `Public evaluation form (saved on the device at ${queuedAtOnDevice}, received ${receivedAt})` : 'Public evaluation form',
    verified: false,
    consentAccepted: true,
    adminFollowUpStatus: 'none'
  };
  try {
    const insertResponse = await supabaseStateRequest('evaluations?on_conflict=controlNumber&select=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify(submission)
    });
    const insertedRows = await insertResponse.json() as Array<{ id: string }>;
    if (!Array.isArray(insertedRows)) throw new Error('Supabase returned invalid submission insert JSON.');
    if (insertedRows[0]) {
      lastSnapshotHydratedAt = 0;
      return res.status(201).json({ success: true, submissionId: insertedRows[0].id });
    }
    const priorResponse = await supabaseStateRequest(`evaluations?controlNumber=eq.${encodeURIComponent(controlNumber)}&select=id&limit=1`);
    const priorRows = await priorResponse.json() as Array<{ id: string }>;
    if (!Array.isArray(priorRows) || !priorRows[0]) throw new Error('A duplicate submission could not be found after insert.');
    return res.status(200).json({ success: true, submissionId: priorRows[0].id });
  } catch (error) {
    console.error('Failed to persist public evaluation to Supabase:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Your evaluation could not be saved. Please try again.' });
  }
});

// Printed sheets carry a serial (8 characters, 40 bits). One paper may only be saved once per form: the control number
// is built from form + serial, and the database's UNIQUE index on controlNumber enforces it even if two requests race.
const findSavedSheet = async (controlNumber: string): Promise<SavedSheet | null> => {
  const response = await supabaseStateRequest(`evaluations?controlNumber=eq.${encodeURIComponent(controlNumber)}&select=id,submittedAt,deviceInfo&limit=1`);
  const rows = await response.json() as Array<{ id: string; submittedAt?: string; deviceInfo?: string }>;
  return Array.isArray(rows) && rows[0] ? savedSheetFrom(rows[0]) : null;
};

// Before the admin confirms a sheet: has this printed sheet been saved already?
app.get('/api/admin/scanned-evaluations/serial', async (req, res) => {
  const formId = typeof req.query.formId === 'string' ? req.query.formId : '';
  const serial = typeof req.query.serial === 'string' ? req.query.serial.toUpperCase() : '';
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(formId) || !SHEET_SERIAL_PATTERN.test(serial)) return res.status(400).json({ error: 'A form and a valid sheet number are required.' });
  try {
    const saved = await findSavedSheet(sheetControlNumber(formId, serial));
    return res.json(saved ? { saved: true, savedAt: saved.savedAt, savedBy: saved.savedBy, message: alreadySavedMessage(saved) } : { saved: false });
  } catch (error) {
    console.error('Failed to check the sheet serial:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'The sheet number could not be checked right now.' });
  }
});

// Answers read from a scanned paper questionnaire and confirmed by an admin on the review screen.
app.post('/api/admin/scanned-evaluations', async (req, res) => {
  const account = res.locals.user as ServerUser;
  const idempotencyKey = req.get('Idempotency-Key') || '';
  if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(idempotencyKey)) return res.status(400).json({ error: 'A valid submission token is required.' });
  const formId = typeof req.body?.formId === 'string' ? req.body.formId : '';
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(formId)) return res.status(400).json({ error: 'Choose the evaluation form this paper belongs to.' });
  const serialInput = req.body?.scan && typeof req.body.scan.serial === 'string' ? req.body.scan.serial.toUpperCase() : '';
  if (serialInput && !SHEET_SERIAL_PATTERN.test(serialInput)) return res.status(400).json({ error: 'The sheet number is not valid.' });
  // Sheets with a serial are keyed by form + serial; old sheets without one stay keyed by the scan's own token.
  const controlNumber = serialInput ? sheetControlNumber(formId, serialInput) : `SCAN-${idempotencyKey}`;
  try {
    const prior = await findSavedSheet(controlNumber);
    const outcome = classifySave(prior, serialInput, idempotencyKey);
    if (prior && outcome !== 'new') {
      // The same scan sent again (a network retry) is accepted as already done; a different scan of the same paper is refused.
      if (outcome === 'retry') return res.status(200).json({ success: true, submissionId: prior.id, duplicate: true });
      return res.status(409).json({ code: 'SHEET_ALREADY_SAVED', error: alreadySavedMessage(prior), savedAt: prior.savedAt, savedBy: prior.savedBy });
    }
    const formResponse = await supabaseStateRequest(`evaluation_forms?id=eq.${encodeURIComponent(formId)}&select=*&limit=1`);
    const formRows = await formResponse.json() as any[];
    const form = Array.isArray(formRows) ? formRows[0] : null;
    if (!form) return res.status(404).json({ error: 'That evaluation form no longer exists.' });
    // The reviewer may choose which activity (training session) the paper belongs to; otherwise it is the form's own activity.
    const chosenActivityId = typeof req.body?.activityId === 'string' ? req.body.activityId : '';
    if (chosenActivityId && !/^[a-zA-Z0-9_-]{1,128}$/.test(chosenActivityId)) return res.status(400).json({ error: 'The chosen activity is not valid.' });
    const activityResponse = await supabaseStateRequest(chosenActivityId ? `activities?id=eq.${encodeURIComponent(chosenActivityId)}&select=*&limit=1` : form.activityId ? `activities?id=eq.${encodeURIComponent(form.activityId)}&select=*&limit=1` : `activities?assignedFormId=eq.${encodeURIComponent(formId)}&select=*&limit=1`);
    const activityRows = await activityResponse.json() as ServerActivity[];
    const activity = Array.isArray(activityRows) ? activityRows[0] : null;
    if (!activity) return res.status(chosenActivityId ? 404 : 409).json({ error: chosenActivityId ? 'The chosen activity no longer exists.' : 'This form is not linked to an activity yet. Choose the activity.' });

    const validationError = validatePublicAnswers(form, req.body?.answers);
    if (validationError) return res.status(400).json({ error: validationError });
    if (req.body?.consentOnPaper !== true) return res.status(400).json({ error: 'The respondent\'s consent tick on the paper must be confirmed.' });
    const answers = stripHiddenAnswers(form.sections || [], req.body.answers as Record<string, unknown>);
    const commentsInput = typeof req.body?.comments === 'string' ? req.body.comments : '';
    if (commentsInput.length > 5000) return res.status(400).json({ error: 'Comments must be 5,000 characters or fewer.' });
    const commentsText = commentsInput.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    const scan = req.body?.scan && typeof req.body.scan === 'object' ? req.body.scan : {};
    const clean = (value: unknown, max: number) => String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, max);
    const confidence = Number.isFinite(Number(scan.confidence)) ? Math.round(Math.max(0, Math.min(1, Number(scan.confidence))) * 100) : 0;
    const corrected = Number.isInteger(scan.correctedCount) ? scan.correctedCount : 0;
    const questions = (form.sections || []).flatMap((section: any) => section.questions || []);
    const { specificRatings, meanRating } = scoreAnswers(questions, answers);
    const receivedAt = new Date().toISOString();
    const evaluation: ServerEvaluation = {
      id: `eval-${randomUUID()}`,
      activityId: activity.id,
      formId: form.id,
      formSnapshot: structuredClone(form),
      customAnswers: structuredClone(answers),
      participantName: 'Anonymous Participant',
      participantEmail: '',
      participantCategory: 'community_member',
      controlNumber,
      verificationMethod: 'scanned_questionnaire',
      coreRatings: {},
      specificRatings,
      meanRating,
      comments: { strengths: '', improvements: '', suggestions: commentsText },
      sentiment: analyzeSentimentAndTopics(commentsText),
      submissionSource: 'offline_synced',
      submittedAt: receivedAt,
      syncedAt: receivedAt,
      deviceInfo: scan.source === 'word'
        ? `Filled Word questionnaire: file "${clean(scan.fileName, 120)}"; answers read from the document, ${corrected} answer(s) corrected, confirmed by ${account.name}${scan.scannedAt ? `; imported ${clean(scan.scannedAt, 40)}` : ''}`
        : `Scanned paper questionnaire: file "${clean(scan.fileName, 120)}", page ${clean(scan.pages, 20)}; read automatically (average confidence ${confidence}%), ${corrected} answer(s) corrected, confirmed by ${account.name}${scan.scannedAt ? `; scanned ${clean(scan.scannedAt, 40)}` : ''}`,
      verified: true,
      consentAccepted: true,
      adminFollowUpStatus: 'none'
    };
    if (serialInput) evaluation.deviceInfo = `${evaluation.deviceInfo} ${sheetMark(serialInput, account.name, idempotencyKey)}`;
    const insertResponse = await supabaseStateRequest('evaluations?on_conflict=controlNumber&select=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify(evaluation)
    });
    const insertedRows = await insertResponse.json() as Array<{ id: string }>;
    if (!Array.isArray(insertedRows)) throw new Error('Supabase returned invalid scanned submission insert JSON.');
    if (!insertedRows[0]) {
      // Another request saved the same control number between our check and our insert: the database refused the second one.
      const winner = await findSavedSheet(controlNumber);
      if (winner && classifySave(winner, serialInput, idempotencyKey) === 'duplicate') return res.status(409).json({ code: 'SHEET_ALREADY_SAVED', error: alreadySavedMessage(winner), savedAt: winner.savedAt, savedBy: winner.savedBy });
      return res.status(200).json({ success: true, duplicate: true });
    }
    auditLogs.unshift({
      id: `log-${randomUUID()}`,
      timestamp: receivedAt,
      adminName: account.name,
      action: 'SCANNED_EVALUATION_IMPORTED',
      resourceId: insertedRows[0].id,
      participantControlNumber: controlNumber,
      reason: `Imported a scanned questionnaire (${clean(scan.fileName, 120)}, confidence ${confidence}%, ${corrected} corrected${serialInput ? `, sheet ${serialInput}` : ', no sheet number'})`
    });
    lastSnapshotHydratedAt = 0;
    return res.status(201).json({ success: true, submissionId: insertedRows[0].id });
  } catch (error) {
    console.error('Failed to save scanned evaluation:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'The scanned evaluation could not be saved. It stays on this device; try again.' });
  }
});

// Original page images of scanned papers: a private storage bucket, written and read only through the server.
const SCAN_BUCKET = 'scan-originals';
const MAX_SCAN_IMAGE_BYTES = 3 * 1024 * 1024;
function storageHeaders(extra: Record<string, string> = {}) {
  if (!supabaseUrl || !supabaseSecretKey) throw new Error('Supabase storage is not configured on the server.');
  return { apikey: supabaseSecretKey, ...(supabaseSecretKey.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${supabaseSecretKey}` }), ...extra };
}

app.post('/api/admin/scanned-evaluations/:id/images', async (req, res) => {
  const account = res.locals.user as ServerUser;
  const evaluationId = String(req.params.id || '');
  if (!/^eval-[\da-f-]{36}$/i.test(evaluationId)) return res.status(400).json({ error: 'The evaluation is not valid.' });
  const page = Number(req.body?.page);
  if (!Number.isInteger(page) || page < 1 || page > 20) return res.status(400).json({ error: 'The page number is not valid.' });
  const data = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
  if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) return res.status(400).json({ error: 'A JPEG image is required.' });
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length < 1000 || bytes.length > MAX_SCAN_IMAGE_BYTES) return res.status(400).json({ error: 'The image is empty or larger than 3 MB.' });
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return res.status(400).json({ error: 'Only JPEG images are accepted.' });
  try {
    const evaluation = await supabaseStateRequest(`evaluations?id=eq.${encodeURIComponent(evaluationId)}&verificationMethod=eq.scanned_questionnaire&select=id`);
    const found = await evaluation.json() as Array<{ id: string }>;
    if (!found.length) return res.status(404).json({ error: 'This scanned evaluation was not found.' });
    const existing = await (await supabaseStateRequest(`scan_images?evaluationId=eq.${encodeURIComponent(evaluationId)}&page=eq.${page}&select=id`)).json() as unknown[];
    if (existing.length) return res.json({ success: true, duplicate: true });
    const path = `${evaluationId}/page-${page}.jpg`;
    const upload = await fetch(`${supabaseUrl}/storage/v1/object/${SCAN_BUCKET}/${path}`, {
      method: 'POST', headers: storageHeaders({ 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }), body: bytes, signal: AbortSignal.timeout(20_000)
    });
    if (!upload.ok) { console.error(`Scan image upload failed with HTTP ${upload.status}.`); return res.status(502).json({ error: 'The image could not be stored.' }); }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await supabaseStateRequest('scan_images', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify({ evaluationId, page, path, sha256 }) });
    auditLogs.unshift({ id: `log-${randomUUID()}`, timestamp: new Date().toISOString(), adminName: account.name, action: 'SCAN_IMAGE_STORED', resourceId: evaluationId, reason: `Stored page ${page} of the original scan (${bytes.length} bytes)` } as any);
    return res.status(201).json({ success: true });
  } catch (error) {
    console.error('Failed to store the scan image:', error);
    return res.status(503).json({ error: 'The image could not be stored right now.' });
  }
});

app.get('/api/admin/scanned-evaluations/:id/images', async (req, res) => {
  const evaluationId = String(req.params.id || '');
  if (!/^eval-[\da-f-]{36}$/i.test(evaluationId)) return res.status(400).json({ error: 'The evaluation is not valid.' });
  try {
    const rows = await (await supabaseStateRequest(`scan_images?evaluationId=eq.${encodeURIComponent(evaluationId)}&select=page,path,sha256,createdAt&order=page.asc`)).json() as Array<{ page: number; path: string; sha256: string; createdAt: string }>;
    const images = [];
    for (const row of rows) {
      const signed = await fetch(`${supabaseUrl}/storage/v1/object/sign/${SCAN_BUCKET}/${row.path}`, {
        method: 'POST', headers: storageHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ expiresIn: 600 }), signal: AbortSignal.timeout(8_000)
      });
      if (!signed.ok) continue;
      const { signedURL } = await signed.json() as { signedURL?: string };
      if (signedURL) images.push({ page: row.page, createdAt: row.createdAt, url: `${supabaseUrl}/storage/v1${signedURL}` });
    }
    return res.json({ images });
  } catch (error) {
    console.error('Failed to read the scan images:', error);
    return res.status(503).json({ error: 'The images could not be read right now.' });
  }
});

// Forms endpoints
const completedEvaluationImports = new Map<string, { form: any; activity: ServerActivity }>();
const completedFormImports = new Map<string, any>();

app.post('/api/imports/form', (req, res) => {
  const { requestId, title, description, instructions, sections, originalFileName } = req.body || {};
  if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 100) return res.status(400).json({ error: 'A valid import request ID is required.' });
  const priorForm = completedFormImports.get(requestId);
  if (priorForm) return res.json({ form: priorForm, replayed: true });
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) return res.status(400).json({ error: 'A form title between 1 and 200 characters is required.' });
  if (!Array.isArray(sections) || sections.length === 0 || sections.length > 100) return res.status(400).json({ error: 'The form needs between 1 and 100 sections.' });

  const questionCount = sections.reduce((count: number, section: any) => count + (Array.isArray(section?.questions) ? section.questions.length : 0), 0);
  const supportedTypes = ['short_text', 'paragraph', 'single_choice', 'multiple_choice', 'dropdown', 'linear_scale', 'rating_scale', 'star_rating', 'likert_scale', 'multiple_choice_grid', 'checkbox_grid', 'date', 'time', 'number', 'yes_no', 'rubric_table', 'section_title', 'instructions', 'long_text', 'email'];
  const validSections = sections.every((section: any) => typeof section?.title === 'string' && section.title.trim() && Array.isArray(section.questions));
  const validQuestions = sections.every((section: any) => section.questions.every((question: any) =>
    typeof question?.label === 'string' && question.label.trim() && supportedTypes.includes(question.type) && typeof question.required === 'boolean' &&
    (!['single_choice', 'multiple_choice', 'dropdown', 'rubric_table'].includes(question.type) || (Array.isArray(question.options) && question.options.length >= 2 && question.options.every((option: unknown) => typeof option === 'string' && option.trim()))) &&
    (question.type !== 'rubric_table' || (Array.isArray(question.criteria) && question.criteria.length > 0)) &&
    (!['rating_scale', 'star_rating', 'likert_scale', 'rubric_table'].includes(question.type) || (Number.isInteger(question.scaleMin) && Number.isInteger(question.scaleMax) && question.scaleMax > question.scaleMin && question.scaleMax - question.scaleMin <= 9))
  ));
  if (!validSections || !validQuestions || questionCount < 1 || questionCount > 300) return res.status(400).json({ error: 'The form contains invalid sections or questions. Check labels, field types, options, rating ranges, and the 300-question limit.' });

  const now = new Date().toISOString();
  const form = {
    id: `form-${randomUUID()}`,
    title: title.trim(),
    description: typeof description === 'string' ? description.slice(0, 3000) : '',
    instructions: typeof instructions === 'string' ? instructions.slice(0, 3000) : '',
    status: 'draft',
    version: 1,
    targetActivityType: 'all',
    sections,
    originalFileName: typeof originalFileName === 'string' ? originalFileName.slice(0, 255) : undefined,
    createdAt: now,
    updatedAt: now,
  };
  evaluationForms.unshift(form);
  completedFormImports.set(requestId, form);
  if (completedFormImports.size > 5000) completedFormImports.delete(completedFormImports.keys().next().value!);
  auditLogs.unshift({ id: `log-${randomUUID()}`, timestamp: now, adminName: 'Administrator', action: 'FORM_IMPORTED', resourceId: form.id, reason: `Imported draft form "${form.title}" with ${questionCount} questions.` });
  return res.status(201).json({ form });
});

app.post('/api/imports/evaluation', (req, res) => {
  const { requestId, title, formTitle, description, instructions, activityType, sections } = req.body || {};
  if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 100) {
    return res.status(400).json({ error: 'A valid import request ID is required.' });
  }
  const priorResult = completedEvaluationImports.get(requestId);
  if (priorResult) return res.json({ ...priorResult, replayed: true });
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 200 || (formTitle !== undefined && (typeof formTitle !== 'string' || !formTitle.trim() || formTitle.trim().length > 200))) {
    return res.status(400).json({ error: 'A title between 1 and 200 characters is required.' });
  }
  if (!Array.isArray(sections) || sections.length === 0 || sections.length > 100) {
    return res.status(400).json({ error: 'The evaluation needs between 1 and 100 sections.' });
  }
  const questionCount = sections.reduce((count: number, section: any) => count + (Array.isArray(section?.questions) ? section.questions.length : 0), 0);
  const supportedTypes = ['short_text', 'paragraph', 'single_choice', 'multiple_choice', 'dropdown', 'linear_scale', 'rating_scale', 'star_rating', 'likert_scale', 'multiple_choice_grid', 'checkbox_grid', 'date', 'time', 'number', 'yes_no', 'rubric_table', 'section_title', 'instructions', 'long_text', 'email'];
  const supportedActivityTypes = ['training', 'livelihood', 'seminar', 'outreach', 'community_service'];
  const validSections = sections.every((section: any) => typeof section?.title === 'string' && section.title.trim() && Array.isArray(section.questions));
  const validQuestions = sections.every((section: any) => section.questions.every((question: any) =>
    typeof question?.label === 'string' && question.label.trim() && supportedTypes.includes(question.type) && typeof question.required === 'boolean' &&
    (!['single_choice', 'multiple_choice', 'dropdown', 'rubric_table'].includes(question.type) || (Array.isArray(question.options) && question.options.length >= 2 && question.options.every((option: unknown) => typeof option === 'string' && option.trim()))) &&
    (question.type !== 'rubric_table' || (Array.isArray(question.criteria) && question.criteria.length > 0)) &&
    (!['rating_scale', 'star_rating', 'likert_scale', 'rubric_table'].includes(question.type) || (Number.isInteger(question.scaleMin) && Number.isInteger(question.scaleMax) && question.scaleMax > question.scaleMin && question.scaleMax - question.scaleMin <= 9)) &&
    (question.type !== 'likert_scale' || (Array.isArray(question.scaleLabels) && question.scaleLabels.length === question.scaleMax - question.scaleMin + 1)) &&
    (question.type !== 'rubric_table' || question.options.length === question.scaleMax - question.scaleMin + 1) &&
    (question.type !== 'instructions' || !question.required)
  ));
  if (!validSections || !validQuestions || (activityType !== undefined && !supportedActivityTypes.includes(activityType)) || questionCount < 1 || questionCount > 300) {
    return res.status(400).json({ error: 'The form contains an invalid section or question. Check labels, field types, required flags, and the 300-question limit.' });
  }

  const now = new Date().toISOString();
  const formId = `form-${randomUUID()}`;
  const form = {
    id: formId,
    title: typeof formTitle === 'string' ? formTitle.trim() : title.trim(),
    description: typeof description === 'string' ? description.slice(0, 3000) : '',
    instructions: typeof instructions === 'string' ? instructions.slice(0, 3000) : '',
    status: 'draft',
    version: 1,
    targetActivityType: 'all',
    sections,
    createdAt: now,
    updatedAt: now
  };
  const activity: ServerActivity = {
    id: `act-${randomUUID()}`,
    title: title.trim(),
    activityType: supportedActivityTypes.includes(activityType) ? activityType : 'training',
    description: typeof description === 'string' ? description.slice(0, 3000) : '',
    instructions: typeof instructions === 'string' ? instructions.slice(0, 3000) : '',
    date: now.slice(0, 10),
    venue: 'To be confirmed',
    targetBeneficiaries: 'To be confirmed',
    organizingDepartment: 'To be confirmed',
    leadCoordinator: 'To be assigned',
    trainerOrSpeaker: 'To be assigned',
    status: 'draft',
    surveyMode: 'online',
    totalTargetParticipants: 30,
    assignedFormId: formId,
    createdAt: now
  };

  evaluationForms.unshift(form);
  activities.unshift(activity);
  const result = { form, activity };
  completedEvaluationImports.set(requestId, result);
  if (completedEvaluationImports.size > 5000) completedEvaluationImports.delete(completedEvaluationImports.keys().next().value!);
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: now,
    adminName: 'Administrator',
    action: 'EVALUATION_IMPORTED',
    resourceId: activity.id,
    reason: `Imported draft evaluation activity "${activity.title}" with ${questionCount} questions.`
  });
  return res.status(201).json(result);
});

app.get('/api/forms', (_req, res) => {
  const account = res.locals.user as ServerUser;
  res.json(account.role === 'admin' ? evaluationForms : evaluationForms.filter(form => form.status === 'published'));
});

const validateFormDefinition = (form: any): string | null => {
  const validStatuses = ['draft', 'published', 'archived'];
  const validActivityTypes = ['all', 'training', 'livelihood', 'seminar', 'outreach', 'community_service'];
  const validQuestionTypes = ['short_text', 'paragraph', 'single_choice', 'multiple_choice', 'dropdown', 'linear_scale', 'rating_scale', 'star_rating', 'likert_scale', 'multiple_choice_grid', 'checkbox_grid', 'date', 'time', 'number', 'yes_no', 'rubric_table', 'section_title', 'instructions', 'long_text', 'email'];
  if (typeof form.title !== 'string' || !form.title.trim() || form.title.trim().length > 200) return 'A form title between 1 and 200 characters is required.';
  if (!validStatuses.includes(form.status)) return 'Choose a valid form status.';
  if (form.targetActivityType && !validActivityTypes.includes(form.targetActivityType)) return 'Choose a valid target activity type.';
  if (typeof form.description === 'string' && form.description.length > 3000) return 'Form description cannot exceed 3000 characters.';
  if (typeof form.instructions === 'string' && form.instructions.length > 3000) return 'Form instructions cannot exceed 3000 characters.';
  if (form.publicEnabled !== undefined && typeof form.publicEnabled !== 'boolean') return 'Public submission availability must be enabled or disabled.';
  if (form.expiresAt !== undefined && form.expiresAt !== null && form.expiresAt !== '') {
    if (typeof form.expiresAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(form.expiresAt)) return 'Enter a valid public form expiration date.';
    const expiresAt = new Date(`${form.expiresAt}T00:00:00.000Z`);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.toISOString().slice(0, 10) !== form.expiresAt) return 'Enter a valid public form expiration date.';
  }
  if (!Array.isArray(form.sections) || form.sections.length > 100) return 'A form can contain at most 100 sections.';
  let questionCount = 0;
  const questionIds = new Set<string>();
  for (const section of form.sections) {
    if (typeof section?.title !== 'string' || !section.title.trim() || section.title.length > 200 || !Array.isArray(section.questions)) return 'Every section needs a title and a question list.';
    for (const question of section.questions) {
      questionCount += 1;
      if (typeof question?.id !== 'string' || !question.id || questionIds.has(question.id)) return 'Question IDs must be present and unique within a form.';
      questionIds.add(question.id);
      if (typeof question.label !== 'string' || !question.label.trim() || question.label.length > 1000 || !validQuestionTypes.includes(question.type) || typeof question.required !== 'boolean') return 'A question has an invalid label, field type, or required setting.';
      if (question.description && (typeof question.description !== 'string' || question.description.length > 2000)) return 'Question help text cannot exceed 2000 characters.';
      if (['single_choice', 'multiple_choice', 'dropdown', 'rubric_table'].includes(question.type)) {
        if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 100 || question.options.some((option: unknown) => typeof option !== 'string' || !option.trim() || option.length > 300)) return `"${question.label}" needs between 2 and 100 valid answer options.`;
      }
      if (question.type === 'rubric_table' && (!Array.isArray(question.criteria) || question.criteria.length < 1 || question.criteria.length > 100 || question.criteria.some((criterion: unknown) => typeof criterion !== 'string' || !criterion.trim()))) return `"${question.label}" needs at least one rubric criterion.`;
      if (question.type === 'multiple_choice' && ((question.minSelections !== undefined && (!Number.isInteger(question.minSelections) || question.minSelections < 0)) || (question.maxSelections !== undefined && (!Number.isInteger(question.maxSelections) || question.maxSelections < 1)) || (question.minSelections !== undefined && question.maxSelections !== undefined && question.minSelections > question.maxSelections) || (question.maxSelections !== undefined && question.maxSelections > (question.options || []).length))) return `"${question.label}" has invalid selection limits.`;
      if (['rating_scale', 'star_rating', 'likert_scale', 'rubric_table'].includes(question.type)) {
        const minimum = question.scaleMin ?? 1;
        const maximum = question.scaleMax ?? 5;
        if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || maximum <= minimum || maximum - minimum > 9) return `"${question.label}" needs a valid rating range with 2 to 10 values.`;
      }
      if (question.type === 'likert_scale' && (!Array.isArray(question.scaleLabels) || question.scaleLabels.length !== (question.scaleMax ?? 5) - (question.scaleMin ?? 1) + 1 || question.scaleLabels.some((label: unknown) => typeof label !== 'string' || !label.trim()))) return `"${question.label}" needs a label for every Likert rating.`;
      if (question.type === 'rubric_table' && question.options.length !== (question.scaleMax ?? 5) - (question.scaleMin ?? 1) + 1) return `"${question.label}" needs a label for every rubric score.`;
      if (question.weight !== undefined && (!Number.isFinite(question.weight) || question.weight < 0 || question.weight > 100)) return `"${question.label}" has an invalid weight.`;
      if (question.type === 'instructions' && question.required) return 'Instruction-only fields cannot be required responses.';
    }
  }
  if (questionCount > 300) return 'A form cannot contain more than 300 questions.';
  const logicError = validateFormLogic(form.sections);
  if (logicError) return logicError;
  if (form.status === 'published' && questionCount === 0) return 'Add at least one question before publishing a form.';
  return null;
};

function ensureActivityEvaluationForm(activity: ServerActivity) {
  const existingForm = evaluationForms.find(form =>
    form.id === activity.assignedFormId && (!form.activityId || form.activityId === activity.id)
  ) || evaluationForms.find(form => form.activityId === activity.id);
  const now = new Date().toISOString();
  const formId = existingForm?.id || `activity-form-${activity.id}`;
  const generatedQuestions = [
    { id: `${activity.id}-overall-satisfaction`, label: 'Overall, how satisfied were you with this activity?', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Very dissatisfied', scaleMaxLabel: 'Very satisfied', weight: 1 },
    { id: `${activity.id}-objectives`, label: 'How well did the activity meet its stated objectives?', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Not at all', scaleMaxLabel: 'Completely', weight: 1 },
    { id: `${activity.id}-relevance`, label: 'How relevant was the activity to your needs?', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Not relevant', scaleMaxLabel: 'Very relevant', weight: 1 },
    { id: `${activity.id}-facilities`, label: 'How would you rate the facilities and learning materials?', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Poor', scaleMaxLabel: 'Excellent', weight: 1 },
    { id: `${activity.id}-time-management`, label: 'How would you rate the activity schedule and time management?', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Poor', scaleMaxLabel: 'Excellent', weight: 1 },
    { id: `${activity.id}-organization`, label: 'How would you rate the overall organization of the activity?', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Poor', scaleMaxLabel: 'Excellent', weight: 1 }
  ];
  const sections = existingForm?.sections?.some((section: any) => section.questions?.length)
    ? existingForm.sections
    : [
        { id: `${activity.id}-ratings`, title: 'Activity Evaluation', description: 'Select one rating for each question. 1 is the lowest and 5 is the highest.', questions: generatedQuestions },
        {
          id: `${activity.id}-comments`,
          title: 'Comments and Suggestions',
          questions: [
            { id: `${activity.id}-strengths`, label: 'What did you find most useful or valuable?', type: 'long_text', required: false },
            { id: `${activity.id}-improvements`, label: 'What could be improved for future activities?', type: 'long_text', required: false },
            { id: `${activity.id}-suggestions`, label: 'Do you have any other comments or suggestions?', type: 'long_text', required: false }
          ]
        }
      ];
  const onlineAndOpen = ['active', 'upcoming'].includes(activity.status);
  const form = {
    ...(existingForm || {}),
    id: formId,
    title: activity.title,
    description: [
      activity.description,
      `Activity date: ${activity.date}`,
      activity.venue ? `Venue: ${activity.venue}` : ''
    ].filter(Boolean).join('\n'),
    instructions: activity.instructions || 'Please answer each rating based on your experience in this activity. Your feedback will be used to improve future extension services.',
    status: onlineAndOpen ? 'published' : 'draft',
    publicEnabled: onlineAndOpen,
    expiresAt: activity.deadline || null,
    version: existingForm ? (existingForm.version || 1) + 1 : 1,
    targetActivityType: activity.activityType,
    activityId: activity.id,
    targetRespondent: activity.targetBeneficiaries,
    purpose: 'Automatically generated activity evaluation form',
    sections,
    createdAt: existingForm?.createdAt || now,
    updatedAt: now
  };
  if (existingForm) {
    const formIndex = evaluationForms.findIndex(item => item.id === existingForm.id);
    evaluationForms[formIndex] = form;
  } else {
    evaluationForms.unshift(form);
  }
  activity.assignedFormId = form.id;
  return form;
}

app.post('/api/forms', (req, res) => {
  const payload = { ...req.body, status: req.body.status || 'draft', sections: req.body.sections || [] };
  const validationError = validateFormDefinition(payload);
  if (validationError) return res.status(400).json({ error: validationError });
  if (payload.activityId && !activities.some(activity => activity.id === payload.activityId)) return res.status(404).json({ error: 'Associated activity not found.' });
  if (payload.status === 'published' && !activities.some(activity => activity.id === payload.activityId && ['active', 'upcoming'].includes(activity.status))) {
    return res.status(400).json({ error: 'Assign this form to an active or upcoming extension activity before publishing it.' });
  }

  const now = new Date().toISOString();
  const newForm = {
    id: `form-${randomUUID()}`,
    title: payload.title.trim(),
    description: payload.description || '',
    instructions: payload.instructions || '',
    status: payload.status,
    publicEnabled: payload.publicEnabled !== false,
    expiresAt: payload.expiresAt || null,
    version: 1,
    targetActivityType: payload.targetActivityType || 'all',
    activityId: payload.activityId || '',
    targetRespondent: typeof payload.targetRespondent === 'string' ? payload.targetRespondent.slice(0, 200) : '',
    purpose: typeof payload.purpose === 'string' ? payload.purpose.slice(0, 1000) : '',
    originalFileName: typeof payload.originalFileName === 'string' ? payload.originalFileName.slice(0, 255) : undefined,
    sections: payload.sections,
    createdAt: now,
    updatedAt: now
  };
  evaluationForms.unshift(newForm);
  if (newForm.activityId) activities.find(activity => activity.id === newForm.activityId)!.assignedFormId = newForm.id;
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: now,
    adminName: 'Administrator',
    action: 'FORM_CREATED',
    resourceId: newForm.id,
    reason: `Created new evaluation form "${newForm.title}"`
  });
  res.status(201).json(newForm);
});

app.put('/api/forms/:id', (req, res) => {
  const idx = evaluationForms.findIndex(f => f.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Form not found' });
    return;
  }
  const existingForm = evaluationForms[idx];
  const payload = req.body || {};
  const updatedForm = {
    ...existingForm,
    title: payload.title ?? existingForm.title,
    description: payload.description ?? existingForm.description,
    instructions: payload.instructions ?? existingForm.instructions,
    status: payload.status ?? existingForm.status,
    publicEnabled: payload.publicEnabled ?? existingForm.publicEnabled ?? true,
    expiresAt: Object.hasOwn(payload, 'expiresAt') ? (payload.expiresAt || null) : existingForm.expiresAt,
    targetActivityType: payload.targetActivityType ?? existingForm.targetActivityType,
    activityId: payload.activityId ?? existingForm.activityId,
    targetRespondent: payload.targetRespondent ?? existingForm.targetRespondent,
    purpose: payload.purpose ?? existingForm.purpose,
    sections: payload.sections ?? existingForm.sections,
  };
  const validationError = validateFormDefinition(updatedForm);
  if (validationError) return res.status(400).json({ error: validationError });
  if (updatedForm.activityId && !activities.some(activity => activity.id === updatedForm.activityId)) return res.status(404).json({ error: 'Associated activity not found.' });
  if (updatedForm.status === 'published' && !activities.some(activity =>
    (activity.id === updatedForm.activityId || activity.assignedFormId === existingForm.id) &&
    ['active', 'upcoming'].includes(activity.status)
  )) {
    return res.status(400).json({ error: 'Assign this form to an active or upcoming extension activity before publishing it.' });
  }
  if (existingForm.activityId && existingForm.activityId !== updatedForm.activityId) {
    const previousActivity = activities.find(activity => activity.id === existingForm.activityId);
    if (previousActivity && previousActivity.assignedFormId === existingForm.id) previousActivity.assignedFormId = undefined;
  }
  if (updatedForm.activityId) activities.find(activity => activity.id === updatedForm.activityId)!.assignedFormId = existingForm.id;
  evaluationForms[idx] = { ...updatedForm, updatedAt: new Date().toISOString(), version: (existingForm.version || 1) + 1 };
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'FORM_UPDATED',
    resourceId: req.params.id,
    reason: `Modified form structure & question rubric for "${evaluationForms[idx].title}"`
  });
  res.json(evaluationForms[idx]);
});

app.delete('/api/forms/:id', async (req, res) => {
  const idx = evaluationForms.findIndex(f => f.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Form not found' });
    return;
  }
  const deleted = evaluationForms[idx];
  // Permanent delete: remove the form and every response to it from the database (archiving is the default).
  if (req.query.permanent === 'true') {
    const formKey = encodeURIComponent(deleted.id);
    const responseCount = evaluations.filter(item => item.formId === deleted.id).length;
    try {
      await supabaseStateRequest(`activities?assignedFormId=eq.${formKey}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify({ assignedFormId: null }) });
      await supabaseStateRequest(`evaluations?formId=eq.${formKey}`, { method: 'DELETE' });
      await supabaseStateRequest(`evaluation_forms?id=eq.${formKey}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Failed to delete form from Supabase:', error);
      return res.status(503).json({ error: 'The database could not delete this form. Nothing was removed. Please try again.' });
    }
    evaluationForms.splice(idx, 1);
    for (let index = evaluations.length - 1; index >= 0; index -= 1) if (evaluations[index].formId === deleted.id) evaluations.splice(index, 1);
    activities.forEach(activity => { if (activity.assignedFormId === deleted.id) activity.assignedFormId = undefined; });
    auditLogs.unshift({
      id: `log-${randomUUID()}`,
      timestamp: new Date().toISOString(),
      adminName: 'Administrator',
      action: 'FORM_DELETED',
      resourceId: req.params.id,
      reason: `Permanently deleted evaluation form "${deleted.title}" and ${responseCount} response${responseCount === 1 ? '' : 's'}.`
    });
    return res.json({ success: true, deleted: true, id: req.params.id, responsesDeleted: responseCount });
  }
  deleted.status = 'archived';
  deleted.publicEnabled = false;
  deleted.updatedAt = new Date().toISOString();
  deleted.version = (deleted.version || 1) + 1;
  activities.forEach(activity => {
    if (activity.assignedFormId === deleted.id) activity.assignedFormId = undefined;
  });
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'FORM_DELETED',
    resourceId: req.params.id,
    reason: `Removed evaluation form "${deleted.title}"`
  });
  res.json({ success: true });
});

app.post('/api/forms/:id/duplicate', (req, res) => {
  const orig = evaluationForms.find(f => f.id === req.params.id);
  if (!orig) {
    res.status(404).json({ error: 'Form not found' });
    return;
  }
  const cloned = {
    ...orig,
    id: `form-${randomUUID()}`,
    title: `${orig.title} (Copy)`,
    status: 'draft',
    publicEnabled: true,
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  evaluationForms.unshift(cloned);
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'FORM_DUPLICATED',
    resourceId: cloned.id,
    reason: `Cloned template from "${orig.title}"`
  });
  res.status(201).json(cloned);
});

// ==========================================
// SURVEY MANAGEMENT DATA & ENDPOINTS
// ==========================================
let surveys: any[] = [];

let surveyResponses: any[] = [];

function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateSurveyDefinition(survey: any): string | null {
  if (!survey || typeof survey !== 'object' || Array.isArray(survey)) return 'A valid survey is required.';
  if (typeof survey.title !== 'string' || !survey.title.trim() || survey.title.trim().length > 200) return 'A survey title between 1 and 200 characters is required.';
  if (typeof survey.description !== 'string' || survey.description.length > 3000) return 'Survey description cannot exceed 3000 characters.';
  if (survey.instructions !== undefined && (typeof survey.instructions !== 'string' || survey.instructions.length > 3000)) return 'Survey instructions cannot exceed 3000 characters.';
  if (!['draft', 'published', 'closed'].includes(survey.status)) return 'Choose a valid survey status.';
  if (typeof survey.isAnonymous !== 'boolean') return 'Choose whether survey responses are anonymous.';
  if (typeof survey.targetAudience !== 'string' || survey.targetAudience.length > 200) return 'Survey audience cannot exceed 200 characters.';
  if (!isValidDateOnly(survey.startDate) || !isValidDateOnly(survey.endDate) || survey.startDate > survey.endDate) return 'Enter a valid survey date range.';
  if (!Array.isArray(survey.questions) || survey.questions.length < 1 || survey.questions.length > 300) return 'A survey needs between 1 and 300 questions.';

  const ids = new Set<string>();
  for (const question of survey.questions) {
    if (
      !question ||
      typeof question.id !== 'string' ||
      !question.id.trim() ||
      ids.has(question.id) ||
      typeof question.title !== 'string' ||
      !question.title.trim() ||
      question.title.length > 1000 ||
      !['rating_scale', 'single_choice', 'multiple_choice', 'text'].includes(question.type) ||
      typeof question.required !== 'boolean'
    ) return 'A survey question has an invalid or duplicate ID, title, type, or required setting.';
    ids.add(question.id);
    if (question.description !== undefined && (typeof question.description !== 'string' || question.description.length > 2000)) return `Question "${question.title}" has invalid help text.`;
    if (['single_choice', 'multiple_choice'].includes(question.type) &&
      (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 100 ||
       question.options.some((option: unknown) => typeof option !== 'string' || !option.trim() || option.length > 300))) {
      return `Question "${question.title}" needs between 2 and 100 valid options.`;
    }
  }
  return null;
}

export function validateSurveyAnswers(survey: any, answers: unknown): string | null {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return 'Survey answers are required.';
  const submitted = answers as Record<string, unknown>;
  const questions = survey.questions as Array<{ id: string; title: string; type: string; required: boolean; options?: string[] }>;
  const allowedIds = new Set(questions.map(question => question.id));
  if (Object.keys(submitted).some(id => !allowedIds.has(id))) return 'The submission contains answers to unknown survey questions.';

  for (const question of questions) {
    const answer = submitted[question.id];
    const isEmpty = answer === undefined || answer === null || answer === '' || (Array.isArray(answer) && answer.length === 0);
    if (question.required && isEmpty) return `A response is required for "${question.title}".`;
    if (isEmpty) continue;

    if (question.type === 'rating_scale' && (!Number.isInteger(answer) || Number(answer) < 1 || Number(answer) > 5)) {
      return `The response for "${question.title}" must be a whole number from 1 to 5.`;
    }
    if (question.type === 'single_choice' && (typeof answer !== 'string' || !question.options?.includes(answer))) {
      return `The response for "${question.title}" is not an allowed option.`;
    }
    if (question.type === 'multiple_choice' && (
      !Array.isArray(answer) ||
      answer.some(option => typeof option !== 'string' || !question.options?.includes(option)) ||
      new Set(answer).size !== answer.length
    )) {
      return `The response for "${question.title}" contains an invalid option.`;
    }
    if (question.type === 'text' && (typeof answer !== 'string' || answer.length > 10000)) {
      return `The response for "${question.title}" must be text of at most 10,000 characters.`;
    }
  }
  return null;
}

// Survey endpoints
app.get('/api/surveys', (_req, res) => {
  const account = res.locals.user as ServerUser;
  const visibleSurveys = account.role === 'admin' ? surveys : surveys.filter(survey => survey.status === 'published');
  const enhanced = visibleSurveys.map(s => {
    const respCount = surveyResponses.filter(r => r.surveyId === s.id).length;
    return { ...s, responsesCount: respCount };
  });
  res.json(enhanced);
});

app.post('/api/surveys', (req, res) => {
  const payload = {
    title: req.body?.title,
    description: req.body?.description ?? '',
    instructions: req.body?.instructions ?? '',
    status: req.body?.status ?? 'draft',
    isAnonymous: req.body?.isAnonymous ?? true,
    targetAudience: req.body?.targetAudience ?? '',
    startDate: req.body?.startDate,
    endDate: req.body?.endDate,
    questions: req.body?.questions
  };
  const validationError = validateSurveyDefinition(payload);
  if (validationError) return res.status(400).json({ error: validationError });

  const newSurvey = { ...payload, id: `survey-${randomUUID()}`, createdAt: new Date().toISOString() };
  surveys.unshift(newSurvey);
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'SURVEY_CREATED',
    resourceId: newSurvey.id,
    reason: `Registered stakeholder survey "${newSurvey.title}"`
  });
  res.status(201).json(newSurvey);
});

app.put('/api/surveys/:id', (req, res) => {
  const idx = surveys.findIndex(s => s.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Survey not found' });
    return;
  }
  const currentSurvey = surveys[idx];
  const payload = req.body || {};
  const updatedSurvey = {
    ...currentSurvey,
    title: payload.title ?? currentSurvey.title,
    description: payload.description ?? currentSurvey.description,
    instructions: payload.instructions ?? currentSurvey.instructions,
    status: payload.status ?? currentSurvey.status,
    isAnonymous: payload.isAnonymous ?? currentSurvey.isAnonymous,
    targetAudience: payload.targetAudience ?? currentSurvey.targetAudience,
    startDate: payload.startDate ?? currentSurvey.startDate,
    endDate: payload.endDate ?? currentSurvey.endDate,
    questions: payload.questions ?? currentSurvey.questions
  };
  const validationError = validateSurveyDefinition(updatedSurvey);
  if (validationError) return res.status(400).json({ error: validationError });
  surveys[idx] = updatedSurvey;
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'SURVEY_UPDATED',
    resourceId: req.params.id,
    reason: `Updated survey configuration for "${surveys[idx].title}"`
  });
  res.json(surveys[idx]);
});

app.delete('/api/surveys/:id', async (req, res) => {
  const survey = surveys.find(s => s.id === req.params.id);
  if (!survey) {
    res.status(404).json({ error: 'Survey not found' });
    return;
  }

  // Two choices: archive (close it and keep every response) or delete it permanently with its responses.
  if (req.query.permanent === 'true') {
    const responseCount = surveyResponses.filter(r => r.surveyId === survey.id).length;
    try {
      // The snapshot save only adds and updates rows, so the rows are removed from the database directly.
      await supabaseStateRequest(`survey_responses?surveyId=eq.${encodeURIComponent(survey.id)}`, { method: 'DELETE' });
      await supabaseStateRequest(`surveys?id=eq.${encodeURIComponent(survey.id)}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Failed to delete survey from Supabase:', error);
      return res.status(503).json({ error: 'The database could not delete this survey. Nothing was removed. Please try again.' });
    }
    surveys.splice(surveys.findIndex(s => s.id === survey.id), 1);
    for (let index = surveyResponses.length - 1; index >= 0; index -= 1) {
      if (surveyResponses[index].surveyId === survey.id) surveyResponses.splice(index, 1);
    }
    auditLogs.unshift({
      id: `log-${randomUUID()}`,
      timestamp: new Date().toISOString(),
      adminName: 'Administrator',
      action: 'SURVEY_DELETED',
      resourceId: survey.id,
      reason: `Permanently deleted survey "${survey.title}" and ${responseCount} response${responseCount === 1 ? '' : 's'}.`
    });
    return res.json({ success: true, deleted: true, id: survey.id, responsesDeleted: responseCount });
  }

  survey.status = 'closed';
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'SURVEY_ARCHIVED',
    resourceId: req.params.id,
    reason: `Closed survey "${survey.title}" while retaining its responses.`
  });
  res.json({ success: true, survey });
});

app.get('/api/surveys/:id/responses', (req, res) => {
  const list = surveyResponses.filter(r => r.surveyId === req.params.id);
  res.json(list);
});

app.post('/api/surveys/:id/responses', (req, res) => {
  const survey = surveys.find(s => s.id === req.params.id);
  if (!survey) {
    res.status(404).json({ error: 'Survey not found' });
    return;
  }
  const account = res.locals.user as ServerUser;
  if (account.role !== 'admin' && survey.status !== 'published') {
    return res.status(409).json({ error: 'This survey is not accepting responses.' });
  }
  const validationError = validateSurveyAnswers(survey, req.body?.answers);
  if (validationError) return res.status(400).json({ error: validationError });
  const newResp = {
    id: `sr-${randomUUID()}`,
    surveyId: req.params.id,
    isAnonymous: survey.isAnonymous,
    respondentName: survey.isAnonymous ? undefined : account.name,
    respondentEmail: survey.isAnonymous ? undefined : account.email,
    answers: req.body.answers,
    submittedAt: new Date().toISOString()
  };
  surveyResponses.unshift(newResp);
  res.status(201).json(newResp);
});

// Public survey link: anyone with the link can answer an open survey without an account.
async function loadPublicSurvey(id: string): Promise<{ survey: any } | { status: number; code: string; error: string }> {
  if (!SURVEY_ID_PATTERN.test(id)) return { status: 404, ...SURVEY_MESSAGES.not_found };
  const response = await supabaseStateRequest(`surveys?id=eq.${encodeURIComponent(id)}&select=*&limit=1`);
  const rows = await response.json() as any[];
  if (!Array.isArray(rows)) throw new Error('Supabase returned invalid public survey JSON.');
  const availability = surveyAvailability(rows[0], todayInManila());
  if (availability !== 'open') return { status: availability === 'not_found' ? 404 : 409, ...SURVEY_MESSAGES[availability] };
  return { survey: rows[0] };
}

app.get('/api/public/surveys', async (_req, res) => {
  try {
    const response = await supabaseStateRequest('surveys?status=eq.published&select=id,title,description,targetAudience,startDate,endDate,status,questions&order=endDate.asc');
    const rows = await response.json() as any[];
    if (!Array.isArray(rows)) throw new Error('Supabase returned invalid public survey list JSON.');
    const today = todayInManila();
    res.setHeader('Cache-Control', 'no-store');
    return res.json(rows.filter(row => surveyAvailability(row, today) === 'open').map(toPublicSurveyListing));
  } catch (error) {
    console.error('Failed to retrieve public surveys from Supabase:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Surveys are temporarily unavailable. Please try again.' });
  }
});

app.get('/api/public/surveys/:id', async (req, res) => {
  try {
    const lookup = await loadPublicSurvey(req.params.id);
    if ('status' in lookup) return res.status(lookup.status).json({ code: lookup.code, error: lookup.error });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ survey: toPublicSurvey(lookup.survey) });
  } catch (error) {
    console.error('Failed to retrieve public survey from Supabase:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'This survey is temporarily unavailable. Please try again.' });
  }
});

app.post('/api/public/surveys/:id/responses', async (req, res) => {
  let survey: any;
  try {
    const lookup = await loadPublicSurvey(req.params.id);
    if ('status' in lookup) return res.status(lookup.status).json({ code: lookup.code, error: lookup.error });
    survey = lookup.survey;
  } catch (error) {
    console.error('Failed to load public survey before submission:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Submissions are temporarily unavailable. Please try again.' });
  }

  const idempotencyKey = req.get('Idempotency-Key') || '';
  if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(idempotencyKey)) {
    return res.status(400).json({ error: 'A valid submission token is required. Reload the page and try again.' });
  }
  const responseId = `sr-pub-${idempotencyKey}`;
  try {
    const priorResponse = await supabaseStateRequest(`survey_responses?id=eq.${encodeURIComponent(responseId)}&select=id&limit=1`);
    const priorRows = await priorResponse.json() as Array<{ id: string }>;
    if (!Array.isArray(priorRows)) throw new Error('Supabase returned invalid survey response lookup JSON.');
    if (priorRows[0]) return res.status(200).json({ success: true, responseId });
  } catch (error) {
    console.error('Failed to check public survey idempotency:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'Submissions are temporarily unavailable. Please try again.' });
  }

  const rateKey = createHash('sha256')
    .update(`survey:${survey.id}:${req.ip || req.socket.remoteAddress || 'unknown'}`)
    .digest('hex');
  try {
    const rateResponse = await supabaseStateRequest('rpc/reserve_public_evaluation_submission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: rateKey, p_limit: 8, p_window_seconds: 900 })
    });
    const allowed = await rateResponse.json() as boolean;
    if (!allowed) return res.status(429).json({ error: 'Too many submissions from this network. Please try again later.' });
  } catch (error) {
    console.error('Public survey rate-limit check failed:', error);
    return res.status(503).json({ error: 'Submissions are temporarily unavailable. Please try again later.' });
  }

  const answersError = validateSurveyAnswers(survey, req.body?.answers);
  if (answersError) return res.status(400).json({ error: answersError });
  if (JSON.stringify(req.body.answers).length > 100_000) return res.status(400).json({ error: 'The answers are too large.' });
  if (req.body?.consentAccepted !== true) return res.status(400).json({ error: 'Please confirm the privacy notice before submitting.' });
  const respondent = readRespondent(survey, req.body);
  if ('error' in respondent) return res.status(400).json({ error: respondent.error });

  const row = {
    id: responseId,
    surveyId: survey.id,
    respondentName: respondent.name ?? null,
    respondentEmail: respondent.email ?? null,
    isAnonymous: survey.isAnonymous !== false,
    answers: req.body.answers,
    submittedAt: new Date().toISOString(),
    // Newest first: the app sorts by this number, and the next admin save renumbers it.
    __position: -Math.floor((Date.now() - Date.UTC(2020, 0, 1)) / 1000)
  };
  try {
    await supabaseStateRequest('survey_responses?on_conflict=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(row)
    });
    return res.status(201).json({ success: true, responseId });
  } catch (error) {
    console.error('Failed to save public survey response:', error);
    return res.status(503).json({ code: 'DATABASE_UNAVAILABLE', error: 'The response could not be saved. Please try again.' });
  }
});

// ==========================================
// WEBSITE THEME & APPEARANCE CUSTOMIZATION
// ==========================================
const DEFAULT_THEME = {
  siteName: 'Southern Leyte State University',
  siteTagline: 'Extension Services Evaluation System & Decision Support',
  logoText: 'SLSU-Hinunangan',
  primaryColor: '#0056A6',
  secondaryColor: '#1976D2',
  accentColor: '#003366',
  pageBgColor: '#F5F8FC',
  cardBgColor: '#ffffff',
  sidebarBgColor: '#ffffff',
  sidebarTextColor: '#1e293b',
  sidebarLogoColor: '#FFFFFF',
  sidebarLogoBg: '#0056A6',
  sidebarLogoTextColor: '#1e293b',
  sidebarLogoType: 'icon',
  sidebarLogoUrl: '',
  sidebarLogoIcon: 'building',
  sidebarLogoShape: 'rounded',
  sidebarLogoHistory: [],
  sidebarActiveItemBg: '#EAF3FC',
  sidebarActiveItemText: '#003366',
  sidebarBorderColor: '#e2e8f0',
  headerBgColor: '#FFFFFF',
  headerTextColor: '#003366',
  buttonPrimaryBg: '#0056A6',
  buttonPrimaryText: '#ffffff',
  linkTextColor: '#0056A6',
  fontColorTitle: '#0f172a',
  fontColorHeading: '#1e293b',
  fontColorBody: '#334155',
  fontColorMuted: '#64748b',
  fontColorLabel: '#475569',
  successColor: '#059669',
  warningColor: '#d97706',
  errorColor: '#dc2626',
  themeMode: 'light',
  typography: {
    baseFontSize: 1.0,
    pageTitleSize: 1.5,
    sectionHeadingSize: 1.125,
    bodyTextSize: 0.875,
    labelSize: 0.75,
    buttonTextSize: 0.75,
    tableTextSize: 0.75,
    navTextSize: 0.875,
    metricNumberSize: 1.875,
    smallTextSize: 0.6875,
    pageTitleColor: '#0f172a',
    sectionHeadingColor: '#1e293b',
    bodyTextColor: '#334155',
    mutedTextColor: '#64748b',
    labelTextColor: '#475569'
  }
};

let currentTheme = { ...DEFAULT_THEME };

const migrateLegacyTheme = (theme: Record<string, unknown>) => migrateLegacyThemeColors(theme, DEFAULT_THEME);

const isValidColor = (val: unknown) =>
  typeof val === 'string' &&
  (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(val) ||
    /^rgba?\(\s*[\d.%\s,]+\)$/i.test(val));

app.get('/api/public/config', async (_req, res) => {
  try {
    const configuration = await loadThemeConfiguration();
    return res.json({
      theme: migrateLegacyTheme(configuration.data as Record<string, unknown>),
      version: configuration.version,
      updatedAt: configuration.updatedAt
    });
  } catch (error) {
    console.error('Failed to load public website configuration:', error);
    return res.status(503).json({ error: 'The latest website configuration is temporarily unavailable.' });
  }
});

app.get('/api/theme', async (_req, res) => {
  try {
    const configuration = await loadThemeConfiguration();
    currentTheme = migrateLegacyTheme(configuration.data as Record<string, unknown>);
    setConfigurationHeaders(res, configuration.version, configuration.updatedAt);
    return res.json(currentTheme);
  } catch (error) {
    console.error('Failed to load website appearance:', error);
    return res.status(503).json({ error: 'The latest website appearance is temporarily unavailable.' });
  }
});

app.post('/api/theme', async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'A valid appearance configuration is required.' });
  }
  const expectedVersion = parseExpectedConfigurationVersion(req, res);
  if (expectedVersion === null) return;
  if (
    req.body.typography !== undefined &&
    (!req.body.typography || typeof req.body.typography !== 'object' || Array.isArray(req.body.typography))
  ) {
    return res.status(400).json({ error: 'Typography settings must be a configuration object.' });
  }
  const colorFields = [
    'primaryColor', 'secondaryColor', 'accentColor', 'pageBgColor', 'cardBgColor',
    'sidebarBgColor', 'sidebarTextColor', 'sidebarLogoColor', 'sidebarLogoBg',
    'sidebarLogoTextColor', 'sidebarActiveItemBg', 'sidebarActiveItemText',
    'sidebarBorderColor', 'noticeBgColor', 'noticeTextColor', 'noticeBorderColor', 'choiceSelectedBgColor', 'choiceSelectedTextColor', 'headerBackgroundColor', 'headerBgColor', 'headerTextColor',
    'headerBorderColor', 'footerBackgroundColor', 'footerTextColor', 'footerBorderColor',
    'buttonPrimaryBg', 'buttonPrimaryText', 'linkTextColor', 'fontColorTitle',
    'fontColorHeading', 'fontColorBody', 'fontColorMuted', 'fontColorLabel',
    'successColor', 'warningColor', 'errorColor'
  ];
  for (const key of colorFields) {
    if (req.body[key] !== undefined && !isValidColor(req.body[key])) {
      return res.status(400).json({ error: `The ${key} value must be a valid color.` });
    }
  }

  try {
    const configuration = await loadThemeConfiguration();
    currentTheme = migrateLegacyTheme(configuration.data as Record<string, unknown>);
    const requestTheme = { ...req.body };
    if (requestTheme.typography) {
      const typo = requestTheme.typography;
      requestTheme.typography = {
        baseFontSize: Math.max(0.75, Math.min(1.35, Number(typo.baseFontSize) || 1.0)),
        pageTitleSize: Math.max(1.15, Math.min(2.5, Number(typo.pageTitleSize) || 1.5)),
        sectionHeadingSize: Math.max(0.9, Math.min(1.8, Number(typo.sectionHeadingSize) || 1.125)),
        bodyTextSize: Math.max(0.75, Math.min(1.25, Number(typo.bodyTextSize) || 0.875)),
        labelSize: Math.max(0.65, Math.min(1.0, Number(typo.labelSize) || 0.75)),
        buttonTextSize: Math.max(0.65, Math.min(1.1, Number(typo.buttonTextSize) || 0.75)),
        tableTextSize: Math.max(0.65, Math.min(1.0, Number(typo.tableTextSize) || 0.75)),
        navTextSize: Math.max(0.75, Math.min(1.25, Number(typo.navTextSize) || 0.875)),
        metricNumberSize: Math.max(1.4, Math.min(2.6, Number(typo.metricNumberSize) || 1.875)),
        smallTextSize: Math.max(0.6, Math.min(0.9, Number(typo.smallTextSize) || 0.6875)),
        pageTitleColor: isValidColor(typo.pageTitleColor) ? typo.pageTitleColor : (currentTheme.typography?.pageTitleColor || '#0f172a'),
        sectionHeadingColor: isValidColor(typo.sectionHeadingColor) ? typo.sectionHeadingColor : (currentTheme.typography?.sectionHeadingColor || '#1e293b'),
        bodyTextColor: isValidColor(typo.bodyTextColor) ? typo.bodyTextColor : (currentTheme.typography?.bodyTextColor || '#334155'),
        mutedTextColor: isValidColor(typo.mutedTextColor) ? typo.mutedTextColor : (currentTheme.typography?.mutedTextColor || '#64748b'),
        labelTextColor: isValidColor(typo.labelTextColor) ? typo.labelTextColor : (currentTheme.typography?.labelTextColor || '#475569')
      };
    }

    // Login page settings are rebuilt from a whitelist so only safe values are stored and later shown to visitors.
    if (requestTheme.loginPage !== undefined) requestTheme.loginPage = sanitizeLoginPage(requestTheme.loginPage);

    for (const key of ['fontColorTitle', 'fontColorHeading', 'fontColorBody', 'fontColorMuted', 'fontColorLabel']) {
      if (requestTheme[key] && !isValidColor(requestTheme[key])) delete requestTheme[key];
    }

    const nextTheme = {
      ...currentTheme,
      ...requestTheme,
      typography: requestTheme.typography || currentTheme.typography,
      // Saved from the editor: these colors are the administrator's choice and are never migrated again.
      themeSchemaVersion: THEME_SCHEMA_VERSION
    };
    const auditLog = {
      id: `log-${randomUUID()}`,
      timestamp: new Date().toISOString(),
      adminName: 'Administrator',
      action: requestTheme.typography ? 'TYPOGRAPHY_AND_THEME_SAVED' : 'THEME_CUSTOMIZATION_SAVED',
      resourceId: 'website_theme',
      reason: `Applied customized brand typography & theme settings (Base: ${nextTheme.typography?.baseFontSize || 1}rem)`
    };

    const saved = await saveWebsiteTheme(nextTheme, auditLog, expectedVersion);
    currentTheme = migrateLegacyTheme(saved.data);
    auditLogs.unshift(auditLog);
    setConfigurationHeaders(res, saved.version, saved.updatedAt);
    return res.json(currentTheme);
  } catch (error) {
    console.error('Failed to save website appearance:', error);
    if (isConfigurationVersionConflict(error)) {
      return res.status(409).json({ error: 'Appearance settings changed on another device. Reload the latest settings before saving again.' });
    }
    return res.status(503).json({ error: 'Appearance settings could not be saved to the database.' });
  }
});

app.post('/api/theme/reset', async (req, res) => {
  const expectedVersion = parseExpectedConfigurationVersion(req, res);
  if (expectedVersion === null) return;
  const nextTheme = structuredClone(DEFAULT_THEME);
  const auditLog = {
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'THEME_RESET_DEFAULT',
    resourceId: 'website_theme',
    reason: 'Restored default SLSU institutional brand palette & typography standards'
  };

  try {
    const saved = await saveWebsiteTheme(nextTheme, auditLog, expectedVersion);
    currentTheme = migrateLegacyTheme(saved.data);
    auditLogs.unshift(auditLog);
    setConfigurationHeaders(res, saved.version, saved.updatedAt);
    return res.json(currentTheme);
  } catch (error) {
    console.error('Failed to reset website appearance:', error);
    if (isConfigurationVersionConflict(error)) {
      return res.status(409).json({ error: 'Appearance settings changed on another device. Reload the latest settings before resetting.' });
    }
    return res.status(503).json({ error: 'Default appearance settings could not be saved to the database.' });
  }
});

// ==========================================
// ADMIN COMPREHENSIVE SYSTEM METRICS ENDPOINT
// ==========================================
app.get('/api/admin/metrics', (_req, res) => {
  const totalEvaluations = evaluations.length;
  const ratedEvaluations = evaluations.filter(evaluation => evaluation.meanRating > 0);
  const overallSatisfactionMean = ratedEvaluations.length > 0
    ? Number((ratedEvaluations.reduce((total, evaluation) => total + evaluation.meanRating, 0) / ratedEvaluations.length).toFixed(2))
    : 0;

  const totalTargetParticipants = activities.reduce((a, b) => a + (b.totalTargetParticipants || 0), 0);
  const turnoutCompletionRate = totalTargetParticipants > 0
    ? Math.min(100, Math.round((totalEvaluations / totalTargetParticipants) * 100))
    : 0;

  const metrics = {
    totalUsers: users.length,
    adminUsers: users.filter(u => u.role === 'admin').length,
    participantUsers: users.filter(u => u.role === 'participant').length,
    totalActivities: activities.length,
    activeActivities: activities.filter(a => a.status === 'active').length,
    completedActivities: activities.filter(a => a.status === 'completed').length,
    upcomingActivities: activities.filter(a => a.status === 'upcoming').length,
    draftActivities: activities.filter(a => a.status === 'draft').length,
    totalSurveys: surveys.length,
    publishedSurveys: surveys.filter(s => s.status === 'published').length,
    totalSurveyResponses: surveyResponses.length,
    totalEvaluations,
    overallSatisfactionMean,
    turnoutCompletionRate,
    totalAuditEvents: auditLogs.length,
    recentActivityFeed: auditLogs.slice(0, 10).map(l => ({
      id: l.id,
      action: l.action,
      target: l.resourceId,
      actor: l.adminName,
      timestamp: l.timestamp
    }))
  };

  res.json(metrics);
});

// ==========================================
// ADDITIONAL ACTIVITY CRUD MANAGEMENT
// ==========================================
app.put('/api/activities/:id', (req, res) => {
  const idx = activities.findIndex(a => a.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Activity not found' });
    return;
  }
  const parsed = normalizeActivityInput(req.body, false);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  if (!parsed.value) return res.status(400).json({ error: 'An activity object is required.' });
  const activityInput = parsed.value;
  const surveyMode = 'online' as const;
  activities[idx] = {
    ...activities[idx],
    ...activityInput,
    id: activities[idx].id,
    assignedFormId: activities[idx].assignedFormId,
    surveyMode
  };
  const form = ensureActivityEvaluationForm(activities[idx]);
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'ACTIVITY_UPDATED',
    resourceId: req.params.id,
    reason: `Updated details for activity "${activities[idx].title}"`
  });
  res.json({ activity: activities[idx], form });
});

app.delete('/api/activities/:id', async (req, res) => {
  const idx = activities.findIndex(a => a.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Activity not found' });
    return;
  }
  const deleted = activities[idx];
  // Permanent delete: remove the activity, its forms and every response from the database (archiving is the default).
  if (req.query.permanent === 'true') {
    const formIds = evaluationForms.filter(form => form.activityId === deleted.id).map(form => form.id as string);
    const isRemoved = (item: ServerEvaluation) => item.activityId === deleted.id || formIds.includes(item.formId as string);
    const responseCount = evaluations.filter(isRemoved).length;
    try {
      await supabaseStateRequest(`evaluations?activityId=eq.${encodeURIComponent(deleted.id)}`, { method: 'DELETE' });
      for (const formId of formIds) {
        await supabaseStateRequest(`evaluations?formId=eq.${encodeURIComponent(formId)}`, { method: 'DELETE' });
        await supabaseStateRequest(`evaluation_forms?id=eq.${encodeURIComponent(formId)}`, { method: 'DELETE' });
      }
      await supabaseStateRequest(`activities?id=eq.${encodeURIComponent(deleted.id)}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Failed to delete activity from Supabase:', error);
      return res.status(503).json({ error: 'The database could not delete this activity. Nothing was removed. Please try again.' });
    }
    for (let index = evaluations.length - 1; index >= 0; index -= 1) if (isRemoved(evaluations[index])) evaluations.splice(index, 1);
    evaluationForms = evaluationForms.filter(form => !formIds.includes(form.id));
    activities.splice(idx, 1);
    auditLogs.unshift({
      id: `log-${randomUUID()}`,
      timestamp: new Date().toISOString(),
      adminName: 'Administrator',
      action: 'ACTIVITY_DELETED',
      resourceId: req.params.id,
      reason: `Permanently deleted activity "${deleted.title}", ${formIds.length} form${formIds.length === 1 ? '' : 's'} and ${responseCount} response${responseCount === 1 ? '' : 's'}.`
    });
    return res.json({ success: true, deleted: true, id: req.params.id, responsesDeleted: responseCount, formsDeleted: formIds.length });
  }
  deleted.status = 'archived';
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'ACTIVITY_ARCHIVED',
    resourceId: req.params.id,
    reason: `Archived activity "${deleted.title}"`
  });
  res.json({ success: true });
});

app.post('/api/activities/:id/duplicate', (req, res) => {
  const orig = activities.find(a => a.id === req.params.id);
  if (!orig) {
    res.status(404).json({ error: 'Activity not found' });
    return;
  }
  const cloned: ServerActivity = {
    ...orig,
    id: `act-${randomUUID()}`,
    title: `${orig.title} (Cohort Copy)`,
    assignedFormId: undefined,
    surveyMode: orig.surveyMode || 'online',
    status: 'draft',
    date: new Date().toISOString().split('T')[0],
    createdAt: new Date().toISOString()
  };
  const form = ensureActivityEvaluationForm(cloned);
  activities.unshift(cloned);
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'ACTIVITY_DUPLICATED',
    resourceId: cloned.id,
    reason: `Duplicated activity template from "${orig.title}"`
  });
  res.status(201).json({ activity: cloned, form });
});

// ==========================================
// USER ACCOUNTS & RECOVERY ENDPOINTS
// ==========================================
app.put('/api/users/:id', (req, res) => {
  const { role, status, department, title } = req.body || {};
  if (role !== undefined && !['admin', 'participant'].includes(role)) return res.status(400).json({ error: 'Choose a valid account role.' });
  if (status !== undefined && !['active', 'inactive'].includes(status)) return res.status(400).json({ error: 'Choose a valid account status.' });
  if (department !== undefined && (typeof department !== 'string' || department.length > 200)) return res.status(400).json({ error: 'Department cannot exceed 200 characters.' });
  if (title !== undefined && (typeof title !== 'string' || title.length > 200)) return res.status(400).json({ error: 'Title cannot exceed 200 characters.' });
  const idx = users.findIndex(u => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  users[idx] = {
    ...users[idx],
    ...(role !== undefined ? { role } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(department !== undefined ? { department: department.trim() } : {}),
    ...(title !== undefined ? { title: title.trim() } : {})
  };
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'USER_ROLE_STATUS_UPDATED',
    resourceId: req.params.id,
    reason: `Updated permissions/status for ${users[idx].name}`
  });
  res.json(users[idx]);
});

app.patch('/api/users/:id/profile', (req, res) => {
  const account = res.locals.user as ServerUser;
  if (account.id !== req.params.id) {
    return res.status(403).json({ error: 'You can only update your own profile.' });
  }

  const { name, department, title } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) {
    return res.status(400).json({ error: 'Enter a name between 1 and 200 characters.' });
  }
  if (typeof department !== 'string' || department.length > 200 || typeof title !== 'string' || title.length > 200) {
    return res.status(400).json({ error: 'Department and title must each be 200 characters or fewer.' });
  }

  const user = users.find(item => item.id === account.id);
  if (!user) return res.status(404).json({ error: 'Your account profile was not found.' });
  user.name = name.trim();
  user.department = department.trim();
  user.title = title.trim();
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: user.name,
    action: 'ADMIN_PROFILE_UPDATED',
    resourceId: user.id,
    reason: 'Updated administrator profile details.'
  });
  return res.json(user);
});

app.post('/api/account/password', async (req, res) => {
  const account = res.locals.user as ServerUser;
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'Enter your current password and a new password with at least 8 characters.' });
  }
  if (!supabaseUrl || !supabasePublishableKey) {
    return res.status(503).json({ error: 'Supabase password management is not configured on the server.' });
  }

  const accessToken = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!accessToken) return res.status(401).json({ error: 'A valid sign-in session is required.' });
  try {
    const verification = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: account.email, password: currentPassword })
    });
    if (!verification.ok) {
      if (verification.status === 400 || verification.status === 401) {
        return res.status(400).json({ error: 'The current password is incorrect.' });
      }
      console.error(`Supabase password verification returned HTTP ${verification.status}.`);
      return res.status(502).json({ error: 'The authentication service could not verify your password.' });
    }

    const verifiedSession = await verification.json() as { user?: { id?: string } };
    if (verifiedSession.user?.id !== account.id) {
      return res.status(403).json({ error: 'The password credentials do not match your signed-in account.' });
    }

    const updateResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: supabasePublishableKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password: newPassword })
    });
    if (!updateResponse.ok) {
      const errorText = await updateResponse.text();
      console.error(`Supabase password update returned HTTP ${updateResponse.status}: ${errorText}`);
      return res.status(502).json({ error: 'Supabase could not update your password. Please try again.' });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Supabase password update failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }
});

app.post('/api/users/:id/reset', async (req, res) => {
  const user = users.find(u => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  if (!supabaseUrl || !supabasePublishableKey) {
    return res.status(503).json({ error: 'Supabase authentication is not configured on the server.' });
  }

  try {
    const resetResponse = await fetch(`${supabaseUrl}/auth/v1/recover`, {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email })
    });
    if (!resetResponse.ok) {
      const errorText = await resetResponse.text();
      console.error(`Supabase password reset failed (${resetResponse.status}): ${errorText}`);
      return res.status(502).json({ error: 'Supabase could not send the password reset email.' });
    }
  } catch (error) {
    console.error('Supabase password reset request failed:', error);
    return res.status(502).json({ error: 'The authentication service is unavailable.' });
  }

  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: 'Administrator',
    action: 'USER_SECURITY_CREDENTIAL_RESET',
    resourceId: req.params.id,
    reason: `Issued temporary credential reset token for ${user.email}`
  });
  res.json({ success: true, message: `Password reset email sent to ${user.email}` });
});

app.delete('/api/users/:id', (req, res) => {
  const account = res.locals.user as ServerUser;
  if (req.params.id === account.id) {
    return res.status(409).json({ error: 'You cannot deactivate your own administrator account.' });
  }
  const user = users.find(item => item.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User account not found.' });
  if (user.status === 'inactive') return res.json({ success: true, status: 'inactive' });

  user.status = 'inactive';
  auditLogs.unshift({
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    adminName: account.name,
    action: 'USER_DEACTIVATED',
    resourceId: user.id,
    reason: `Deactivated account for ${user.email}.`
  });
  return res.json({ success: true, status: user.status });
});

type PersistedServerState = {
  users: ServerUser[];
  systemSettings: typeof systemSettings;
  activities: ServerActivity[];
  evaluations: ServerEvaluation[];
  auditLogs: AuditLog[];
  evaluationForms: any[];
  surveys: any[];
  surveyResponses: any[];
  currentTheme: typeof currentTheme;
  websiteThemes?: typeof currentTheme;
};

function getServerState(): PersistedServerState {
  return {
    users: withPosition(users),
    systemSettings,
    activities: withPosition(activities),
    evaluations: withPosition(evaluations),
    auditLogs: withPosition(auditLogs),
    evaluationForms: withPosition(evaluationForms.map(form => ({
      ...form,
      publicEnabled: form.publicEnabled !== false,
      expiresAt: form.expiresAt || null
    }))),
    surveys: withPosition(surveys),
    surveyResponses: withPosition(surveyResponses),
    currentTheme,
    websiteThemes: currentTheme
  };
}

function withPosition<T extends object>(records: T[]) {
  return records.map((record, position) => ({ ...record, __position: position }));
}

function restoreArray<T>(target: T[], saved: unknown, name: string) {
  if (!Array.isArray(saved)) {
    throw new Error(`Supabase application state is missing the "${name}" array.`);
  }
  const records = saved.map(record => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error(`Supabase returned an invalid record in "${name}".`);
    }
    const { __position: _position, ...value } = record as Record<string, unknown>;
    return value as T;
  });
  target.splice(0, target.length, ...records);
}

function restoreServerState(saved: unknown) {
  if (!saved || typeof saved !== 'object') {
    throw new Error('Supabase returned an invalid application state document.');
  }

  const state = saved as PersistedServerState;
  restoreArray(users, state.users, 'users');
  restoreArray(activities, state.activities, 'activities');
  activities.forEach(activity => {
    activity.surveyMode = 'online';
  });
  restoreArray(evaluations, state.evaluations, 'evaluations');
  restoreArray(auditLogs, state.auditLogs, 'auditLogs');
  restoreArray(evaluationForms, state.evaluationForms, 'evaluationForms');
  evaluationForms.forEach(form => {
    if (form.publicEnabled === undefined) form.publicEnabled = true;
  });
  restoreArray(surveys, state.surveys, 'surveys');
  restoreArray(surveyResponses, state.surveyResponses, 'surveyResponses');

  if (state.systemSettings && typeof state.systemSettings === 'object') systemSettings = state.systemSettings;
  if (state.currentTheme && typeof state.currentTheme === 'object') currentTheme = migrateLegacyTheme(state.currentTheme as Record<string, unknown>);
  if (state.websiteThemes && typeof state.websiteThemes === 'object') currentTheme = migrateLegacyTheme(state.websiteThemes as Record<string, unknown>);
}

async function supabaseStateRequest(path: string, init?: RequestInit) {
  if (!supabaseUrl || !supabaseSecretKey) {
    throw new Error('Supabase server configuration is missing SUPABASE_URL or a supported service key.');
  }

  const resource = path.split('?')[0];
  let response: globalThis.Response;
  try {
    response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...init,
      signal: init?.signal || AbortSignal.timeout(8_000),
      headers: {
        apikey: supabaseSecretKey,
        ...(supabaseSecretKey.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${supabaseSecretKey}` }),
        ...(init?.headers || {})
      }
    });
  } catch (error) {
    throw new Error(`Supabase transport failed for ${resource}.`, { cause: error });
  }

  if (!response.ok) {
    const message = await response.text();
    throw new SupabaseRequestError(response.status, message, resource);
  }
  return response;
}

class SupabaseRequestError extends Error {
  readonly code: string | undefined;

  constructor(readonly status: number, readonly responseBody: string, readonly resource: string) {
    super(`Supabase ${resource} request failed (HTTP ${status}): ${responseBody}`);
    this.name = 'SupabaseRequestError';
    try {
      const parsed = JSON.parse(responseBody) as { code?: unknown };
      this.code = typeof parsed.code === 'string' ? parsed.code : undefined;
    } catch {
      this.code = undefined;
    }
  }
}

export function getSafeDatabaseInitializationError(error: unknown) {
  if (error instanceof Error && error.message.includes('SUPABASE_URL or a supported service key')) {
    return 'Database server configuration is incomplete. Set SUPABASE_URL and SUPABASE_SECRET_KEY (or a supported service-key alias) in the Vercel environment.';
  }
  if (error instanceof SupabaseRequestError) {
    if (error.status === 401 || error.status === 403) {
      return 'Supabase rejected the server credentials. Verify the service key and project URL in the Vercel environment.';
    }
    if (error.status === 404) {
      return 'The Supabase application schema is incomplete. Apply the latest supabase/schema.sql and reload the API schema cache.';
    }
    return `Supabase could not load application data (HTTP ${error.status}). Check the project database availability.`;
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'Supabase did not respond before the database request timed out. Check database availability and connection settings.';
  }
  return 'The application database is unavailable. Check the Supabase schema and Vercel function logs.';
}

type SavedConfiguration<T> = {
  data: T;
  version: number;
  updatedAt: string;
};

async function loadConfigurationRow<T extends object>(
  table: 'website_themes' | 'system_settings',
  initialData: T
): Promise<SavedConfiguration<T>> {
  const fetchRows = async (includeVersion: boolean) => {
    const columns = includeVersion ? 'data,version,"updatedAt"' : 'data,"updatedAt"';
    const path = `${table}?id=eq.default&select=${encodeURIComponent(columns)}`;
    try {
      const response = await supabaseStateRequest(path);
      return await response.json() as Array<{ data?: unknown; version?: unknown; updatedAt?: unknown }>;
    } catch (error) {
      if (includeVersion && error instanceof SupabaseRequestError && error.responseBody.includes('version')) {
        return fetchRows(false);
      }
      throw error;
    }
  };

  let rows = await fetchRows(true);
  if (!Array.isArray(rows)) throw new Error(`Supabase returned an invalid ${table} configuration query result.`);
  if (rows.length === 0) {
    await supabaseStateRequest(`${table}?on_conflict=id`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=ignore-duplicates,return=minimal'
      },
      body: JSON.stringify({ id: 'default', data: initialData })
    });
    rows = await fetchRows(true);
  }

  const row = rows[0];
  if (
    !row ||
    !row.data ||
    typeof row.data !== 'object' ||
    Array.isArray(row.data) ||
    typeof row.updatedAt !== 'string' ||
    (row.version !== undefined && !Number.isSafeInteger(row.version))
  ) {
    throw new Error(`Supabase returned an invalid ${table} configuration row.`);
  }

  return {
    data: row.data as T,
    version: typeof row.version === 'number' ? row.version : 0,
    updatedAt: row.updatedAt
  };
}

async function loadApplicationConfiguration() {
  const [theme, settings] = await Promise.all([
    loadThemeConfiguration(),
    loadSystemSettingsConfiguration()
  ]);
  return {
    theme: migrateLegacyTheme(theme.data as Record<string, unknown>),
    themeVersion: theme.version,
    themeUpdatedAt: theme.updatedAt,
    systemSettings: settings.data,
    systemSettingsVersion: settings.version,
    systemSettingsUpdatedAt: settings.updatedAt
  };
}

function loadThemeConfiguration() {
  return loadConfigurationRow('website_themes', currentTheme);
}

function loadSystemSettingsConfiguration() {
  return loadConfigurationRow('system_settings', systemSettings);
}

function setConfigurationHeaders(res: express.Response, version: number, updatedAt: string) {
  res.setHeader('ETag', `"${version}"`);
  res.setHeader('X-Configuration-Version', String(version));
  res.setHeader('X-Configuration-Updated-At', updatedAt);
}

function parseExpectedConfigurationVersion(req: express.Request, res: express.Response) {
  const value = req.get('If-Match');
  const version = value ? Number(value.replace(/^"|"$/g, '')) : Number.NaN;
  if (!Number.isSafeInteger(version) || version < 0) {
    res.status(428).json({ error: 'The current configuration version is required. Reload the latest settings before saving.' });
    return null;
  }
  return version;
}

function isConfigurationVersionConflict(error: unknown) {
  return error instanceof Error && error.message.includes('CONFIGURATION_VERSION_CONFLICT');
}

async function saveWebsiteTheme(
  theme: typeof currentTheme,
  auditLog: AuditLog,
  expectedVersion: number
): Promise<SavedConfiguration<Record<string, unknown>>> {
  const response = await supabaseStateRequest('rpc/save_website_theme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_theme: theme,
      p_audit_log: auditLog,
      p_expected_version: expectedVersion
    })
  });
  return response.json();
}

async function saveSystemSettings(
  settings: typeof systemSettings,
  auditLog: AuditLog,
  expectedVersion: number
): Promise<SavedConfiguration<typeof systemSettings>> {
  const response = await supabaseStateRequest('rpc/save_system_settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_settings: settings,
      p_audit_log: auditLog,
      p_expected_version: expectedVersion
    })
  });
  return response.json();
}

async function saveServerState() {
  await supabaseStateRequest('rpc/save_app_snapshot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_snapshot: getServerState() })
  });
}

async function hydrateServerState() {
  const response = await supabaseStateRequest('rpc/load_app_snapshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  restoreServerState(await response.json());
  const configuration = await loadApplicationConfiguration();
  currentTheme = configuration.theme;
  systemSettings = configuration.systemSettings;
  lastSnapshotHydratedAt = Date.now();
  console.log('Loaded application data from normalized Supabase tables.');
}

let initializationPromise: Promise<void> | undefined;

export function initializeServer() {
  if (!initializationPromise) {
    initializationPromise = hydrateServerState().catch(error => {
      initializationPromise = undefined;
      throw error;
    });
  }
  return initializationPromise;
}

// Vite Middleware Integration for SPA Full-Stack Dev Server
async function startServer() {
  await initializeServer();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    app.use(express.static('dist', {
      setHeaders: (res, filePath) => {
        // The service worker and manifest must always be re-checked so offline copies update on every deploy.
        if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
      }
    }));
    app.get('*', (_req, res) => {
      res.sendFile('index.html', { root: 'dist' });
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SLSU-Hinunangan Extension Evaluation System running at http://localhost:${PORT}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
