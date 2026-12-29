// The person's "When…" sentence, split into its two parts: the condition
// ("when a PDF lands in Downloads") and, when they said one, what to do
// ("rename and file it"). Pure, shared by the "When…" model
// (routineWhenModel.ts) and routine names (routineModel.ts routineNameOf).

/** The words that open a condition ("when", "every time", "as soon as"…). */
export const LEADING_WHEN =
  /^(?:only\s+)?(?:when(?:ever)?|every\s+time|each\s+time|as\s+soon\s+as|any\s*time|if|once)\s+/iu;
const CONDITION_START =
  /^(?:only\s+)?(?:when(?:ever)?|every|each|as\s+soon\s+as|any\s*time|if|once|on|at|daily|hourly|weekly|monthly)\b/iu;
/** A comma that continues a list ("every Monday, Wednesday at 9"), not a new clause. */
const LIST_CONTINUES =
  /^(?:and\b|or\b|at\b|in\b|on\b|from\b|\d|mon|tue|wed|thu|fri|sat|sun)/iu;
const LATER_WHEN =
  /\s+(?:when(?:ever)?|every\s+time|each\s+time|as\s+soon\s+as)\s+/iu;
const CLAUSE_BREAK = /[,;]|\sthen\s/u;
const CLAUSE_LEAD = /^(?:[,;]|\sthen)\s*/u;
const THEN_LEAD = /^then\s+/iu;
const TRAILING_DOT = /[.!]+$/u;
const SPACES = /\s+/gu;

/** "when a PDF lands in X, rename it" -> condition + instruction. */
export const splitWhen = (
  text: string
): { condition: string; instruction?: string } => {
  const clean = text.replace(SPACES, " ").trim().replace(TRAILING_DOT, "");
  if (CONDITION_START.test(clean)) {
    let from = 0;
    while (from < clean.length) {
      const at = clean.slice(from).search(CLAUSE_BREAK);
      if (at < 0) {
        break;
      }
      const cut = from + at;
      const rest = clean
        .slice(cut)
        .replace(CLAUSE_LEAD, "")
        .replace(THEN_LEAD, "");
      if (rest && !LIST_CONTINUES.test(rest)) {
        return { condition: clean.slice(0, cut).trim(), instruction: rest };
      }
      from = cut + 1;
    }
    return { condition: clean };
  }
  const later = LATER_WHEN.exec(clean);
  if (later && later.index > 0) {
    return {
      condition: clean.slice(later.index).trim(),
      instruction: clean.slice(0, later.index).trim(),
    };
  }
  return { condition: clean };
};
