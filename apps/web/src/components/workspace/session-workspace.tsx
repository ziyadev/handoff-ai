import { useNavigate } from "@tanstack/react-router";
import { Tabs as TabsPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toSessionSheetData } from "#/components/sessions/session-parts.tsx";
import { useSessionTranscript } from "#/components/thread/use-thread-state.ts";
import {
  CONVERSATION_SHORTCUT,
  ConversationColumn,
  ConversationPanel,
  useConversationColumn,
} from "#/components/workspace/conversation-column.tsx";
import type {
  LineRange,
  WorkspaceSearch,
  WorkspaceTab,
  WorkspaceView,
} from "#/components/workspace/types.ts";
import {
  formatLineRange,
  WORKSPACE_TABS,
} from "#/components/workspace/types.ts";
import { WorkspaceHeader } from "#/components/workspace/workspace-header.tsx";
import { WorkspacePlaceholder } from "#/components/workspace/workspace-placeholder.tsx";
import { WorkspaceToolbarContext } from "#/components/workspace/workspace-toolbar.tsx";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";
import { useMediaQuery } from "#/hooks/use-media-query.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import {
  useSessionActions,
  useSessionAuthors,
  useThreadSessionList,
} from "#/lib/sessions.ts";
import type { ThreadId } from "#/lib/threads.ts";
import { participantIdMapper } from "#/lib/threads.ts";

const NARROW_QUERY = "(max-width: 639px)";

const tabLabel: Record<WorkspaceView, string> = {
  chat: "Chat",
  changes: "Changes",
  files: "Files",
  terminal: "Terminal",
  preview: "Preview",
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

const SAME_AUTHOR = participantIdMapper(undefined);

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

interface SessionWorkspaceProps {
  search: WorkspaceSearch;
  session: SessionSummary;
  threadId: ThreadId | undefined;
}

/**
 * Session Workspace (`/sessions/$sessionId`): header, a resizable
 * conversation column on the left (live transcript + drive composer), and
 * Changes · Files · Terminal · Preview, which have no backend data yet and
 * say so. Below 640px the conversation becomes a first "Chat" tab.
 */
export const SessionWorkspace = ({
  search,
  session,
  threadId,
}: SessionWorkspaceProps) => {
  const navigate = useNavigate({ from: "/sessions/$sessionId" });
  const siblings = useThreadSessionList(threadId);
  const { items } = useSessionTranscript(session.id, SAME_AUTHOR);
  const authors = useSessionAuthors(session);
  const narrow = useMediaQuery(NARROW_QUERY);
  const column = useConversationColumn();
  const { toggle: toggleColumn } = column;
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);

  const defaultTab: WorkspaceTab = "changes";
  const requested = search.tab ?? defaultTab;
  const view: WorkspaceView =
    requested === "chat" && !narrow ? defaultTab : requested;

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

  const nameOf = useCallback(() => session.agent, [session.agent]);
  const actions = useSessionActions(nameOf);
  const { id } = session;
  const onTakeOver = useCallback(() => actions.takeOver(id), [actions, id]);
  const onHandBack = useCallback(() => actions.handBack(id), [actions, id]);
  const onStop = useCallback(() => actions.stop(id), [actions, id]);
  const onSend = useCallback(
    (text: string) => actions.send(id, text),
    [actions, id]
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
    () => toSessionSheetData(session, items, authors),
    [authors, items, session]
  );

  const panelProps = {
    onHandBack,
    onSend,
    onTakeOver,
    sheetData,
  };

  return (
    <div className="flex h-full min-h-0 flex-col max-sm:pb-12">
      <WorkspaceHeader
        onHandBack={onHandBack}
        onStop={onStop}
        onTakeOver={onTakeOver}
        search={search}
        session={session}
        siblings={siblings}
      />
      <div className="flex min-h-0 flex-1">
        <ConversationColumn column={column} {...panelProps} />
        <TabsPrimitive.Root
          activationMode="manual"
          className="flex min-h-0 min-w-0 flex-1 flex-col"
          onValueChange={onTabChange}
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
            {WORKSPACE_TABS.map((tab) => (
              <TabsPrimitive.Content
                className="animate-rise-in min-h-0 flex-1 overflow-y-auto outline-none [animation-duration:260ms]"
                key={tab}
                value={tab}
              >
                <WorkspacePlaceholder session={session} tab={tab} />
              </TabsPrimitive.Content>
            ))}
          </WorkspaceToolbarContext>
        </TabsPrimitive.Root>
      </div>
    </div>
  );
};
