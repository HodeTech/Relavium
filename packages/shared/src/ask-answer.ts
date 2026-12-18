// A relay must validate before retiring the question. Keep this rule identical
// to the final ask_user answer check under ADR-0132.
export const OWN_ANSWER_CODE_POINTS = 500;
export const OWN_ANSWER_FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;

export function ownAnswerIssue(text: string): string | undefined {
  if (OWN_ANSWER_FORBIDDEN.test(text))
    return "the person's own text must be one line without control characters";
  if ([...text].length > OWN_ANSWER_CODE_POINTS) return "the person's own text is over its limit";
  if (!text.trim()) return "the person's own text is empty";
  return undefined;
}
