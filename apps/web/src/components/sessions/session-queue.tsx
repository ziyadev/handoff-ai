import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Cancel01Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { KeyboardEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChatComposer,
  ComposerStrip,
} from "#/components/composer/chat-composer.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { Markdown } from "#/components/markdown.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { Participant } from "#/lib/thread-types.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useViewer } from "#/lib/viewer.ts";

// Talking to a worker's session from its view (sheet or workspace): the
// shared composer sends; while the agent is in a turn the message waits in
// the session's queue (shown at the end of the transcript, cancellable) and
// goes in when the turn ends. Nothing interrupts the agent; Stop does that.

export type QueuedMessageView = FunctionReturnType<
  typeof api.sessionQueue.list
>[number];

/** Text to put in the composer from outside (a cancelled queued message). */
export interface ComposerDraft {
  /** Changes on every request so the same text can be prefilled twice. */
  id: number;
  text: string;
}

const asSessionId = (id: string) => id as Id<"sessions">;

/** "Queued · sent when Fixer finishes this step" or, between turns, "Queued". */
export const queuedNoteFor = (agent: string, busy: boolean) =>
  busy ? `Queued · sent when ${agent} finishes this step` : "Queued";

/**
 * The session's queued messages and their cancel (×), which puts the text
 * back in the composer (`draft`) to edit and send again.
 */
export const useSessionQueue = (sessionId: string | undefined) => {
  const { data } = useQuery(
    convexQuery(
      api.sessionQueue.list,
      sessionId ? { sessionId: asSessionId(sessionId) } : "skip"
    )
  );
  const cancelMutation = useMutation(api.sessionQueue.cancel);
  const [draft, setDraft] = useState<ComposerDraft>();
  const cancel = useCallback(
    async (id: string) => {
      try {
        const taken = await cancelMutation({ id: id as Id<"sessionQueue"> });
        if (taken) {
          setDraft({ id: Date.now(), text: taken.text });
        }
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't cancel the message."));
      }
    },
    [cancelMutation]
  );
  return { cancel, draft, queued: data ?? [] };
};

/** A queued message at the end of the transcript: the author's, quieter. */
export const QueuedMessage = ({
  author,
  message,
  note = "Queued",
  onCancel,
}: {
  author: Participant | undefined;
  message: QueuedMessageView;
  note?: string;
  onCancel?: (id: string) => void;
}) => {
  const viewer = useViewer();
  const cancel = useCallback(
    () => onCancel?.(message._id),
    [message._id, onCancel]
  );
  const name = message.mine ? viewer.name : (author?.name ?? "Someone");
  return (
    <div className="group/queued flex gap-2.5" data-slot="queued-message">
      {message.mine ? (
        <UserAvatar image={viewer.image} name={viewer.name} size={22} />
      ) : (
        <ParticipantAvatar participant={author} size={22} />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <span className="text-sm font-semibold">{name}</span>
          <span className="text-fg-3 flex min-w-0 items-center gap-1 text-xs">
            <Icon
              aria-hidden="true"
              className="size-3 shrink-0"
              icon={Clock01Icon}
            />
            <span className="truncate">{note}</span>
          </span>
          {message.mine && onCancel ? (
            <Button
              aria-label="Cancel queued message"
              className="text-fg-3 hover:text-foreground ml-auto size-6 shrink-0"
              onClick={cancel}
              size="icon-sm"
              title="Cancel (puts it back in the composer)"
              variant="ghost"
            >
              <Icon icon={Cancel01Icon} />
            </Button>
          ) : null}
        </p>
        <Markdown
          className="text-fg-2 text-base leading-[1.55] [overflow-wrap:anywhere]"
          text={message.text}
        />
      </div>
    </div>
  );
};

interface SessionComposerProps {
  agent: string;
  /** The agent is in a turn: messages queue, and empty send is Stop (Esc). */
  busy: boolean;
  onStop?: () => void;
  /** Text to put in the composer (a cancelled queued message). */
  prefill?: ComposerDraft;
  sessionId: string;
}

/**
 * The session view's composer: the shared chat composer, sending to the
 * session's queue. While the agent works and nothing is typed, the send
 * button is Stop (and Esc stops it too).
 */
export const SessionComposer = ({
  agent,
  busy,
  onStop,
  prefill,
  sessionId,
}: SessionComposerProps) => {
  const sendMutation = useMutation(api.sessionQueue.send);
  const [text, setText] = useState("");
  const [applied, setApplied] = useState(prefill);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    setText((current) =>
      current.trim() ? `${prefill.text}\n${current}` : prefill.text
    );
  }
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = textareaRef.current;
    if (prefill && node) {
      node.focus();
      node.setSelectionRange(node.value.length, node.value.length);
    }
  }, [prefill]);

  // Messages sent in quick succession all go: the Convex client runs one
  // client's mutations in order, so they queue in the order typed.
  const change = useCallback((value: string) => setText(value), []);
  const send = useCallback(async () => {
    const body = text.trim();
    if (!body) {
      return;
    }
    setText("");
    try {
      await sendMutation({ sessionId: asSessionId(sessionId), text: body });
    } catch (error) {
      toast.error(threadErrorMessage(error, `Couldn't send that to ${agent}.`));
      setText((current) => (current ? `${body}\n${current}` : body));
      textareaRef.current?.focus();
    }
  }, [agent, sendMutation, sessionId, text]);

  const empty = text.trim().length === 0;
  const stop = busy && empty ? onStop : undefined;
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Escape" && stop) {
        event.preventDefault();
        stop();
        return true;
      }
      return false;
    },
    [stop]
  );

  return (
    <ChatComposer
      action="send"
      footer={<ComposerStrip action="send" />}
      label={`Message ${agent}`}
      onChange={change}
      onKeyDown={keyDown}
      onStop={stop}
      onSubmit={send}
      placeholder={
        busy
          ? `Message ${agent}… it reads it when this step finishes`
          : `Message ${agent}…`
      }
      submitLabel={`Send to ${agent}`}
      textareaRef={textareaRef}
      value={text}
    />
  );
};
