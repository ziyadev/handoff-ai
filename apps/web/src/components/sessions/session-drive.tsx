import { HandIcon, Undo2Icon } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatComposer } from "#/components/composer/chat-composer.tsx";
import {
  AttachButton,
  AttachmentChip,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { MOCK_CONTEXT_USAGE } from "#/components/composer/context-ring.tsx";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";
import { Button } from "#/components/ui/button.tsx";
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
  onSend: (text: string) => void;
  prefill?: ComposerDraft;
  session: SessionSheetData;
}

export const DriveComposer = ({
  contextUsage = MOCK_CONTEXT_USAGE,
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

  const attachments = useAttachments();
  const change = useCallback((value: string) => setText(value), []);
  const send = useCallback(() => {
    const body = text.trim();
    if (!body) {
      return;
    }
    onSend(body);
    setText("");
    attachments.clear();
  }, [attachments, onSend, text]);
  const files = attachments.attachments;

  return (
    <ChatComposer
      action="send"
      banner={
        <>
          <UserAvatar image={viewer.image} name={viewer.name} size={18} />
          <span className="min-w-0 flex-1 truncate" role="status">
            <span className="font-medium">{viewer.firstName} is driving</span>{" "}
            <span className="text-fg-2">{session.agent}</span>
          </span>
          <Button
            className="hover:bg-background shrink-0"
            onClick={onHandBack}
            size="sm"
            variant="ghost"
          >
            <Undo2Icon />
            {handBackLabel}
          </Button>
        </>
      }
      contextUsage={contextUsage}
      header={
        files.length > 0
          ? files.map((file) => (
              <AttachmentChip
                attachment={file}
                key={file.id}
                onRemove={attachments.remove}
              />
            ))
          : null
      }
      label={`Message ${session.agent}'s session`}
      onChange={change}
      onFiles={attachments.add}
      onSubmit={send}
      placeholder={`Tell ${session.agent} what to do…`}
      submitLabel="Send to session"
      textareaRef={textareaRef}
      tools={<AttachButton onFiles={attachments.add} />}
      value={text}
    />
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
        <HandIcon />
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
