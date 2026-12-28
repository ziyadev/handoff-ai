import type { Infer } from "convex/values";
import { v } from "convex/values";

// Ask forms: one "Needs your input" ask that carries 1-6 questions (a
// header, the question, a type, optional choices), answered in one go from
// a form docked above the composer (web: components/ask/ask-form.tsx).
// The person's answers come back as one message whose text is clean
// "Q: … A: …" lines, plus the same answers as JSON in the agent's wake.
// Pure helpers only (no ctx): threadModel stores the validators on the
// ask, threadAttention.requestHuman cleans what the agent sent and
// threads.answerAsk checks and formats what the person answered.

export const ASK_QUESTION_TYPES = [
  "single",
  "multi",
  "text",
  "long_text",
  "number",
  "yes_no",
] as const;
export type AskQuestionType = (typeof ASK_QUESTION_TYPES)[number];

/** Questions one form may carry. */
export const ASK_QUESTIONS_MAX = 6;
/** A question's short label ("Budget"), shown on chips and the stepper. */
export const ASK_HEADER_MAX = 24;
export const ASK_FORM_QUESTION_MAX = 200;
/** Choices one question may offer (picked with keys 1-6). */
export const ASK_FORM_CHOICES_MAX = 6;
export const ASK_FORM_CHOICE_MAX = 60;
export const ASK_CHOICE_DESCRIPTION_MAX = 120;
export const ASK_PLACEHOLDER_MAX = 80;
/** A short-text, number or "Other" answer. */
export const ASK_SHORT_ANSWER_MAX = 200;
/** A long-text answer. */
export const ASK_LONG_ANSWER_MAX = 1000;
/** The words a yes/no question is answered with. */
export const YES_NO_VALUES = ["Yes", "No"] as const;

export const askQuestionTypeValidator = v.union(
  v.literal("single"),
  v.literal("multi"),
  v.literal("text"),
  v.literal("long_text"),
  v.literal("number"),
  v.literal("yes_no")
);

export const askChoiceValidator = v.object({
  label: v.string(),
  description: v.optional(v.string()),
});
export type AskChoice = Infer<typeof askChoiceValidator>;

/** One question of a form, as stored on the ask. */
export const askQuestionValidator = v.object({
  /** "q1".."q6": the key its answer comes back under. */
  id: v.string(),
  header: v.string(),
  question: v.string(),
  type: askQuestionTypeValidator,
  /** single / multi only (2-6). */
  choices: v.optional(v.array(askChoiceValidator)),
  placeholder: v.optional(v.string()),
  /** The person may skip it. */
  optional: v.optional(v.boolean()),
});
export type AskQuestion = Infer<typeof askQuestionValidator>;

/** One answer, as stored on the settled ask (and sent by the form). */
export const askAnswerValidator = v.object({
  id: v.string(),
  /** Picked labels / typed text ("Other" text included); empty when skipped. */
  values: v.array(v.string()),
  skipped: v.optional(v.boolean()),
});
export type AskAnswer = Infer<typeof askAnswerValidator>;

/** What an agent sends (request_human's `questions`), before cleaning. */
export interface AskQuestionInput {
  choices?: readonly (AskChoice | string)[];
  header?: string;
  optional?: boolean;
  placeholder?: string;
  question: string;
  type?: AskQuestionType;
}

const SPACES = /\s+/gu;
const QUESTION_END = /[?.!:]+$/u;

