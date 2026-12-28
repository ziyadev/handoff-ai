import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, ReactNode, RefObject } from "react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import type {
  DraftAnswer,
  FormAction,
  FormAnswer,
  FormChoice,
  FormQuestion,
  FormState,
} from "#/lib/ask-form.ts";
import {
  canLeave,
  choicesOf,
  firstMissing,
  formKey,
  formReducer,
  hasOther,
  initialFormState,
  invalidNumber,
  isAnswered,
  isStepped,
  OTHER_LABEL,
  questionCount,
  toAnswers,
} from "#/lib/ask-form.ts";

// An agent's questions as a form (lib/ask-form.ts), Claude-style: docked
// above the composer (`dock`), or in an Inbox / Home dialog (`plain`). One
// question at a time with Back / Next and progress dots, or all at once
// when short. Number keys pick, Enter goes on, "Other…" takes free text,
// optional questions can be skipped. Brand tint as the "Needs your input"
// card (DESIGN.md 5.6, 5.9).

type Dispatch = (action: FormAction) => void;

const EMPTY_DRAFT: DraftAnswer = {
  other: false,
  otherText: "",
  picked: [],
  skipped: false,
  text: "",
};

const TEXT_TYPES = new Set(["text", "long_text", "number"]);

const isTextTarget = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

// ---- One choice ---------------------------------------------------------------------

const ChoiceRow = ({
  choice,
  index,
  multi,
  onPick,
  selected,
}: {
  choice: FormChoice;
  index: number;
  multi: boolean;
  onPick: (label: string) => void;
  selected: boolean;
}) => {
  const pick = useCallback(() => onPick(choice.label), [choice.label, onPick]);
  return (
    <button
      aria-pressed={selected}
      className={cn(
        "group/choice flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
        selected
          ? "border-brand-line bg-brand-soft"
          : "bg-background hover:border-border-strong hover:bg-surface-2"
      )}
      data-slot="ask-choice"
      onClick={pick}
      type="button"
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-px grid size-[18px] shrink-0 place-items-center rounded-xs border font-mono text-[11px] tabular-nums",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border-strong text-fg-3"
        )}
      >
        {selected && multi ? (
          <Icon className="size-3" icon={Tick02Icon} />
        ) : (
          index + 1
        )}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm leading-snug font-medium">{choice.label}</span>
        {choice.description ? (
          <span className="text-fg-3 text-xs leading-snug">
            {choice.description}
          </span>
        ) : null}
      </span>
    </button>
  );
};

// ---- "Other…" -----------------------------------------------------------------------

const OtherRow = ({
  dispatch,
  draft,
  index,
  inputRef,
  multi,
}: {
  dispatch: Dispatch;
  draft: DraftAnswer;
  index: number;
  inputRef: RefObject<HTMLInputElement | null>;
  multi: boolean;
}) => {
  const open = useCallback(() => {
    dispatch({ type: "toggleOther" });
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [dispatch, inputRef]);
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      dispatch({ type: "otherText", text: event.target.value }),
    [dispatch]
  );
  if (!draft.other) {
    return (
      <button
        className="hover:bg-surface-2 text-fg-2 flex w-full items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2 text-left text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={open}
        type="button"
      >
        <span
          aria-hidden="true"
          className="border-border-strong text-fg-3 grid size-[18px] shrink-0 place-items-center rounded-xs border font-mono text-[11px]"
        >
          {index + 1}
        </span>
        {OTHER_LABEL}
      </button>
    );
  }
  return (
    <div className="border-brand-line bg-brand-soft flex items-center gap-2.5 rounded-lg border py-1 pr-1 pl-2.5">
      <span
        aria-hidden="true"
        className="border-primary bg-primary text-primary-foreground grid size-[18px] shrink-0 place-items-center rounded-xs border font-mono text-[11px]"
      >
        {multi ? <Icon className="size-3" icon={Tick02Icon} /> : index + 1}
      </span>
      <Input
        aria-label="Your own answer"
        className="h-7 flex-1 text-sm"
        maxLength={200}
        onChange={change}
        placeholder="Type your own answer…"
        ref={inputRef}
        value={draft.otherText}
      />
    </div>
  );
};

// ---- One question -------------------------------------------------------------------

