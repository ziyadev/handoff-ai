import { cn } from "cn";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SessionSheet } from "#/components/sessions/session-sheet.tsx";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";
import {
  AgentsPanel,
  AgentsRail,
  PANEL_SHORTCUT,
} from "#/components/thread/agents-panel.tsx";
import { PanelResizeHandle } from "#/components/thread/panel-resize-handle.tsx";
import type { ThreadComposerHandle } from "#/components/thread/thread-composer.tsx";
import { ThreadComposer } from "#/components/thread/thread-composer.tsx";
import { ThreadHeader } from "#/components/thread/thread-header.tsx";
import {
  agentPipTone,
  agentStateLabel,
} from "#/components/thread/thread-parts.tsx";
import { ThreadTimeline } from "#/components/thread/thread-timeline.tsx";
import { usePanelWidth } from "#/components/thread/use-panel-width.ts";
import { useThreadState } from "#/components/thread/use-thread-state.ts";
import { Sheet, SheetContent } from "#/components/ui/sheet.tsx";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";
import type {
  Activity,
  AgentParticipant,
  HumanParticipant,
  SessionItem,
} from "#/lib/mock-thread.ts";
import type { Viewer } from "#/lib/viewer.ts";
import { isViewerId, useViewer } from "#/lib/viewer.ts";

const WIDE_QUERY = "(min-width: 1100px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const FLASH_MS = 1400;

const authorOf = (item: Activity) => ("authorId" in item ? item.authorId : "");

/** Adapts a thread agent for the shared session sheet. */
const toSessionData = (
  agent: AgentParticipant,
  items: SessionItem[],
  driving: boolean,
  viewer: Viewer,
  repo: string
): SessionSheetData => {
  const [vm, region] = agent.sandbox?.split(" · ") ?? [];
  const ended = agent.status === "done";
  return {
    id: agent.id,
    sessionId: agent.sessionId,
    agent: agent.name,
    harness: agent.harness,
    role: agent.role,
    model: agent.model,
    cost: agent.cost,
    repo,
    sandbox: vm ? { vm, region } : undefined,
    transcript: items,
    live: agent.status === "working",
    ended,
    canDrive: agent.kind === "worker" && !ended,
    state: {
      label: agentStateLabel[agent.status],
      tone: agentPipTone[agent.status],
    },
    driver: driving
      ? { kind: "human", self: true, name: viewer.name, image: viewer.image }
      : { kind: "agent" },
  };
};

interface ThreadPageProps {
  onCloseSession: () => void;
  onOpenSession: (agentId: string) => void;
  /** From `?session=`: the agent whose session sheet is open. */
  sessionId: string | undefined;
  /** Canonical (registered) thread id. */
  threadId: string;
}

/**
 * MOCK thread detail: header, timeline + composer in the centre, and a
 * resizable "In this thread" panel on the right (a sheet below 1100px).
 */
