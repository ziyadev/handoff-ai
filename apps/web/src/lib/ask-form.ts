// An agent's ask form (backend askFormModel.ts): 1-6 questions answered in
// one go from the form docked above the composer, an Inbox row's dialog or
// Home's "Needs you" (components/ask/ask-form.tsx). This is the form's
// state machine and keyboard map, kept free of React so it is tested alone
// (tests/ask-form.test.ts).

export type FormQuestionType =
  | "long_text"
  | "multi"
  | "number"
  | "single"
  | "text"
  | "yes_no";

export interface FormChoice {
  description?: string;
  label: string;
}

export interface FormQuestion {
  choices?: FormChoice[];
  header: string;
  id: string;
  optional?: boolean;
  placeholder?: string;
  question: string;
  type: FormQuestionType;
}

/** What goes back to the backend (askForms.answerAsk). */
export interface FormAnswer {
  id: string;
  skipped?: boolean;
  values: string[];
}

/** One question's answer while it is being written. */
export interface DraftAnswer {
  /** "Other…" is picked (single: instead of a choice; multi: as well). */
  other: boolean;
  /** The "Other…" text. */
  otherText: string;
  /** Picked choice labels (single / multi / yes_no). */
  picked: string[];
  /** Skipped on purpose (optional questions only). */
  skipped: boolean;
  /** Typed text (text / long_text / number). */
  text: string;
}

export interface FormState {
  answers: Record<string, DraftAnswer>;
  /** The question on screen (stepped forms). */
  index: number;
  /** Submit was tried with a required question unanswered: show where. */
  missing?: string;
}

export type FormAction =
  | { type: "back" }
  | { type: "goto"; index: number }
  | { type: "next" }
  | { type: "otherText"; text: string }
  | { type: "pick"; label: string }
  | { type: "showMissing"; id: string | undefined }
  | { type: "skip" }
  | { type: "text"; text: string }
  | { type: "toggleOther" };

export const YES_NO_CHOICES: readonly FormChoice[] = [
  { label: "Yes" },
  { label: "No" },
];

export const OTHER_LABEL = "Other…";

const NUMBER = /^-?\d+(?:[.,]\d+)?$/u;

/** Questions shown all at once: two or fewer and none needing long text. */
const ALL_AT_ONCE_MAX = 2;

const emptyDraft = (): DraftAnswer => ({
  other: false,
  otherText: "",
  picked: [],
  skipped: false,
  text: "",
});

export const initialFormState = (
  questions: readonly FormQuestion[]
): FormState => ({
  answers: Object.fromEntries(
    questions.map((question) => [question.id, emptyDraft()])
  ),
  index: 0,
});

/** One question at a time with Next / Back, or all at once when short. */
export const isStepped = (questions: readonly FormQuestion[]): boolean =>
  questions.length > ALL_AT_ONCE_MAX ||
  questions.some((question) => question.type === "long_text");

/** The choices a question offers: its own, or Yes / No. */
export const choicesOf = (question: FormQuestion): readonly FormChoice[] => {
  if (question.type === "yes_no") {
    return YES_NO_CHOICES;
  }
  return question.choices ?? [];
};

/** Whether "Other…" is offered (choice questions). */
export const hasOther = (question: FormQuestion): boolean =>
  question.type === "single" || question.type === "multi";

const draftOf = (state: FormState, id: string): DraftAnswer =>
  state.answers[id] ?? emptyDraft();

/** The answer as values, trimmed ("Other…" text included). */
export const answerValues = (
  question: FormQuestion,
  draft: DraftAnswer
): string[] => {
  if (
    question.type === "text" ||
    question.type === "long_text" ||
    question.type === "number"
  ) {
    const text = draft.text.trim();
    return text ? [text] : [];
  }
  const other = draft.other ? draft.otherText.trim() : "";
  return [...draft.picked, ...(other ? [other] : [])];
};

/** A number question's text that isn't a number. */
export const invalidNumber = (
  question: FormQuestion,
  draft: DraftAnswer
): boolean =>
  question.type === "number" &&
  draft.text.trim() !== "" &&
  !NUMBER.test(draft.text.trim());

export const isAnswered = (
  question: FormQuestion,
  draft: DraftAnswer
): boolean =>
  answerValues(question, draft).length > 0 && !invalidNumber(question, draft);

/** Next can go on: answered, or skippable and left empty (it is skipped). */
export const canLeave = (question: FormQuestion, draft: DraftAnswer): boolean =>
  !invalidNumber(question, draft) &&
  (isAnswered(question, draft) || Boolean(question.optional));

/** The first required question still unanswered (submit is held). */
export const firstMissing = (
  questions: readonly FormQuestion[],
  state: FormState
): FormQuestion | undefined =>
  questions.find(
    (question) => !canLeave(question, draftOf(state, question.id))
  );

export const canSubmit = (
  questions: readonly FormQuestion[],
  state: FormState
): boolean => firstMissing(questions, state) === undefined;

/** The answers to send, in question order. */
export const toAnswers = (
  questions: readonly FormQuestion[],
  state: FormState
): FormAnswer[] =>
  questions.map((question) => {
    const draft = draftOf(state, question.id);
    const values = draft.skipped ? [] : answerValues(question, draft);
    return values.length > 0
      ? { id: question.id, values }
      : { id: question.id, values: [], skipped: true };
  });

const patchDraft = (
  state: FormState,
  id: string,
  patch: Partial<DraftAnswer>
): FormState => ({
  ...state,
  answers: { ...state.answers, [id]: { ...draftOf(state, id), ...patch } },
  missing: state.missing === id ? undefined : state.missing,
});

