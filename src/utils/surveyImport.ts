import { FormSection, SurveyQuestion } from '../types';

/**
 * Turns the sections of an imported Word or Excel form into survey questions.
 * A survey has four question types, so every evaluation question type is mapped to the closest one;
 * instruction blocks are left out because a survey has its own instructions field.
 */
export const sectionsToSurveyQuestions = (sections: FormSection[], stamp: string = Date.now().toString(36)): SurveyQuestion[] => {
  const out: SurveyQuestion[] = [];
  sections.forEach(section => section.questions.forEach(question => {
    const title = String(question.label || '').trim();
    if (!title || question.type === 'instructions') return;
    const base = { id: `q-${stamp}-${out.length + 1}`, title, required: question.required === true, ...(question.description ? { description: question.description } : {}) };
    const options = (question.options || []).map(option => String(option).trim()).filter(Boolean);
    switch (question.type) {
      case 'rating_scale':
      case 'likert_scale':
      case 'rubric_table':
        out.push({ ...base, type: 'rating_scale' });
        break;
      case 'yes_no':
        out.push({ ...base, type: 'single_choice', options: options.length ? options : ['Yes', 'No'] });
        break;
      case 'single_choice':
      case 'dropdown':
        out.push(options.length >= 2 ? { ...base, type: 'single_choice', options } : { ...base, type: 'text' });
        break;
      case 'multiple_choice':
        out.push(options.length >= 2 ? { ...base, type: 'multiple_choice', options } : { ...base, type: 'text' });
        break;
      default:
        out.push({ ...base, type: 'text' });
    }
  }));
  return out;
};