const TextAnswer = ({
  dispatch,
  draft,
  question,
  textRef,
}: {
  dispatch: Dispatch;
  draft: DraftAnswer;
  question: FormQuestion;
  textRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
}) => {
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      dispatch({ type: "text", text: event.target.value }),
    [dispatch]
  );
  const badNumber = invalidNumber(question, draft);
  if (question.type === "long_text") {
    return (
      <textarea
        aria-label={question.question}
        className="border-input bg-background placeholder:text-fg-3 focus-visible:border-ring min-h-[88px] w-full resize-y rounded-md border px-2.5 py-2 text-base leading-normal outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
        maxLength={1000}
        onChange={change}
        placeholder={question.placeholder ?? "Type your answer…"}
        ref={textRef as RefObject<HTMLTextAreaElement | null>}
        value={draft.text}
      />
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-invalid={badNumber || undefined}
        aria-label={question.question}
        className="h-8.5"
        inputMode={question.type === "number" ? "decimal" : undefined}
        maxLength={200}
        onChange={change}
        placeholder={
          question.placeholder ??
          (question.type === "number" ? "A number" : "Type your answer…")
        }
        ref={textRef as RefObject<HTMLInputElement | null>}
        value={draft.text}
      />
      {badNumber ? (
        <p className="text-red text-xs">Type a number, like 250.</p>
      ) : null}
    </div>
  );
};

interface QuestionFieldProps {
  dispatch: Dispatch;
  draft: DraftAnswer;
  missing: boolean;
  otherRef: RefObject<HTMLInputElement | null>;
  question: FormQuestion;
  textRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
}

const QuestionField = ({
  dispatch,
  draft,
  missing,
  otherRef,
  question,
  textRef,
}: QuestionFieldProps) => {
  const labelId = useId();
  const pick = useCallback(
    (label: string) => dispatch({ type: "pick", label }),
    [dispatch]
  );
  const choices = choicesOf(question);
  const multi = question.type === "multi";
  let answer: ReactNode;
  if (TEXT_TYPES.has(question.type)) {
    answer = (
      <TextAnswer
        dispatch={dispatch}
        draft={draft}
        question={question}
        textRef={textRef}
      />
    );
  } else {
    answer = (
      <div
        className={cn(
          "grid gap-1.5",
          question.type === "yes_no" ? "grid-cols-2" : "grid-cols-1"
        )}
      >
        {choices.map((choice, index) => (
          <ChoiceRow
            choice={choice}
            index={index}
            key={choice.label}
            multi={multi}
            onPick={pick}
            selected={draft.picked.includes(choice.label)}
          />
        ))}
        {hasOther(question) ? (
          <OtherRow
            dispatch={dispatch}
            draft={draft}
            index={choices.length}
            inputRef={otherRef}
            multi={multi}
          />
        ) : null}
      </div>
    );
  }
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      data-question={question.id}
    >
      <div className="flex flex-col gap-0.5">
        <p className="text-fg-3 text-2xs flex items-center gap-1.5 font-semibold tracking-[0.06em] uppercase">
          {question.header}
          {question.optional ? (
            <span className="font-normal tracking-normal normal-case">
              · optional
            </span>
          ) : null}
          {multi ? (
            <span className="font-normal tracking-normal normal-case">
              · pick any
            </span>
          ) : null}
        </p>
        <legend
          className="text-base leading-snug font-medium [overflow-wrap:anywhere]"
          id={labelId}
        >
          {question.question}
        </legend>
      </div>
      {answer}
      {missing ? (
        <p className="text-red text-xs" role="alert">
          Answer this one to send{question.optional ? "" : " (it's needed)"}.
        </p>
      ) : null}
    </fieldset>
  );
};

// ---- Progress -----------------------------------------------------------------------

const ProgressDot = ({
  at,
  current,
  dispatch,
  done,
  question,
}: {
  at: number;
  current: boolean;
  dispatch: Dispatch;
  done: boolean;
  question: FormQuestion;
}) => {
  const go = useCallback(
    () => dispatch({ type: "goto", index: at }),
    [at, dispatch]
  );
  let tone = "bg-border-strong w-1.5";
  if (current) {
    tone = "bg-brand w-4";
  } else if (done) {
    tone = "bg-fg-2 w-1.5";
  }
  return (
    <li>
      <button
        aria-current={current ? "step" : undefined}
        aria-label={`${question.header}${done ? " (answered)" : ""}`}
        className="grid h-4 place-items-center rounded-full px-0.5 outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={go}
        title={question.header}
        type="button"
      >
        <span
          className={cn(
            "block h-1.5 rounded-full transition-[width,background-color] duration-200",
            tone
          )}
        />
      </button>
    </li>
  );
};

