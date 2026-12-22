import { HandIcon, Undo03Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChatComposer,
  ComposerStrip,
} from "#/components/composer/chat-composer.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { useViewer } from "#/lib/viewer.ts";

// The footer of a session view (sheet, workspace conversation column): the
// drive composer while the viewer drives, otherwise a dashed placeholder with
// "Take over to drive" or who is driving.

const firstName = (name: string) => name.split(" ")[0] ?? name;

/** Text to put in the composer from outside (e.g. "Ask Fixer to start one"). */
export interface ComposerDraft {
  /** Changes on every request so the same text can be prefilled twice. */
  id: number;
  text: string;
}

interface DriveComposerProps {
  /** Context-window usage for the ring; sample numbers until a backend reports it. */
  contextUsage?: ContextUsage;
  /** Hand-back button label, e.g. "Hand back with 3 comments". */
  handBackLabel?: string;
  onHandBack: () => void;
  /** Resolves false when the send failed, so the text can be restored. */
  onSend: (text: string) => Promise<boolean>;
  prefill?: ComposerDraft;
  session: SessionSheetData;
}

export const DriveComposer = ({
  contextUsage,
  handBackLabel = "Hand back",
  onHandBack,
  onSend,
  prefill,
  session,
}: DriveComposerProps) => {
  const viewer = useViewer();
  const [text, setText] = useState(prefill?.text ?? "");
  const [applied, setApplied] = useState(prefill);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    setText(prefill.text);
  }
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = textareaRef.current;
    if (prefill && node) {
      node.focus();
      node.setSelectionRange(node.value.length, node.value.length);
    }
  }, [prefill]);

  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const change = useCallback((value: string) => setText(value), []);
  const send = useCallback(async () => {
    const body = text.trim();
    if (!body || inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSending(true);
    setText("");
    let sent: boolean;
    try {
      sent = await onSend(body);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
    if (sent === false) {
      setText((current) => (current ? `${body}\n${current}` : body));
      textareaRef.current?.focus();
    }
  }, [onSend, text]);

  return (
    <ChatComposer
      action="send"
      footer={<ComposerStrip action="send" contextUsage={contextUsage} />}
      label={`Message ${session.agent}'s session`}
      onChange={change}
      onSubmit={send}
      placeholder={`Tell ${session.agent} what to do…`}
      sending={sending}
      submitLabel="Send to session"
      textareaRef={textareaRef}
      tray={
        <>
          <UserAvatar
            image={viewer.image}
            name={viewer.name}
            size={16}
            userId={viewer.id}
          />
          <span className="min-w-0 flex-1 truncate" role="status">
            <span className="text-fg-2 font-medium">
              {viewer.firstName} is driving
            </span>{" "}
            {session.agent}
          </span>
          <Button
            className="text-fg-2 hover:bg-surface-2 hover:text-foreground -mr-1.5 shrink-0"
            onClick={onHandBack}
            size="xs"
            variant="ghost"
          >
            <Icon icon={Undo03Icon} />
            {handBackLabel}
          </Button>
        </>
      }
      value={text}
    />
  );
};

/** Where the composer goes while the session is open in Claude (Remote Control). */
export const RemoteLockedFooter = ({
  onHandBack,
  session,
}: {
  onHandBack: () => void;
  session: SessionSheetData;
}) => {
  const { driver } = session;
  const mine = driver.kind === "human" && driver.self;
  const owner = firstName(driver.kind === "human" ? driver.name : "Someone");
  return (
    <div
      className="border-border-strong text-fg-3 flex min-h-10 flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-xl border border-dashed px-3 py-2 text-center text-sm"
      role="status"
    >
      <span>
        {mine
          ? `${session.agent} is open in Claude. End the remote session to message it here.`
          : `${owner} is connected from Claude.`}
      </span>
      {mine ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button onClick={onHandBack} size="xs" variant="secondary">
              <Icon icon={Undo03Icon} />
              Hand back
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Hands the session back and ends the remote session
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
};

/** Dashed placeholder where the composer goes when you aren't driving. */
export const IdleFooter = ({
  onTakeOver,
  session,
}: {
  onTakeOver: () => void;
  session: SessionSheetData;
}) => {
  const { driver } = session;
  let content: ReactNode;
  if (driver.kind === "human") {
    content = (
      <span className="text-fg-2 flex items-center gap-2 text-sm">
        <UserAvatar
          color={driver.color}
          image={driver.image}
          name={driver.name}
          size={18}
        />
        {firstName(driver.name)} is driving
      </span>
    );
  } else if (session.ended) {
    content = <span className="text-fg-3 text-sm">Session ended</span>;
  } else if (session.canDrive) {
    content = (
      <Button onClick={onTakeOver} size="sm">
        <Icon icon={HandIcon} />
        Take over to drive
      </Button>
    );
  } else {
    content = (
      <span className="text-fg-3 text-sm">
        Runs inside Handoff · @mention it in the thread
      </span>
    );
  }
  return (
    <div className="border-border-strong flex h-10 items-center justify-center rounded-xl border border-dashed">
      {content}
    </div>
  );
};