const oneLine = (text: string, max: number): string => {
  const line = text.replace(SPACES, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

const cleanFormChoices = (
  raw: readonly (AskChoice | string)[] | undefined
): AskChoice[] => {
  const seen = new Set<string>();
  const out: AskChoice[] = [];
  for (const item of raw ?? []) {
    const choice = typeof item === "string" ? { label: item } : item;
    const label = oneLine(choice.label, ASK_FORM_CHOICE_MAX);
    const key = label.toLowerCase();
    if (!label || seen.has(key)) {
      continue;
    }
    seen.add(key);
    const description = choice.description
      ? oneLine(choice.description, ASK_CHOICE_DESCRIPTION_MAX)
      : "";
    out.push(description ? { label, description } : { label });
    if (out.length >= ASK_FORM_CHOICES_MAX) {
      break;
    }
  }
  return out;
};

/** "What's your budget?" -> "Budget" when the agent gave no header. */
const headerFrom = (question: string): string => {
  const words = question.replace(QUESTION_END, "").split(" ");
  return oneLine(words.slice(0, 3).join(" "), ASK_HEADER_MAX);
};

/** One question's type: choices it can't do without fall back to text. */
const questionType = (
  input: AskQuestionInput,
  choices: readonly AskChoice[]
): AskQuestionType => {
  const type = input.type ?? (choices.length > 0 ? "single" : "text");
  const wantsChoices = type === "single" || type === "multi";
  return wantsChoices && choices.length < 2 ? "text" : type;
};

const cleanQuestion = (input: AskQuestionInput, index: number): AskQuestion => {
  const question = oneLine(input.question, ASK_FORM_QUESTION_MAX);
  if (!question) {
    throw new Error(`question ${index + 1} is empty.`);
  }
  const choices = cleanFormChoices(input.choices);
  const type = questionType(input, choices);
  const header =
    oneLine(input.header ?? "", ASK_HEADER_MAX) || headerFrom(question);
  const placeholder =
    input.placeholder && type !== "yes_no"
      ? oneLine(input.placeholder, ASK_PLACEHOLDER_MAX)
      : "";
  const hasChoices = type === "single" || type === "multi";
  return {
    id: `q${index + 1}`,
    header,
    question,
    type,
    ...(hasChoices ? { choices } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(input.optional ? { optional: true } : {}),
  };
};

/**
 * The agent's questions, cleaned: ids q1.., one-line text clipped to its
 * caps, choices deduped (2-6; a choice question with fewer becomes short
 * text), yes/no and text questions without choices. Throws a message the
 * agent can act on when a question is empty or there are too many.
 */
export const cleanQuestions = (
  raw: readonly AskQuestionInput[]
): AskQuestion[] => {
  if (raw.length === 0 || raw.length > ASK_QUESTIONS_MAX) {
    throw new Error(
      `a form has 1-${ASK_QUESTIONS_MAX} questions; ask only what you truly need.`
    );
  }
  return raw.map((input, index) => cleanQuestion(input, index));
};

const NUMBER = /^-?\d+(?:[.,]\d+)?$/u;

/** One answer checked against its question; an error message, or null. */
const answerError = (
  question: AskQuestion,
  answer: AskAnswer | undefined
): string | null => {
  const label = `"${question.header}"`;
  if (!answer || answer.skipped) {
    return question.optional ? null : `${label} needs an answer.`;
  }
  const values = answer.values.map((value) => value.trim()).filter(Boolean);
  if (values.length === 0) {
    return question.optional ? null : `${label} needs an answer.`;
  }
  return lengthError(question, values) ?? shapeError(question, values);
};

const lengthError = (
  question: AskQuestion,
  values: readonly string[]
): string | null => {
  const longest = Math.max(...values.map((value) => value.length));
  const max =
    question.type === "long_text" ? ASK_LONG_ANSWER_MAX : ASK_SHORT_ANSWER_MAX;
  return longest > max
    ? `"${question.header}": keep the answer under ${max} characters.`
    : null;
};

const shapeError = (
  question: AskQuestion,
  values: readonly string[]
): string | null => {
  const label = `"${question.header}"`;
  switch (question.type) {
    case "single":
    case "text":
    case "long_text":
      return values.length === 1 ? null : `${label} takes one answer.`;
    case "number":
      return values.length === 1 && NUMBER.test(values[0] ?? "")
        ? null
        : `${label} takes a number.`;
    case "yes_no":
      return values.length === 1 &&
        (YES_NO_VALUES as readonly string[]).includes(values[0] ?? "")
        ? null
        : `${label} takes Yes or No.`;
    default:
      return values.length <= ASK_FORM_CHOICES_MAX + 1
        ? null
        : `${label}: too many picks.`;
  }
};

/**
 * The person's answers checked against the form and put in question order
 * (trimmed; a skipped or empty optional question is `skipped`). Throws the
 * first problem in words a person can act on.
 */
export const checkAnswers = (
  questions: readonly AskQuestion[],
  answers: readonly AskAnswer[]
): AskAnswer[] => {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  for (const answer of answers) {
    if (!questions.some((question) => question.id === answer.id)) {
      throw new Error("That answer is for a question this form doesn't ask.");
    }
  }
  return questions.map((question) => {
    const answer = byId.get(question.id);
    const error = answerError(question, answer);
    if (error) {
      throw new Error(error);
    }
    const values = (answer?.values ?? [])
      .map((value) => value.trim())
      .filter(Boolean);
    if (answer?.skipped || values.length === 0) {
      return { id: question.id, values: [], skipped: true };
    }
    return { id: question.id, values };
  });
};

const answerText = (answer: AskAnswer | undefined): string =>
  !answer || answer.skipped || answer.values.length === 0
    ? "(skipped)"
    : answer.values.join(", ");

/** The answers as the person's message: "Q: …\nA: …" pairs. */
export const answersText = (
  questions: readonly AskQuestion[],
  answers: readonly AskAnswer[]
): string => {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  return questions
    .map(
      (question) =>
        `Q: ${question.question}\nA: ${answerText(byId.get(question.id))}`
    )
    .join("\n\n");
};

/** The answers as JSON for the agent (one entry per question, in order). */
export const answersJson = (
  questions: readonly AskQuestion[],
  answers: readonly AskAnswer[]
): string => {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  const entries = questions.map((question) => {
    const answer = byId.get(question.id);
    const skipped = !answer || answer.skipped || answer.values.length === 0;
    let value: string | string[] | null = null;
    if (!skipped) {
      value =
        question.type === "multi" ? answer.values : (answer.values[0] ?? null);
    }
    return {
      id: question.id,
      header: question.header,
      question: question.question,
      answer: value,
      ...(skipped ? { skipped: true } : {}),
    };
  });
  return JSON.stringify({ answers: entries });
};

/** "Shop, Language +1": the form's headers in a few words (inbox, tool notes). */
export const questionHeaders = (questions: readonly AskQuestion[]): string =>
  questions.map((question) => question.header).join(" · ");

/** Same form: same intro is checked apart; here the same questions. */
export const sameQuestions = (
  a: readonly AskQuestion[] | undefined,
  b: readonly AskQuestion[] | undefined
): boolean => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