const clampIndex = (index: number, count: number): number =>
  Math.min(Math.max(index, 0), Math.max(count - 1, 0));

const pickLabel = (
  state: FormState,
  question: FormQuestion,
  label: string,
  stepped: boolean,
  count: number
): FormState => {
  const draft = draftOf(state, question.id);
  if (question.type === "multi") {
    const picked = draft.picked.includes(label)
      ? draft.picked.filter((item) => item !== label)
      : [...draft.picked, label];
    return patchDraft(state, question.id, { picked, skipped: false });
  }
  const next = patchDraft(state, question.id, {
    picked: [label],
    other: false,
    skipped: false,
  });
  // One pick answers it: a stepped form moves on (not past the last one).
  return stepped && state.index < count - 1
    ? { ...next, index: state.index + 1 }
    : next;
};

/**
 * The form's reducer. `questions` and `stepped` come from the ask; actions
 * act on the question on screen (`index`), or `goto` another.
 */
export const formReducer = (
  questions: readonly FormQuestion[],
  stepped: boolean,
  state: FormState,
  action: FormAction
): FormState => {
  const count = questions.length;
  const question = questions[state.index];
  switch (action.type) {
    case "goto":
      return { ...state, index: clampIndex(action.index, count) };
    case "back":
      return { ...state, index: clampIndex(state.index - 1, count) };
    case "next":
      return { ...state, index: clampIndex(state.index + 1, count) };
    case "showMissing": {
      if (action.id === undefined) {
        return { ...state, missing: undefined };
      }
      const index = questions.findIndex((item) => item.id === action.id);
      return {
        ...state,
        missing: action.id,
        index: stepped && index >= 0 ? index : state.index,
      };
    }
    default:
      break;
  }
  if (!question) {
    return state;
  }
  switch (action.type) {
    case "pick":
      return pickLabel(state, question, action.label, stepped, count);
    case "toggleOther": {
      const draft = draftOf(state, question.id);
      const other = !draft.other;
      return patchDraft(state, question.id, {
        other,
        skipped: false,
        ...(question.type === "single" && other ? { picked: [] } : {}),
      });
    }
    case "otherText":
      return patchDraft(state, question.id, {
        other: true,
        otherText: action.text,
        skipped: false,
        ...(question.type === "single" ? { picked: [] } : {}),
      });
    case "text":
      return patchDraft(state, question.id, {
        text: action.text,
        skipped: false,
      });
    case "skip": {
      if (!question.optional) {
        return state;
      }
      const skipped = patchDraft(state, question.id, {
        ...emptyDraft(),
        skipped: true,
      });
      return { ...skipped, index: clampIndex(state.index + 1, count) };
    }
    default:
      return state;
  }
};

/** What a key press does in the form; null leaves it to the browser. */
export type FormKeyResult =
  | { kind: "action"; action: FormAction }
  | { kind: "focusOther" }
  | { kind: "next" }
  | { kind: "submit" }
  | null;

export interface FormKey {
  /** Ctrl or Cmd held. */
  command: boolean;
  /** Focus is in a text field (typing stays there). */
  inField: boolean;
  /** Focus is in a multi-line text field (Enter adds a line). */
  inTextarea: boolean;
  key: string;
  shift: boolean;
}

const DIGIT = /^[1-9]$/u;

/** 1-9: the choice with that number, or "Other…" right after the last. */
const digitKey = (question: FormQuestion, key: string): FormKeyResult => {
  if (!DIGIT.test(key)) {
    return null;
  }
  const choices = choicesOf(question);
  const index = Number(key) - 1;
  const choice = choices[index];
  if (choice) {
    return { kind: "action", action: { type: "pick", label: choice.label } };
  }
  if (hasOther(question) && index === choices.length) {
    return { kind: "focusOther" };
  }
  return null;
};

/**
 * The form's keyboard: 1-9 pick a choice (the one after the last is
 * "Other…"), Enter goes on (or submits on the last question), Ctrl/Cmd+Enter
 * always does, ← / → step when focus isn't in a text field. In a text field
 * digits type; in a multi-line one Enter adds a line.
 */
export const formKey = (
  questions: readonly FormQuestion[],
  state: FormState,
  stepped: boolean,
  press: FormKey
): FormKeyResult => {
  const question = questions[state.index];
  if (!question) {
    return null;
  }
  const last = !stepped || state.index >= questions.length - 1;
  const goOn: FormKeyResult = last ? { kind: "submit" } : { kind: "next" };
  if (press.key === "Enter") {
    if (press.shift) {
      return null;
    }
    if (press.inTextarea && !press.command) {
      return null;
    }
    return goOn;
  }
  if (press.inField || press.command) {
    return null;
  }
  if (stepped && press.key === "ArrowLeft") {
    return { kind: "action", action: { type: "back" } };
  }
  if (stepped && press.key === "ArrowRight") {
    return canLeave(question, draftOf(state, question.id)) ? goOn : null;
  }
  return digitKey(question, press.key);
};

/** "French" / "Instagram, WhatsApp" / "Skipped": an answer in a few words. */
export const answerSummary = (answer: FormAnswer | undefined): string =>
  !answer || answer.skipped || answer.values.length === 0
    ? "Skipped"
    : answer.values.join(", ");

/** "3 questions" */
export const questionCount = (count: number): string =>
  count === 1 ? "1 question" : `${count} questions`;
