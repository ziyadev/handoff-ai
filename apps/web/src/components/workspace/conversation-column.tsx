import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { RemoteControlPanel } from "#/components/sessions/remote-control.tsx";
import { RemoteLockedFooter } from "#/components/sessions/session-drive.tsx";
import {
  driverFirstName,
  isSelfDriver,
} from "#/components/sessions/session-parts.tsx";
import {
  queuedNoteFor,
  SessionComposer,
  useSessionQueue,
} from "#/components/sessions/session-queue.tsx";
import { TranscriptEmpty } from "#/components/sessions/session-sheet.tsx";
import { SessionTranscript } from "#/components/sessions/session-transcript.tsx";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";

import { isRemoteLive } from "#/lib/remote-control.ts";

const TASK_CLAMP_CHARS = 140;

const PinnedTask = ({
  threadKey,
  task,
}: {
  task: string;
  threadKey: string | undefined;
}) => {
  const [expanded, setExpanded] = useState(false);
  const toggle = useCallback(() => setExpanded((open) => !open), []);
  const long = task.length > TASK_CLAMP_CHARS;
  return (
    <section
      aria-label="Asked to"
      className="bg-sunken mx-3 mt-3 shrink-0 rounded-lg border px-3 py-2.5"
      title={threadKey}
    >
      <p className="text-fg-3 mb-1 text-xs font-medium">Asked to</p>
      <p
        className={cn(
          "text-sm leading-[1.55] [overflow-wrap:anywhere]",
          long && !expanded && "line-clamp-3"
        )}
      >
        {task}
      </p>
      {long ? (
        <button
          aria-expanded={expanded}
          className="text-fg-3 hover:text-foreground mt-1 text-xs font-medium outline-none focus-visible:underline"
          onClick={toggle}
          type="button"
        >
          {expanded ? "Hide full instructions" : "Show full instructions"}
        </button>
      ) : null}
    </section>
  );
};

export interface ConversationPanelProps {
  onHandBack: () => void;
  onStop: () => void;
  /** The session adapted for the shared session views. */
  sheetData: SessionSheetData;
}

/** Pinned task, the session transcript and the session's composer. */
export const ConversationPanel = ({
  onHandBack,
  onStop,
  sheetData,
}: ConversationPanelProps) => {
  const remote = sheetData.remote?.remoteControl;
  const remoteLive = isRemoteLive(remote);
  const queue = useSessionQueue(sheetData.sessionId);
  let footer: ReactNode = null;
  if (remoteLive) {
    footer = <RemoteLockedFooter onHandBack={onHandBack} session={sheetData} />;
  } else if (sheetData.canMessage && sheetData.sessionId) {
    footer = (
      <SessionComposer
        agent={sheetData.agent}
        busy={sheetData.live}
        onStop={onStop}
        prefill={queue.draft}
        sessionId={sheetData.sessionId}
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {sheetData.task ? (
        <PinnedTask task={sheetData.task} threadKey={sheetData.thread?.key} />
      ) : null}
      {remote && sheetData.sessionId ? (
        <RemoteControlPanel
          agent={sheetData.agent}
          className="px-4"
          mine={isSelfDriver(sheetData.driver)}
          owner={driverFirstName(sheetData.driver)}
          remote={remote}
          sessionId={sheetData.sessionId}
        />
      ) : null}
      <SessionTranscript
        authors={sheetData.authors}
        className="px-4 pt-3.5 pb-4 max-sm:px-4"
        empty={<TranscriptEmpty session={sheetData} />}
        items={sheetData.transcript}
        label={`${sheetData.agent}'s transcript`}
        live={sheetData.live}
        onCancelQueued={queue.cancel}
        queued={queue.queued}
        queuedNote={queuedNoteFor(sheetData.agent, sheetData.live)}
        sessionId={sheetData.sessionId}
      />
      {footer ? <div className="shrink-0 border-t p-3">{footer}</div> : null}
    </div>
  );
};