const ProgressDots = ({
  answers,
  dispatch,
  index,
  questions,
}: {
  answers: FormState["answers"];
  dispatch: Dispatch;
  index: number;
  questions: readonly FormQuestion[];
}) => (
  <ol aria-label="Questions" className="flex items-center gap-1">
    {questions.map((question, at) => {
      const draft = answers[question.id] ?? EMPTY_DRAFT;
      return (
        <ProgressDot
          at={at}
          current={at === index}
          dispatch={dispatch}
          done={isAnswered(question, draft) || draft.skipped}
          key={question.id}
          question={question}
        />
      );
    })}
  </ol>
);

// ---- The form's state and keys --------------------------------------------------------

export interface AskFormProps {
  /** Who asks ("Handoff"). */
  authorName: string;
  /** The ask's own words, shown over the questions. */
  intro?: string;
  /** Sends the answers; true once they went through. */
  onSubmit: (answers: FormAnswer[]) => Promise<boolean>;
  questions: readonly FormQuestion[];
  /** Docked above a composer (floating card, can fold) or plain (a dialog). */
  variant: "dock" | "plain";
}

interface FormRefs {
  other: RefObject<HTMLInputElement | null>;
  root: RefObject<HTMLElement | null>;
  text: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
}

/** Focus follows the step: a text question's field, else the form. */
const useFocusStep = (
  index: number,
  question: FormQuestion | undefined,
  refs: FormRefs,
  stepped: boolean
) => {
  const shown = useRef(index);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the step changes.
  useEffect(() => {
    if (shown.current === index) {
      return;
    }
    shown.current = index;
    if (!stepped) {
      return;
    }
    if (question && TEXT_TYPES.has(question.type)) {
      refs.text.current?.focus();
      return;
    }
    refs.root.current?.focus();
  }, [index]);
};

/** The form's state, Next / Send, and its keyboard (lib/ask-form.ts formKey). */
const useAskForm = (
  questions: readonly FormQuestion[],
  onSubmit: AskFormProps["onSubmit"],
  refs: FormRefs
) => {
  const stepped = isStepped(questions);
  const reducer = useCallback(
    (current: FormState, action: FormAction) =>
      formReducer(questions, stepped, current, action),
    [questions, stepped]
  );
  const [state, dispatch] = useReducer(reducer, questions, initialFormState);
  const [sending, setSending] = useState(false);
  const question = questions[state.index];
  const last = !stepped || state.index >= questions.length - 1;
  useFocusStep(state.index, question, refs, stepped);

  const submit = useCallback(async () => {
    if (sending) {
      return;
    }
    const missing = firstMissing(questions, state);
    if (missing) {
      dispatch({ type: "showMissing", id: missing.id });
      return;
    }
    setSending(true);
    const sent = await onSubmit(toAnswers(questions, state));
    if (!sent) {
      setSending(false);
    }
  }, [onSubmit, questions, sending, state]);

  const next = useCallback(() => {
    if (!question) {
      return;
    }
    if (!canLeave(question, state.answers[question.id] ?? EMPTY_DRAFT)) {
      dispatch({ type: "showMissing", id: question.id });
      return;
    }
    dispatch({ type: "showMissing", id: undefined });
    dispatch({ type: "next" });
  }, [question, state.answers]);

  const goOn = useCallback(() => {
    if (last) {
      submit().catch(() => undefined);
      return;
    }
    next();
  }, [last, next, submit]);

  const openOther = useCallback(() => {
    const draft = question ? state.answers[question.id] : undefined;
    if (!draft?.other) {
      dispatch({ type: "toggleOther" });
    }
    requestAnimationFrame(() => refs.other.current?.focus());
  }, [question, refs.other, state.answers]);

  const onKey = useCallback(
    (event: globalThis.KeyboardEvent) => {
      // Esc stays the page's (a dialog closes on it).
      if (event.key === "Escape") {
        return;
      }
      const { target } = event;
      const result = formKey(questions, state, stepped, {
        command: event.metaKey || event.ctrlKey,
        inField: isTextTarget(target),
        inTextarea: target instanceof HTMLTextAreaElement,
        key: event.key,
        shift: event.shiftKey,
      });
      // Typing in the form never reaches the page's single-key shortcuts.
      event.stopPropagation();
      if (!result) {
        return;
      }
      event.preventDefault();
      if (result.kind === "action") {
        dispatch(result.action);
        return;
      }
      if (result.kind === "focusOther") {
        openOther();
        return;
      }
      goOn();
    },
    [goOn, openOther, questions, state, stepped]
  );

  // A native listener on the form: keys work anywhere inside it.
  useEffect(() => {
    const root = refs.root.current;
    root?.addEventListener("keydown", onKey);
    return () => root?.removeEventListener("keydown", onKey);
  }, [onKey, refs.root]);

  return { dispatch, goOn, last, question, sending, state, stepped };
};

