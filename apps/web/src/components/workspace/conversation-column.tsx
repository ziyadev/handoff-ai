import { cn } from "cn";
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { AgentAvatar } from "#/components/entity-avatars.tsx";
import type { ComposerDraft } from "#/components/sessions/session-drive.tsx";
import {
  DriveComposer,
  IdleFooter,
} from "#/components/sessions/session-drive.tsx";
import { sessionPipTone } from "#/components/sessions/session-parts.tsx";
import { SessionTranscript } from "#/components/sessions/session-transcript.tsx";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";
import { PanelResizeHandle } from "#/components/thread/panel-resize-handle.tsx";
import { AvatarWithPip } from "#/components/thread/thread-parts.tsx";
import { usePanelWidth } from "#/components/thread/use-panel-width.ts";
import { Button } from "#/components/ui/button.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { sessionStateLabel } from "#/lib/mock-sessions.ts";
import type { LiveSession } from "#/lib/session-store.ts";

/** Toggles the conversation column (as `]` toggles the thread panel). */
export const CONVERSATION_SHORTCUT = "]";

const TASK_CLAMP_CHARS = 140;

const PinnedTask = ({
  session,
  task,
}: {
  session: LiveSession;
  task: string;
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
        <span className="text-fg-4 font-mono text-[11px] font-normal tracking-normal normal-case">
          {session.thread.key}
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
  onSend: (text: string) => void;
  onTakeOver: () => void;
  session: LiveSession;
  /** The session adapted for the shared session views. */
  sheetData: SessionSheetData;
  task: string;
}

/** Pinned task, the session transcript and the drive composer. */
export const ConversationPanel = ({
  draft,
  handBackLabel,
  onHandBack,
  onSend,
  onTakeOver,
  session,
  sheetData,
  task,
}: ConversationPanelProps) => {
  const selfDriving =
    sheetData.driver.kind === "human" && sheetData.driver.self;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PinnedTask session={session} task={task} />
      <SessionTranscript
        className="px-4 pt-3.5 pb-4 max-sm:px-4"
        items={session.transcript}
        label={`${session.agent}'s transcript`}
        live={sheetData.live}
        sessionId={session.id}
      />
      <div className="shrink-0 border-t p-3">
        {selfDriving ? (
          <DriveComposer
            handBackLabel={handBackLabel}
            onHandBack={onHandBack}
            onSend={onSend}
            prefill={draft}
            session={sheetData}
          />
        ) : (
          <IdleFooter onTakeOver={onTakeOver} session={sheetData} />
        )}
      </div>
    </div>
  );
};

const ShortcutTip = ({ label }: { label: string }) => (
  <span className="flex items-center gap-1.5">
    {label} <Kbd>{CONVERSATION_SHORTCUT}</Kbd>
  </span>
);

/** Left column of the workspace: resizable (320–480), `]` collapses it to a 52px rail. */
export const useConversationColumn = () =>
  usePanelWidth<HTMLElement>({
    storageKey: "handoff:ws-conv",
    defaultWidth: 360,
    minWidth: 320,
    maxWidth: () => 480,
    railWidth: 52,
    snapWidth: 240,
    side: "left",
  });

type ColumnState = ReturnType<typeof useConversationColumn>;

export const ConversationColumn = ({
  column,
  ...panel
}: ConversationPanelProps & { column: ColumnState }) => {
  const { session } = panel;
  const expand = useCallback(() => column.setCollapsed(false), [column]);
  const collapse = useCallback(() => column.setCollapsed(true), [column]);

  return (
    <aside
      aria-label="Conversation"
      className={cn(
        "bg-background relative flex w-(--panel-w) shrink-0 flex-col border-r max-sm:hidden",
        column.animate &&
          "transition-[width] duration-140 ease-[cubic-bezier(0.23,1,0.32,1)]"
      )}
      ref={column.containerRef}
      style={column.style}
    >
      <PanelResizeHandle
        className="-right-1 left-auto"
        handleProps={column.handleProps}
        label="Resize conversation"
      />
      {column.collapsed ? (
        <div className="flex flex-col items-center gap-3 py-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Show conversation"
                onClick={expand}
                size="icon-sm"
                variant="ghost"
              >
                <PanelLeftOpenIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <ShortcutTip label="Show conversation" />
            </TooltipContent>
          </Tooltip>
          <AvatarWithPip
            label={sessionStateLabel[session.state]}
            tone={sessionPipTone[session.state]}
          >
            <AgentAvatar harness={session.harness} size={24} />
          </AvatarWithPip>
        </div>
      ) : (
        <>
          <div className="flex h-9 shrink-0 items-center gap-2 border-b pr-1.5 pl-4">
            <h2 className="text-sm font-medium">Conversation</h2>
            <span className="text-fg-3 text-2xs font-medium tabular-nums">
              {session.transcript.length}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Hide conversation"
                  className="ml-auto"
                  onClick={collapse}
                  size="icon-sm"
                  variant="ghost"
                >
                  <PanelLeftCloseIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <ShortcutTip label="Hide conversation" />
              </TooltipContent>
            </Tooltip>
          </div>
          <ConversationPanel {...panel} />
        </>
      )}
    </aside>
  );
};
