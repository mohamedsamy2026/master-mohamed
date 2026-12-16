export const ESSAY_ANSWER_MAX = 4000;
export const EXAM_DRAFT_MAX_BYTES = 384 * 1024;
const encoder = new TextEncoder();

export function examAnswerLimitError(answers) {
  const values = Object.values(answers);
  if (values.some(value => typeof value === "string" &&
    value.length > ESSAY_ANSWER_MAX && [...value].length > ESSAY_ANSWER_MAX)) {
    return "الحد الأقصى للإجابة المقالية 4000 حرف. قلّل الإجابة قبل الحفظ أو التسليم.";
  }
  // PostgreSQL's jsonb representation inserts a space after separators.
  const bytes = encoder.encode(JSON.stringify(answers)).length + Math.max(0, values.length * 2 - 1);
  if (bytes > EXAM_DRAFT_MAX_BYTES) return "حجم المسودة تجاوز الحد المسموح. قلّل الإجابات الطويلة قبل الحفظ أو التسليم.";
  return "";
}