// ---- Header and footer -------------------------------------------------------------

const FormHeader = ({
  authorName,
  dispatch,
  dock,
  folded,
  onFold,
  questions,
  state,
  stepped,
}: {
  authorName: string;
  dispatch: Dispatch;
  dock: boolean;
  folded: boolean;
  onFold: () => void;
  questions: readonly FormQuestion[];
  state: FormState;
  stepped: boolean;
}) => (
  <header
    className={cn(
      "flex items-center gap-2",
      dock ? "px-3.5 pt-2.5" : "pb-1",
      dock && folded && "pb-2.5"
    )}
  >
    <p className="text-brand text-2xs flex min-w-0 items-center gap-1.5 font-semibold tracking-[0.06em] uppercase">
      <span
        aria-hidden="true"
        className="bg-brand size-1.5 shrink-0 rounded-full"
      />
      <span className="shrink-0">Needs your input</span>
      <span className="text-fg-3 truncate font-normal tracking-normal normal-case">
        · {authorName} asks {questionCount(questions.length)}
      </span>
    </p>
    <div className="ml-auto flex shrink-0 items-center gap-2">
      {stepped && !folded ? (
        <>
          <ProgressDots
            answers={state.answers}
            dispatch={dispatch}
            index={state.index}
            questions={questions}
          />
          <span className="text-fg-3 text-xs tabular-nums">
            {state.index + 1} of {questions.length}
          </span>
        </>
      ) : null}
      {dock ? (
        <Button
          aria-expanded={!folded}
          aria-label={folded ? "Show the questions" : "Fold the questions"}
          onClick={onFold}
          size="icon-xs"
          variant="ghost"
        >
          <Icon icon={folded ? ArrowUp01Icon : ArrowDown01Icon} />
        </Button>
      ) : null}
    </div>
  </header>
);

const keyHintOf = (question: FormQuestion | undefined): string | null => {
  if (!question || TEXT_TYPES.has(question.type)) {
    return null;
  }
  const count = choicesOf(question).length + (hasOther(question) ? 1 : 0);
  return count > 0 ? `1–${count}` : null;
};

const FormFooter = ({
  dispatch,
  dock,
  last,
  onGoOn,
  question,
  sending,
  showBack,
  stepped,
}: {
  dispatch: Dispatch;
  dock: boolean;
  last: boolean;
  onGoOn: () => void;
  question: FormQuestion | undefined;
  sending: boolean;
  showBack: boolean;
  stepped: boolean;
}) => {
  const back = useCallback(() => dispatch({ type: "back" }), [dispatch]);
  const skip = useCallback(() => dispatch({ type: "skip" }), [dispatch]);
  const keyHint = keyHintOf(question);
  return (
    <footer
      className={cn(
        "flex items-center gap-1.5",
        dock ? "px-3.5 pt-2 pb-3" : "pt-4"
      )}
    >
      {showBack ? (
        <Button disabled={sending} onClick={back} size="sm" variant="ghost">
          Back
        </Button>
      ) : null}
      <p className="text-fg-3 hidden min-w-0 items-center gap-1 truncate text-xs sm:flex">
        {keyHint ? (
          <>
            <Kbd>{keyHint}</Kbd> pick ·
          </>
        ) : null}
        <Kbd>↵</Kbd> {last ? "send" : "next"}
      </p>
      <div className="ml-auto flex items-center gap-1.5">
        {stepped && question?.optional ? (
          <Button disabled={sending} onClick={skip} size="sm" variant="ghost">
            Skip
          </Button>
        ) : null}
        <Button
          disabled={sending}
          onClick={onGoOn}
          size="sm"
          variant={last ? "default" : "secondary"}
        >
          {last ? "Send answers" : "Next"}
          {sending ? "…" : null}
        </Button>
      </div>
    </footer>
  );
};

