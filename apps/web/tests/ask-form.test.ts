import { describe, expect, test } from "bun:test";
import type {
  FormAction,
  FormKey,
  FormQuestion,
  FormState,
} from "../src/lib/ask-form";
import {
  answerSummary,
  canSubmit,
  firstMissing,
  formKey,
  formReducer,
  initialFormState,
  isStepped,
  toAnswers,
} from "../src/lib/ask-form";

// The ask form's state machine and keyboard (lib/ask-form.ts): picking,
// "Other…", typing, skipping, stepping, what's sent, and which keys do what.

const QUESTIONS: FormQuestion[] = [
  { id: "q1", header: "Shop", question: "Shop name and city?", type: "text" },
  {
    id: "q2",
    header: "Language",
    question: "Which language?",
    type: "single",
    choices: [{ label: "English" }, { label: "French" }],
  },
  {
    id: "q3",
    header: "Channels",
    question: "Where?",
    type: "multi",
    choices: [{ label: "Instagram" }, { label: "Facebook" }],
  },
  {
    id: "q4",
    header: "Budget",
    question: "Monthly budget?",
    type: "number",
    optional: true,
  },
  { id: "q5", header: "Logo", question: "Have a logo?", type: "yes_no" },
];

const stepped = isStepped(QUESTIONS);
const run = (actions: FormAction[], start = initialFormState(QUESTIONS)) =>
  actions.reduce<FormState>(
    (state, action) => formReducer(QUESTIONS, stepped, state, action),
    start
  );

const press = (key: string, extra: Partial<FormKey> = {}): FormKey => ({
  command: false,
  inField: false,
  inTextarea: false,
  key,
  shift: false,
  ...extra,
});

describe("ask form state", () => {
  test("short forms show at once; longer or long-text forms step", () => {
    expect(stepped).toBe(true);
    expect(isStepped(QUESTIONS.slice(0, 2))).toBe(false);
    expect(
      isStepped([{ id: "a", header: "A", question: "A?", type: "long_text" }])
    ).toBe(true);
  });

  test("a full pass: type, pick (moves on), toggle, Other, skip, yes/no", () => {
    const state = run([
      { type: "text", text: "  Tech Corner, Lyon " },
      { type: "next" },
      { type: "pick", label: "French" },
      { type: "pick", label: "Instagram" },
      { type: "pick", label: "Facebook" },
      { type: "pick", label: "Facebook" },
      { type: "otherText", text: "TikTok" },
      { type: "next" },
      { type: "skip" },
      { type: "pick", label: "No" },
    ]);
    // A single pick moved on by itself: the multi question took the picks.
    expect(state.index).toBe(4);
    expect(canSubmit(QUESTIONS, state)).toBe(true);
    expect(toAnswers(QUESTIONS, state)).toEqual([
      { id: "q1", values: ["Tech Corner, Lyon"] },
      { id: "q2", values: ["French"] },
      { id: "q3", values: ["Instagram", "TikTok"] },
      { id: "q4", values: [], skipped: true },
      { id: "q5", values: ["No"] },
    ]);
  });

  test("single choice: Other replaces the pick, a pick replaces Other", () => {
    const atLanguage = run([{ type: "goto", index: 1 }]);
    const other = run(
      [
        { type: "pick", label: "English" },
        { type: "goto", index: 1 },
        { type: "otherText", text: "Arabic" },
      ],
      atLanguage
    );
    expect(toAnswers(QUESTIONS, other)[1]).toEqual({
      id: "q2",
      values: ["Arabic"],
    });
    const back = run(
      [
        { type: "goto", index: 1 },
        { type: "pick", label: "French" },
      ],
      other
    );
    expect(toAnswers(QUESTIONS, back)[1]).toEqual({
      id: "q2",
      values: ["French"],
    });
  });

  test("required questions hold submit and say which; skip only skips optional ones", () => {
    const empty = initialFormState(QUESTIONS);
    expect(canSubmit(QUESTIONS, empty)).toBe(false);
    expect(firstMissing(QUESTIONS, empty)?.id).toBe("q1");
    expect(run([{ type: "skip" }]).index).toBe(0);
    const shown = run([
      { type: "goto", index: 3 },
      { type: "showMissing", id: "q2" },
    ]);
    expect(shown).toMatchObject({ index: 1, missing: "q2" });
    // Answering it clears the mark.
    expect(run([{ type: "pick", label: "English" }], shown).missing).toBe(
      undefined
    );
  });

  test("a number question needs a number; Back and goto stay in range", () => {
    const bad = run([
      { type: "goto", index: 3 },
      { type: "text", text: "a lot" },
    ]);
    expect(firstMissing(QUESTIONS, bad)?.id).toBe("q1");
    const filled = run(
      [
        { type: "goto", index: 0 },
        { type: "text", text: "Shop" },
        { type: "goto", index: 1 },
        { type: "pick", label: "English" },
        { type: "goto", index: 2 },
        { type: "pick", label: "Instagram" },
        { type: "goto", index: 4 },
        { type: "pick", label: "Yes" },
      ],
      bad
    );
    expect(firstMissing(QUESTIONS, filled)?.id).toBe("q4");
    expect(run([{ type: "back" }]).index).toBe(0);
    expect(run([{ type: "goto", index: 99 }]).index).toBe(4);
  });

  test("answer summaries", () => {
    expect(answerSummary({ id: "q1", values: ["A", "B"] })).toBe("A, B");
    expect(answerSummary({ id: "q1", values: [], skipped: true })).toBe(
      "Skipped"
    );
    expect(answerSummary(undefined)).toBe("Skipped");
  });
});

