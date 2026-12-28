import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Markdown } from "#/components/markdown.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { AskOutcomeKind } from "#/lib/ask.ts";
import { askedFor, askOutcome } from "#/lib/ask.ts";
import type { FormAnswer, FormQuestion } from "#/lib/ask-form.ts";
import { answerSummary, questionCount } from "#/lib/ask-form.ts";
import type { MessageAsk, Participant } from "#/lib/thread-types.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

type ById = Map<string, Participant>;

const OUTCOME_ICON: Record<AskOutcomeKind, AppIcon> = {
  answered: CheckmarkCircle02Icon,
  superseded: RefreshIcon,
  closed: Cancel01Icon,
};

/** Posts a quick reply as the viewer's message (answers the ask). */
const useQuickReply = (threadId: Id<"threads"> | undefined) => {
  const send = useMutation(api.threads.sendMessage);
  const [sending, setSending] = useState<string | null>(null);
  const reply = useCallback(
    async (choice: string) => {
      if (!threadId || sending) {
        return;
      }
      setSending(choice);
      try {
        await send({ threadId, body: choice });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't send your answer."));
      } finally {
        setSending(null);
      }
    },
    [send, sending, threadId]
  );
  return { reply, sending };
};

/** One quick reply. */
const ChoiceButton = ({
  choice,
  disabled,
  onReply,
  sending,
}: {
  choice: string;
  disabled: boolean;
  onReply: (choice: string) => Promise<void>;
  sending: boolean;
}) => {
  const onClick = useCallback(() => onReply(choice), [choice, onReply]);
  return (
    <Button
      disabled={disabled}
      onClick={onClick}
      size="sm"
      variant={sending ? "default" : "secondary"}
    >
      {choice}
    </Button>
  );
};

const QUESTION_TEXT = "text-base leading-[1.55] [overflow-wrap:anywhere]";

/** A settled form's answers: each question's header and what was said. */
const FormAnswers = ({
  answers,
  questions,
}: {
  answers: readonly FormAnswer[];
  questions: readonly FormQuestion[];
}) => {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  return (
    <dl className="bg-surface-2 mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg px-3 py-2.5 text-sm">
      {questions.map((question) => {
        const answer = byId.get(question.id);
        const skipped = !answer || answer.skipped || answer.values.length === 0;
        return (
          <div className="contents" key={question.id}>
            <dt className="text-fg-3 truncate" title={question.question}>
              {question.header}
            </dt>
            <dd
              className={cn(
                "[overflow-wrap:anywhere]",
                skipped ? "text-fg-3 italic" : "font-medium"
              )}
            >
              {answerSummary(answer)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
};

/**
 * A form in the thread: while open, a compact card naming its questions
 * (they are answered in the form docked above the composer); once answered,
 * the intro and a summary of the answers.
 */
const FormCard = ({
  ask,
  body,
  byId,
  questions,
}: {
  ask: MessageAsk;
  body: string;
  byId: ById;
  questions: readonly FormQuestion[];
}) => {
  const settled = askOutcome(ask, byId);
  if (settled) {
    const answered = settled.kind === "answered" && ask.answers;
    return (
      <div data-ask-card="settled">
        <Markdown className={cn(QUESTION_TEXT, "text-fg-2")} text={body} />
        {answered ? (
          <FormAnswers answers={ask.answers ?? []} questions={questions} />
        ) : null}
        <p className="text-fg-3 mt-1.5 flex items-center gap-1.5 text-xs">
          <Icon
            aria-hidden="true"
            className="size-3.5 shrink-0"
            icon={OUTCOME_ICON[settled.kind]}
          />
          <span className="min-w-0 truncate">
            {answered ? formAnsweredLine(ask, byId) : settled.text}
          </span>
        </p>
      </div>
    );
  }
  const asked = askedFor(ask, byId);
  return (
    <section
      aria-label="Needs your input"
      className="border-brand-line mt-1 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_4%,transparent)] px-3.5 py-3"
      data-ask-card="open"
    >
      <p className="text-brand text-2xs mb-1 flex items-center gap-1.5 font-semibold tracking-[0.06em] uppercase">
        <span aria-hidden="true" className="bg-brand size-1.5 rounded-full" />
        Needs your input
        <span className="text-fg-3 font-normal tracking-normal normal-case">
          · {questionCount(questions.length)}
          {asked ? ` ${asked}` : ""}
        </span>
      </p>
      <Markdown className={cn(QUESTION_TEXT, "font-medium")} text={body} />
      <ol className="mt-2 flex flex-wrap items-center gap-1.5">
        {questions.map((question, index) => (
          <li
            className="bg-background text-fg-2 rounded-pill inline-flex h-5 items-center gap-1 border px-[7px] text-xs"
            key={question.id}
            title={question.question}
          >
            <span className="text-fg-4 tabular-nums">{index + 1}</span>
            {question.header}
          </li>
        ))}
      </ol>
      <p className="text-fg-3 mt-2 text-xs">
        Answer in the form below, or reply in your own words.
      </p>
    </section>
  );
};

const formAnsweredLine = (ask: MessageAsk, byId: ById): string => {
  const outcome = askOutcome({ ...ask, answer: undefined }, byId);
  return outcome?.text ?? "Answered";
};

/**
 * An agent's question that waits on a person: an accent card headed "Needs
 * your input", the question, and its quick replies as buttons (a reply in
 * the composer answers it too). Once answered it settles into a plain
 * message with a one-line outcome.
 */
export const AskCard = ({
  ask,
  body,
  byId,
  threadId,
}: {
  ask: MessageAsk;
  body: string;
  byId: ById;
  threadId: Id<"threads"> | undefined;
}) => {
  const { reply, sending } = useQuickReply(threadId);
  if (ask.questions && ask.questions.length > 0) {
    return (
      <FormCard ask={ask} body={body} byId={byId} questions={ask.questions} />
    );
  }
  const settled = askOutcome(ask, byId);
  if (settled) {
    return (
      <div>
        <Markdown className={cn(QUESTION_TEXT, "text-fg-2")} text={body} />
        <p className="text-fg-3 mt-1 flex items-center gap-1.5 text-xs">
          <Icon
            aria-hidden="true"
            className="size-3.5 shrink-0"
            icon={OUTCOME_ICON[settled.kind]}
          />
          <span className="min-w-0 truncate">{settled.text}</span>
        </p>
      </div>
    );
  }
  const asked = askedFor(ask, byId);
  return (
    <section
      aria-label="Needs your input"
      className="border-brand-line mt-1 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_4%,transparent)] px-3.5 py-3"
    >
      <p className="text-brand text-2xs mb-1 flex items-center gap-1.5 font-semibold tracking-[0.06em] uppercase">
        <span aria-hidden="true" className="bg-brand size-1.5 rounded-full" />
        Needs your input
        {asked ? (
          <span className="text-fg-3 font-normal tracking-normal normal-case">
            · {asked}
          </span>
        ) : null}
      </p>
      <Markdown className={cn(QUESTION_TEXT, "font-medium")} text={body} />
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {ask.choices.map((choice) => (
          <ChoiceButton
            choice={choice}
            disabled={sending !== null}
            key={choice}
            onReply={reply}
            sending={sending === choice}
          />
        ))}
        <span className="text-fg-3 text-xs">
          {ask.choices.length > 0 ? "or reply below" : "Reply below to answer"}
        </span>
      </div>
    </section>
  );
};
