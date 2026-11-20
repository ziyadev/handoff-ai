import { useNavigate } from "@tanstack/react-router";
import { Tabs as TabsPrimitive } from "radix-ui";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { ComposerDraft } from "#/components/sessions/session-drive.tsx";
import { toSessionSheetData } from "#/components/sessions/session-parts.tsx";
import { ChangesTab } from "#/components/workspace/changes-tab.tsx";
import {
  CONVERSATION_SHORTCUT,
  ConversationColumn,
  ConversationPanel,
  useConversationColumn,
} from "#/components/workspace/conversation-column.tsx";
import { FilesTab } from "#/components/workspace/files-tab.tsx";
import { PreviewTab } from "#/components/workspace/preview-tab.tsx";
import { TerminalTab } from "#/components/workspace/terminal-tab.tsx";
import type {
  LineRange,
  WorkspaceSearch,
  WorkspaceTab,
  WorkspaceTabProps,
  WorkspaceView,
} from "#/components/workspace/types.ts";
import {
  formatLineRange,
  parseLineRange,
  WORKSPACE_TABS,
} from "#/components/workspace/types.ts";
import { WorkspaceHeader } from "#/components/workspace/workspace-header.tsx";
import { WorkspaceToolbarContext } from "#/components/workspace/workspace-toolbar.tsx";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";
import { useMediaQuery } from "#/hooks/use-media-query.ts";
import { sessionById } from "#/lib/mock-sessions.ts";
import { getWorkspace } from "#/lib/mock-workspace.ts";
import {
  handBack,
  isViewerDriving,
  sendToSession,
  stopSession,
  takeOver,
  useLiveSession,
  useSessionRuntime,
} from "#/lib/session-store.ts";
import { useViewer } from "#/lib/viewer.ts";

const NARROW_QUERY = "(max-width: 639px)";
/** Main column narrower than this: compact tabs (unified diff, stacked tree). */
const COMPACT_WIDTH = 720;

const tabLabel: Record<WorkspaceView, string> = {
  chat: "Chat",
  changes: "Changes",
  files: "Files",
  terminal: "Terminal",
  preview: "Preview",
};

const tabComponent: Record<WorkspaceTab, ComponentType<WorkspaceTabProps>> = {
  changes: ChangesTab,
  files: FilesTab,
  terminal: TerminalTab,
  preview: PreviewTab,
};

const TAB_DIGIT = /^Digit(?<n>[1-4])$/u;

/** ⌘1–4 / Ctrl+1–4 (Alt+1–4 where the browser keeps those) → tab. */
const tabForKey = (event: KeyboardEvent): WorkspaceTab | undefined => {
  const chord = event.metaKey || event.ctrlKey || event.altKey;
  if (!chord || event.shiftKey) {
    return;
  }
  const digit = TAB_DIGIT.exec(event.code)?.groups?.n;
  return digit ? WORKSPACE_TABS[Number(digit) - 1] : undefined;
};

const triggerClass =
  "text-fg-2 hover:text-foreground data-[state=active]:text-foreground after:bg-foreground relative inline-flex h-full shrink-0 items-center gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-none after:absolute after:right-2 after:-bottom-px after:left-2 after:h-0.5 after:rounded-full after:opacity-0 focus-visible:outline-2 focus-visible:-outline-offset-2 data-[state=active]:after:opacity-100";

const TabTrigger = ({
  children,
  value,
}: {
  children: ReactNode;
  value: WorkspaceView;
}) => (
  <TabsPrimitive.Trigger className={triggerClass} value={value}>
    {children}
  </TabsPrimitive.Trigger>
);

/** Width of an element, tracked with a ResizeObserver. */
const useElementWidth = () => {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!node) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry?.contentRect.width ?? null);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, width };
};

interface SessionWorkspaceProps {
  search: WorkspaceSearch;
  sessionId: string;
}

/**
 * MOCK Session Workspace (`/sessions/$sessionId`): header, a resizable
 * conversation column on the left, and Changes · Files · Terminal · Preview.
 * Below 640px the conversation becomes a first "Chat" tab.
 */