export const ThreadPage = ({
  threadId,
  sessionId,
  onOpenSession,
  onCloseSession,
}: ThreadPageProps) => {
  const state = useThreadState(threadId);
  const viewer = useViewer();
  const [sheetOpen, setSheetOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ThreadComposerHandle | null>(null);
  /** A mention to insert once the narrow-screen sheet has closed. */
  const pendingMention = useRef<string | null>(null);
  const panel = usePanelWidth<HTMLElement>({
    storageKey: "handoff:thread-panel",
    defaultWidth: 300,
    minWidth: 240,
    maxWidth: (viewport) => Math.min(440, viewport * 0.4),
    railWidth: 52,
    snapWidth: 200,
  });
  const { toggle: togglePanel, setCollapsed } = panel;

  const humans = useMemo(
    () =>
      state.participants.filter(
        (item): item is HumanParticipant => item.kind === "human"
      ),
    [state.participants]
  );
  const mentionable = useMemo(
    () => humans.filter((human) => !isViewerId(human.id)),
    [humans]
  );

  const { containerRef: panelRef } = panel;
  // The header stack: expand and focus the aside, or open the sheet below 1100px.
  const openPanel = useCallback(() => {
    if (!window.matchMedia(WIDE_QUERY).matches) {
      setSheetOpen(true);
      return;
    }
    setCollapsed(false);
    window.requestAnimationFrame(() =>
      panelRef.current?.focus({ preventScroll: true })
    );
  }, [panelRef, setCollapsed]);
  const expandPanel = useCallback(() => setCollapsed(false), [setCollapsed]);
  const collapsePanel = useCallback(() => setCollapsed(true), [setCollapsed]);

  const mention = useCallback(
    (handle: string) => {
      if (sheetOpen) {
        pendingMention.current = handle;
        setSheetOpen(false);
        return;
      }
      composerRef.current?.insertMention(handle);
    },
    [sheetOpen]
  );
  const reply = useCallback(
    (agent: AgentParticipant) => mention(agent.handle),
    [mention]
  );

  // Radix returns focus to the trigger on close; send it to the composer instead.
  const onSheetCloseAutoFocus = useCallback((event: Event) => {
    const handle = pendingMention.current;
    if (handle) {
      event.preventDefault();
      pendingMention.current = null;
      composerRef.current?.insertMention(handle);
    }
  }, []);

  /** Scrolls to and briefly highlights an agent's latest timeline entry. */
  const revealLatest = useCallback(
    (agentId: string) => {
      const latest = [...state.activities]
        .reverse()
        .find((item) => authorOf(item) === agentId);
      const node = latest
        ? scrollRef.current?.querySelector<HTMLElement>(
            `[data-activity-id="${latest.id}"]`
          )
        : null;
      if (!node) {
        return;
      }
      const reduced = window.matchMedia(REDUCED_MOTION_QUERY).matches;
      node.scrollIntoView({
        block: "center",
        behavior: reduced ? "auto" : "smooth",
      });
      node.animate(
        [
          { backgroundColor: "var(--brand-soft)" },
          { backgroundColor: "transparent" },
        ],
        { duration: FLASH_MS, easing: "ease-out" }
      );
    },
    [state.activities]
  );

  const openAgent = useCallback(
    (agent: AgentParticipant) => {
      setSheetOpen(false);
      if (agent.kind === "worker") {
        onOpenSession(agent.id);
        return;
      }
      revealLatest(agent.id);
    },
    [onOpenSession, revealLatest]
  );

  // `]` toggles the panel (the sheet below 1100px); `[` is the sidebar.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      if (
        event.key !== PANEL_SHORTCUT ||
        modified ||
        isTypingTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      if (window.matchMedia(WIDE_QUERY).matches) {
        togglePanel();
      } else {
        setSheetOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePanel]);

  // Chat-style: stay pinned to the newest activity.
  const activityCount = state.activities.length;
  const mounted = useRef<boolean>(false);
  useEffect(() => {
    if (activityCount > 0) {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: mounted.current ? "smooth" : "auto",
      });
      mounted.current = true;
    }
  }, [activityCount]);

  const sessionAgent = state.agents.find((agent) => agent.id === sessionId);
  const sessionData = useMemo(
    () =>
      sessionAgent
        ? toSessionData(
            sessionAgent,
            state.sessions[sessionAgent.id] ?? [],
            state.drivingId === sessionAgent.id,
            viewer,
            state.thread.repo
          )
        : undefined,
    [sessionAgent, state.drivingId, state.sessions, state.thread.repo, viewer]
  );

  const panelProps = {
    agents: state.agents,
    drivingId: state.drivingId,
    links: state.links,
    onAddLink: state.linkToThread,
    onMention: mention,
    onOpenAgent: openAgent,
    onReply: reply,
    onRestoreLink: state.restoreThreadLink,
    onUnlink: state.unlinkFromThread,
    people: humans,
    selectedId: sessionId,
  };

  return (
    <div className="flex h-full min-h-0 flex-col max-sm:pb-12">
      <ThreadHeader
        onOpenPanel={openPanel}
        participants={state.participants}
        thread={state.thread}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto" ref={scrollRef}>
            <div className="max-nav:px-4 mx-auto max-w-[760px] px-6 pt-3 pb-4">
              <ThreadTimeline
                activities={state.activities}
                byId={state.byId}
                onOpenSession={onOpenSession}
                onRecall={state.recall}
                onResolveApproval={state.resolveApproval}
              />
            </div>
          </div>
          <div className="max-nav:px-4 mx-auto w-full max-w-[760px] shrink-0 px-6 pt-1 pb-4 max-sm:pb-3">
            <ThreadComposer
              agents={state.agents}
              handle={composerRef}
              onSend={state.sendMessage}
              people={mentionable}
            />
          </div>
        </div>
        <aside
          aria-label="In this thread"
          className={cn(
            "bg-background wide:flex relative hidden w-(--panel-w) shrink-0 flex-col border-l outline-none",
            panel.animate &&
              "transition-[width] duration-140 ease-[cubic-bezier(0.23,1,0.32,1)]"
          )}
          ref={panel.containerRef}
          style={panel.style}
          tabIndex={-1}
        >
          <PanelResizeHandle handleProps={panel.handleProps} />
          <div className="min-h-0 flex-1 overflow-hidden">
            {panel.collapsed ? (
              <AgentsRail {...panelProps} onExpand={expandPanel} />
            ) : (
              <AgentsPanel
                {...panelProps}
                onCollapse={collapsePanel}
                variant="aside"
              />
            )}
          </div>
        </aside>
      </div>

      <Sheet onOpenChange={setSheetOpen} open={sheetOpen}>
        <SheetContent
          className="w-[min(360px,100vw)] gap-0 p-0 sm:max-w-none"
          onCloseAutoFocus={onSheetCloseAutoFocus}
          overlayClassName="bg-transparent"
          showCloseButton={false}
        >
          <AgentsPanel {...panelProps} variant="sheet" />
        </SheetContent>
      </Sheet>

      <SessionSheet
        onClose={onCloseSession}
        onHandBack={state.handBack}
        onSend={state.driveSession}
        onStop={state.stopSession}
        onTakeOver={state.takeOver}
        session={sessionData}
      />
    </div>
  );
};
