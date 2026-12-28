import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { SentIcon } from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { ApprovalActions } from "#/components/thread/approval-actions.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { threadErrorMessage } from "#/lib/threads.ts";

// Answer what waits on you where you see it (Home's "Needs you", the Inbox):
// an ask's quick replies and a short reply box, or an approval's Approve /
// Deny. A reply goes into the task as the viewer's message, which answers
// the ask (the same as typing it in the task), so it leaves every list.

/** Sends `text` to the task as the viewer's reply; false when it failed. */
export const useAnswerAsk = (threadId: Id<"threads">) => {
  const send = useMutation(api.threads.sendMessage);
  const [sending, setSending] = useState<string | null>(null);
  const answer = useCallback(
    async (text: string): Promise<boolean> => {
      const body = text.trim();
      if (!body || sending !== null) {
        return false;
      }
      setSending(body);
      try {
        await send({ threadId, body });
        return true;
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't send your answer."));
        return false;
      } finally {
        setSending(null);
      }
    },
    [send, sending, threadId]
  );
  return { answer, sending };
};

const ChoiceButton = ({
  choice,
  disabled,
  index,
  onPick,
  sending,
}: {
  choice: string;
  disabled: boolean;
  /** Shown as a key hint (1, 2…) where the keyboard picks a choice. */
  index?: number;
  onPick: (choice: string) => void;
  sending: boolean;
}) => {
  const pick = useCallback(() => onPick(choice), [choice, onPick]);
  return (
    <Button
      disabled={disabled}
      onClick={pick}
      size="sm"
      variant={index === 0 || sending ? "default" : "secondary"}
    >
      {choice}
      {index === undefined ? null : (
        <span aria-hidden="true" className="text-2xs opacity-60">
          {index + 1}
        </span>
      )}
    </Button>
  );
};

interface AskAnswerProps {
  choices?: readonly string[];
  /** Number the choices (the Inbox picks them with 1, 2…). */
  numbered?: boolean;
  /** "Reply to HND-4…": what the reply box says. */
  placeholder: string;
  threadId: Id<"threads">;
}

/** An ask's quick replies, then "Reply…", which opens a one-line reply box. */
export const AskAnswer = ({
  choices = [],
  numbered = false,
  placeholder,
  threadId,
}: AskAnswerProps) => {
  const { answer, sending } = useAnswerAsk(threadId);
  const [replying, setReplying] = useState(choices.length === 0);
  const [draft, setDraft] = useState("");
  const pick = useCallback(
    (choice: string) => {
      answer(choice).catch(() => undefined);
    },
    [answer]
  );
  const input = useRef<HTMLInputElement>(null);
  const openReply = useCallback(() => {
    setReplying(true);
    requestAnimationFrame(() => input.current?.focus());
  }, []);
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
    []
  );
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (await answer(draft)) {
        setDraft("");
      }
    },
    [answer, draft]
  );
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      // Inside a list that moves on J/K or picks on 1/2: typing stays here.
      event.stopPropagation();
      if (event.key === "Escape" && choices.length > 0 && !draft) {
        setReplying(false);
      }
    },
    [choices.length, draft]
  );
  const busy = sending !== null;
  return (
    <div className="flex flex-col gap-2">
      {choices.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {choices.map((choice, index) => (
            <ChoiceButton
              choice={choice}
              disabled={busy}
              index={numbered ? index : undefined}
              key={choice}
              onPick={pick}
              sending={sending === choice}
            />
          ))}
          {replying ? null : (
            <Button
              disabled={busy}
              onClick={openReply}
              size="sm"
              variant="ghost"
            >
              Reply…
            </Button>
          )}
        </div>
      ) : null}
      {replying ? (
        <form className="flex items-center gap-1.5" onSubmit={submit}>
          <Input
            aria-label={placeholder}
            className="h-7 flex-1 text-sm"
            disabled={busy}
            onChange={change}
            onKeyDown={keyDown}
            placeholder={placeholder}
            ref={input}
            value={draft}
          />
          <Button
            aria-label="Send answer"
            disabled={busy || !draft.trim()}
            size="sm"
            type="submit"
          >
            <Icon icon={SentIcon} />
            Send
          </Button>
        </form>
      ) : null}
    </div>
  );
};

interface ApprovalAnswerProps {
  approvalId: string;
  /** The yes button's words ("Yes, add it"); "Approve" by default. */
  approveLabel?: string;
  capability?: string;
}

/** Approve / Deny, as in the task (the "Always allow" choice stays there). */
export const ApprovalAnswer = ({
  approvalId,
  approveLabel,
  capability,
}: ApprovalAnswerProps) => (
  <ApprovalActions
    approvalId={approvalId}
    change={capability ? { capability } : undefined}
    compact
    no={approveLabel && approveLabel !== "Approve" ? "Not now" : "Deny"}
    yes={approveLabel}
  />
);
