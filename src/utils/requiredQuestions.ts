/** Rating questions every evaluator must answer on the public form, whatever the form's own "required" switch says. */
export const MANDATORY_RATING_TYPES = ['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'];

export const isMandatoryRating = (question: { type?: string }): boolean => MANDATORY_RATING_TYPES.includes(String(question.type));

export const isAnswerRequired = (question: { type?: string; required?: boolean }): boolean => !!question.required || isMandatoryRating(question);