export const SessionWorkspace = ({
  search,
  sessionId,
}: SessionWorkspaceProps) => {
  const viewer = useViewer();
  const navigate = useNavigate({ from: "/sessions/$sessionId" });
  const session = useLiveSession(sessionId);
  const runtime = useSessionRuntime(sessionId);
  const data = useMemo(() => {
    const row = sessionById(sessionId);
    return row && getWorkspace(row);
  }, [sessionId]);
  const narrow = useMediaQuery(NARROW_QUERY);
  const main = useElementWidth();
  const column = useConversationColumn();
  const { setCollapsed: setColumnCollapsed, toggle: toggleColumn } = column;
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<ComposerDraft>();

  const defaultTab: WorkspaceTab =
    data && data.changes.length > 0 ? "changes" : "files";
  const requested = search.tab ?? defaultTab;
  const view: WorkspaceView =
    requested === "chat" && !narrow ? defaultTab : requested;
  const line = parseLineRange(search.line);

  const openTab = useCallback(
    (tab: WorkspaceView, target?: { file?: string; line?: LineRange }) =>
      navigate({
        search: (prev) => ({
          ...prev,
          tab,
          ...(target
            ? { file: target.file, line: formatLineRange(target.line) }
            : {}),
        }),
        resetScroll: false,
      }),
    [navigate]
  );
  const selectFile = useCallback(
    (path: string | undefined, range?: LineRange) =>
      navigate({
        search: (prev) => ({
          ...prev,
          file: path,
          line: path ? formatLineRange(range) : undefined,
        }),
        replace: true,
        resetScroll: false,
      }),
    [navigate]
  );
  const onTabChange = useCallback(
    (value: string) => {
      const match = (["chat", ...WORKSPACE_TABS] as const).find(
        (tab) => tab === value
      );
      if (match) {
        openTab(match);
      }
    },
    [openTab]
  );

  const driving = runtime ? isViewerDriving(runtime.driver) : false;
  const agent = session?.agent ?? "The agent";
  const onTakeOver = useCallback(() => {
    takeOver(sessionId, viewer);
    toast(
      `${viewer.firstName} is driving. ${agent} is paused until you hand back.`
    );
  }, [agent, sessionId, viewer]);
  const onHandBack = useCallback(() => {
    const queued = runtime?.queuedReview.length ?? 0;
    handBack(sessionId, viewer);
    toast.success(
      queued > 0
        ? `Handed back with ${queued} ${queued === 1 ? "comment" : "comments"}. ${agent} picks them up now.`
        : `Handed back. ${agent} picks up from your last message.`
    );
  }, [agent, runtime?.queuedReview.length, sessionId, viewer]);
  const onStop = useCallback(() => {
    stopSession(sessionId, viewer);
    toast(`Stopped ${agent}'s session. Its sandbox is shutting down.`);
  }, [agent, sessionId, viewer]);
  const onSend = useCallback(
    (text: string) => sendToSession(sessionId, text, viewer),
    [sessionId, viewer]
  );
  const onAskAgent = useCallback(
    (text: string) => {
      if (!driving) {
        takeOver(sessionId, viewer);
      }
      setDraft({ id: Date.now(), text });
      if (narrow) {
        openTab("chat");
      } else {
        setColumnCollapsed(false);
      }
    },
    [driving, narrow, openTab, sessionId, setColumnCollapsed, viewer]
  );

  // ⌘1–4 switch tabs; `]` toggles the conversation column (wide layout).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tab = tabForKey(event);
      if (tab) {
        event.preventDefault();
        openTab(tab);
        return;
      }
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      if (
        event.key === CONVERSATION_SHORTCUT &&
        !modified &&
        !isTypingTarget(event.target) &&
        !narrow
      ) {
        event.preventDefault();
        toggleColumn();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [narrow, openTab, toggleColumn]);

  const sheetData = useMemo(
    () => (session ? toSessionSheetData(session, viewer) : undefined),
    [session, viewer]
  );

  if (!(session && runtime && data && sheetData)) {
    return null;
  }

  const queued = runtime.queuedReview.length;
  const handBackLabel =
    queued > 0
      ? `Hand back with ${queued} ${queued === 1 ? "comment" : "comments"}`
      : undefined;
  const agentBusy =
    runtime.state === "running" &&
    runtime.driver.kind === "agent" &&
    data.terminal.steps.length > 0;
  const compact = narrow || (main.width !== null && main.width < COMPACT_WIDTH);
  const tabProps: WorkspaceTabProps = {
    compact,
    data,
    driving,
    file: search.file,
    line,
    onAskAgent,
    onOpenTab: openTab,
    onSelectFile: selectFile,
    onTakeOver,
    runtime,
    session,
  };
  const panelProps = {
    draft,
    handBackLabel,
    onHandBack,
    onSend,
    onTakeOver,
    session,
    sheetData,
    task: data.task,
  };

  return (
    <div className="flex h-full min-h-0 flex-col max-sm:pb-12">
      <WorkspaceHeader
        data={data}
        onHandBack={onHandBack}
        onStop={onStop}
        onTakeOver={onTakeOver}
        queued={queued}
        search={search}
        session={session}
      />
      <div className="flex min-h-0 flex-1">
        <ConversationColumn column={column} {...panelProps} />
        <TabsPrimitive.Root
          activationMode="manual"
          className="flex min-h-0 min-w-0 flex-1 flex-col"
          onValueChange={onTabChange}
          ref={main.ref}
          value={view}
        >
          <div className="flex h-9 shrink-0 items-center border-b">
            <TabsPrimitive.List
              aria-label={`${session.agent}'s workspace`}
              className="flex h-full min-w-0 scrollbar-none gap-0.5 overflow-x-auto px-2"
            >
              {narrow ? (
                <TabTrigger value="chat">{tabLabel.chat}</TabTrigger>
              ) : null}
              {WORKSPACE_TABS.map((tab) => (
                <TabTrigger key={tab} value={tab}>
                  {tabLabel[tab]}
                  {tab === "changes" && data.changes.length > 0 ? (
                    <span className="text-fg-3 text-2xs font-medium tabular-nums">
                      {data.changes.length}
                    </span>
                  ) : null}
                  {tab === "terminal" && agentBusy ? (
                    <span className="bg-st-progress size-1.5 rounded-full motion-safe:animate-pulse">
                      <span className="sr-only">
                        , {session.agent} is running a command
                      </span>
                    </span>
                  ) : null}
                </TabTrigger>
              ))}
            </TabsPrimitive.List>
            <div
              className="ml-auto flex shrink-0 items-center gap-1 pr-2 empty:hidden"
              ref={setToolbar}
            />
          </div>
          <WorkspaceToolbarContext value={toolbar}>
            {narrow ? (
              <TabsPrimitive.Content
                className="flex min-h-0 flex-1 flex-col outline-none"
                value="chat"
              >
                <ConversationPanel {...panelProps} />
              </TabsPrimitive.Content>
            ) : null}
            {WORKSPACE_TABS.map((tab) => {
              const Tab = tabComponent[tab];
              return (
                <TabsPrimitive.Content
                  className="animate-rise-in min-h-0 flex-1 outline-none [animation-duration:260ms]"
                  key={tab}
                  value={tab}
                >
                  <Tab {...tabProps} />
                </TabsPrimitive.Content>
              );
            })}
          </WorkspaceToolbarContext>
        </TabsPrimitive.Root>
      </div>
    </div>
  );
};
