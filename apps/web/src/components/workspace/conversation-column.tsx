import { cn } from "cn";
import { useCallback, useState } from "react";
import { RemoteControlPanel } from "#/components/sessions/remote-control.tsx";
import type { ComposerDraft } from "#/components/sessions/session-drive.tsx";
import {
  DriveComposer,
  IdleFooter,
  RemoteLockedFooter,
} from "#/components/sessions/session-drive.tsx";
import {
  driverFirstName,
  isSelfDriver,
} from "#/components/sessions/session-parts.tsx";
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
      aria-label="Task"
      className="bg-sunken mx-3 mt-3 shrink-0 rounded-lg border px-3 py-2.5"
    >
      <p className="text-fg-3 text-2xs mb-1 flex items-center gap-1.5 font-semibold tracking-[0.06em] uppercase">
        Task
        <span className="text-fg-4 font-mono text-[12px] font-normal tracking-normal normal-case">
          {threadKey}
        </span>
      </p>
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
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </section>
  );
};

export interface ConversationPanelProps {
  /** Prefill for the drive composer (Preview's "Ask Fixer to start one"). */
  draft?: ComposerDraft;
  /** Hand-back label with queued review comments. */
  handBackLabel?: string;
  onHandBack: () => void;
  onSend: (text: string) => Promise<boolean>;
  onTakeOver: () => void;
  /** The session adapted for the shared session views. */
  sheetData: SessionSheetData;
}

/** Pinned task, the session transcript and the drive composer. */
export const ConversationPanel = ({
  draft,
  handBackLabel,
  onHandBack,
  onSend,
  onTakeOver,
  sheetData,
}: ConversationPanelProps) => {
  const selfDriving =
    sheetData.driver.kind === "human" && sheetData.driver.self;
  const remote = sheetData.remote?.remoteControl;
  const remoteLive = isRemoteLive(remote);
  let footer = <IdleFooter onTakeOver={onTakeOver} session={sheetData} />;
  if (remoteLive) {
    footer = <RemoteLockedFooter onHandBack={onHandBack} session={sheetData} />;
  } else if (selfDriving) {
    footer = (
      <DriveComposer
        handBackLabel={handBackLabel}
        onHandBack={onHandBack}
        onSend={onSend}
        prefill={draft}
        session={sheetData}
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
        sessionId={sheetData.sessionId}
      />
      <div className="shrink-0 border-t p-3">{footer}</div>
    </div>
  );
};