describe("ask form keyboard", () => {
  const at = (index: number) => run([{ type: "goto", index }]);

  test("number keys pick a choice; the one after the last is Other…", () => {
    expect(formKey(QUESTIONS, at(1), stepped, press("2"))).toEqual({
      kind: "action",
      action: { type: "pick", label: "French" },
    });
    expect(formKey(QUESTIONS, at(1), stepped, press("3"))).toEqual({
      kind: "focusOther",
    });
    expect(formKey(QUESTIONS, at(1), stepped, press("4"))).toBeNull();
    // Yes / No are 1 and 2; no Other.
    expect(formKey(QUESTIONS, at(4), stepped, press("1"))).toEqual({
      kind: "action",
      action: { type: "pick", label: "Yes" },
    });
    expect(formKey(QUESTIONS, at(4), stepped, press("3"))).toBeNull();
  });

  test("digits type in a text field instead", () => {
    expect(
      formKey(QUESTIONS, at(1), stepped, press("1", { inField: true }))
    ).toBeNull();
  });

  test("Enter goes on, submits on the last; a textarea needs Ctrl/Cmd", () => {
    expect(formKey(QUESTIONS, at(0), stepped, press("Enter"))).toEqual({
      kind: "next",
    });
    expect(formKey(QUESTIONS, at(4), stepped, press("Enter"))).toEqual({
      kind: "submit",
    });
    expect(
      formKey(QUESTIONS, at(0), stepped, press("Enter", { shift: true }))
    ).toBeNull();
    expect(
      formKey(QUESTIONS, at(0), stepped, press("Enter", { inTextarea: true }))
    ).toBeNull();
    expect(
      formKey(
        QUESTIONS,
        at(0),
        stepped,
        press("Enter", { inTextarea: true, command: true })
      )
    ).toEqual({ kind: "next" });
    // All at once: Enter submits from any question.
    const short = QUESTIONS.slice(0, 2);
    expect(
      formKey(short, initialFormState(short), false, press("Enter"))
    ).toEqual({ kind: "submit" });
  });

  test("arrows step outside text fields; → waits for an answer", () => {
    expect(formKey(QUESTIONS, at(2), stepped, press("ArrowLeft"))).toEqual({
      kind: "action",
      action: { type: "back" },
    });
    expect(formKey(QUESTIONS, at(2), stepped, press("ArrowRight"))).toBeNull();
    // The optional budget may be left empty.
    expect(formKey(QUESTIONS, at(3), stepped, press("ArrowRight"))).toEqual({
      kind: "next",
    });
    expect(
      formKey(QUESTIONS, at(2), stepped, press("ArrowLeft", { inField: true }))
    ).toBeNull();
  });
});
