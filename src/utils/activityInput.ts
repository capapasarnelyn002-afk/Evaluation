import type { Activity } from '../types';

type ActivityInputResult =
  | { value: Partial<Activity>; error?: never }
  | { value?: never; error: string };

const activityTypes = new Set<Activity['activityType']>(['training', 'livelihood', 'seminar', 'outreach', 'community_service']);
const activityStatuses = new Set<Activity['status']>(['active', 'completed', 'upcoming', 'draft', 'archived']);
const surveyModes = new Set<Activity['surveyMode']>(['online', 'offline']);
const textFields = [
  'description', 'instructions', 'venue', 'targetBeneficiaries',
  'organizingDepartment', 'leadCoordinator', 'trainerOrSpeaker'
] as const;

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function normalizeActivityInput(input: unknown, requireTitle: boolean): ActivityInputResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'An activity object is required.' };
  }
  const source = input as Record<string, unknown>;
  const value: Partial<Activity> = {};

  if (requireTitle || Object.hasOwn(source, 'title')) {
    if (typeof source.title !== 'string' || !source.title.trim() || source.title.trim().length > 200) {
      return { error: 'An activity title between 1 and 200 characters is required.' };
    }
    value.title = source.title.trim();
  }

  if (Object.hasOwn(source, 'activityType')) {
    if (!activityTypes.has(source.activityType as Activity['activityType'])) {
      return { error: 'Choose a valid activity type.' };
    }
    value.activityType = source.activityType as Activity['activityType'];
  }
  if (Object.hasOwn(source, 'status')) {
    if (!activityStatuses.has(source.status as Activity['status'])) {
      return { error: 'Choose a valid activity status.' };
    }
    value.status = source.status as Activity['status'];
  }
  if (Object.hasOwn(source, 'surveyMode')) {
    if (!surveyModes.has(source.surveyMode as Activity['surveyMode'])) {
      return { error: 'Choose online or offline survey mode.' };
    }
    value.surveyMode = source.surveyMode as Activity['surveyMode'];
  }

  for (const field of ['date', 'startDate', 'deadline'] as const) {
    if (!Object.hasOwn(source, field)) continue;
    const raw = source[field];
    if (field !== 'date' && (raw === '' || raw === null)) {
      value[field] = undefined;
    } else if (typeof raw !== 'string' || !isValidDate(raw)) {
      return { error: `Enter a valid ${field} in YYYY-MM-DD format.` };
    } else {
      value[field] = raw;
    }
  }

  if (Object.hasOwn(source, 'totalTargetParticipants')) {
    const count = source.totalTargetParticipants;
    if (!Number.isSafeInteger(count) || (count as number) < 0 || (count as number) > 2147483647) {
      return { error: 'The target participant count must be a nonnegative whole number.' };
    }
    value.totalTargetParticipants = count as number;
  }

  for (const field of textFields) {
    if (!Object.hasOwn(source, field)) continue;
    if (typeof source[field] !== 'string') {
      return { error: `The ${field} field must be text.` };
    }
    value[field] = source[field];
  }

  return { value };
}