/** Each question's field, all at once or the one on screen. */
const FormQuestions = ({
  dispatch,
  dock,
  otherRef,
  questions,
  state,
  stepped,
  textRef,
}: {
  dispatch: Dispatch;
  dock: boolean;
  otherRef: FormRefs["other"];
  questions: readonly FormQuestion[];
  state: FormState;
  stepped: boolean;
  textRef: FormRefs["text"];
}) => {
  const current = questions[state.index];
  const visible = stepped && current ? [current] : questions;
  return (
    <div
      className={cn(
        "flex max-h-[min(52vh,460px)] flex-col gap-4 overflow-y-auto",
        dock ? "px-3.5 pt-2.5 pb-1" : "pt-3",
        stepped && "animate-in fade-in-0 duration-150"
      )}
      key={stepped ? state.index : "all"}
    >
      {visible.map((item, at) => (
        <FieldAt
          at={stepped ? state.index : at}
          dispatch={dispatch}
          draft={state.answers[item.id] ?? EMPTY_DRAFT}
          key={item.id}
          missing={state.missing === item.id}
          otherRef={otherRef}
          question={item}
          stepped={stepped}
          textRef={textRef}
        />
      ))}
    </div>
  );
};

/** A field whose actions act on its own question (all-at-once forms). */
const FieldAt = ({
  at,
  dispatch,
  stepped,
  ...props
}: Omit<QuestionFieldProps, "dispatch"> & {
  at: number;
  dispatch: Dispatch;
  stepped: boolean;
}) => {
  const own = useCallback(
    (action: FormAction) => {
      if (!stepped) {
        dispatch({ type: "goto", index: at });
      }
      dispatch(action);
    },
    [at, dispatch, stepped]
  );
  return <QuestionField dispatch={own} {...props} />;
};

// ---- The form -----------------------------------------------------------------------

/** The form itself: header, the question(s), Back / Skip / Next. */
export const AskForm = ({
  authorName,
  intro,
  onSubmit,
  questions,
  variant,
}: AskFormProps) => {
  const rootRef = useRef<HTMLElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const refs = useMemo(
    () => ({ other: otherRef, root: rootRef, text: textRef }),
    []
  );
  const form = useAskForm(questions, onSubmit, refs);
  const [folded, setFolded] = useState(false);
  const fold = useCallback(() => setFolded((value) => !value), []);
  const dock = variant === "dock";

  // A dialog takes focus at once: the first question's field when it is a
  // text one, else the form (so number keys pick its choices).
  const firstIsText = TEXT_TYPES.has(questions[0]?.type ?? "single");
  useEffect(() => {
    if (dock) {
      return;
    }
    requestAnimationFrame(() => {
      const field = firstIsText
        ? rootRef.current?.querySelector<HTMLElement>("input, textarea")
        : null;
      (field ?? rootRef.current)?.focus();
    });
  }, [dock, firstIsText]);

  const showIntro = Boolean(intro) && (!form.stepped || form.state.index === 0);
  return (
    <section
      aria-label={`${authorName} asks ${questionCount(questions.length)}`}
      className={cn(
        "flex flex-col outline-none",
        dock &&
          "border-brand-line bg-popover shadow-pop animate-in fade-in-0 slide-in-from-bottom-2 mb-2 rounded-2xl border duration-200"
      )}
      data-ask-form=""
      ref={rootRef}
      tabIndex={-1}
    >
      <FormHeader
        authorName={authorName}
        dispatch={form.dispatch}
        dock={dock}
        folded={folded}
        onFold={fold}
        questions={questions}
        state={form.state}
        stepped={form.stepped}
      />
      {folded ? null : (
        <>
          {showIntro ? (
            <p
              className={cn(
                "text-fg-2 text-sm leading-snug [overflow-wrap:anywhere]",
                dock && "px-3.5 pt-1"
              )}
            >
              {intro}
            </p>
          ) : null}
          <FormQuestions
            dispatch={form.dispatch}
            dock={dock}
            otherRef={otherRef}
            questions={questions}
            state={form.state}
            stepped={form.stepped}
            textRef={textRef}
          />
          <FormFooter
            dispatch={form.dispatch}
            dock={dock}
            last={form.last}
            onGoOn={form.goOn}
            question={form.question}
            sending={form.sending}
            showBack={form.stepped && form.state.index > 0}
            stepped={form.stepped}
          />
        </>
      )}
    </section>
  );
};
