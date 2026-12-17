import type { Activity, EvaluationForm } from '../types';

/** The activity a form belongs to: the one it was made for, else the one it is assigned to. */
export const defaultActivityId = (form: Pick<EvaluationForm, 'id' | 'activityId'> | null | undefined, activities: Activity[]): string =>
  (form && activities.find(activity => activity.id === form.activityId)?.id)
  || (form && activities.find(activity => activity.assignedFormId === form.id)?.id)
  || '';

/** Activities to choose from, the form's own first, then the newest. */
export const activityChoices = (form: Pick<EvaluationForm, 'id' | 'activityId'> | null | undefined, activities: Activity[]): Activity[] => {
  const own = defaultActivityId(form, activities);
  return [...activities].sort((a, b) => (a.id === own ? -1 : b.id === own ? 1 : String(b.date).localeCompare(String(a.date))));
};

export const activityLabel = (activity: Activity): string => `${activity.title}${activity.date ? ` (${String(activity.date).slice(0, 10)})` : ''}`;
