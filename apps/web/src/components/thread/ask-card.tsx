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
