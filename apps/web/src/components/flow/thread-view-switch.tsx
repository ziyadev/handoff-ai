import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  MessageMultiple01Icon,
  WorkflowSquare03Icon,
} from "@hugeicons/core-free-icons";
import { lazy, Suspense, useCallback } from "react";
import { FlowSkeleton } from "#/components/flow/flow-view.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { Activity, Participant } from "#/lib/thread-types.ts";

// The task's two views in its header: the chat, and the Flow map of who
// handed what to whom (DESIGN.md 5.3 segmented control).

export type ThreadViewName = "chat" | "flow";

/**
 * Which view a task shows: the Flow tab needs a saved task (a draft has no
 * flow yet) and a page that can switch (the peek sheet shows the chat only).
 */
export const threadViewOf = (
  threadId: Id<"threads"> | undefined,
  onChange: ((view: ThreadViewName) => void) | undefined,
  requested: ThreadViewName | undefined
) => {
  const switchView = threadId ? onChange : undefined;
  const view: ThreadViewName =
    switchView && requested === "flow" ? "flow" : "chat";
  const flowShown = view === "flow";
  /** The chat column's class: kept mounted (its scroll place) under the map. */
  const chatHidden = flowShown ? "hidden" : undefined;
  /** "In this task" steps aside for the map, which shows the same people. */
  const asideHidden = flowShown ? "hidden!" : undefined;
  return { asideHidden, chatHidden, flowShown, switchView, view };
};

// The map's code (and the graph libraries) loads when the tab first opens.
const ThreadFlow = lazy(() =>
  import("#/components/flow/thread-flow.tsx").then((module) => ({
    default: module.ThreadFlow,
  }))
);

/** The Flow tab's body, in place of the chat column while it is shown. */
export const ThreadFlowPane = ({
  shown,
  threadId,
  ...props
}: {
  activities: readonly Activity[];
  authors?: ReadonlyMap<string, Participant>;
  mapId: (key: string) => string;
  shown: boolean;
  threadId: Id<"threads"> | undefined;
  threadKey: string;
}) => {
  if (!(shown && threadId)) {
    return null;
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Suspense fallback={<FlowSkeleton className="flex-1" />}>
        <ThreadFlow threadId={threadId} {...props} />
      </Suspense>
    </div>
  );
};

export const ThreadViewSwitch = ({
  onChange,
  view,
}: {
  /** Unset: no switch (a task that isn't saved yet). */
  onChange: ((view: ThreadViewName) => void) | undefined;
  view: ThreadViewName;
}) => {
  const change = useCallback(
    (next: string) => {
      if (next === "chat" || next === "flow") {
        onChange?.(next);
      }
    },
    [onChange]
  );
  if (!onChange) {
    return null;
  }
  return (
    <ToggleGroup
      aria-label="Task view"
      className="ml-auto shrink-0"
      onValueChange={change}
      type="single"
      value={view}
    >
      <ToggleGroupItem aria-label="Chat" value="chat">
        <Icon icon={MessageMultiple01Icon} />
        Chat
      </ToggleGroupItem>
      <ToggleGroupItem aria-label="Flow" data-flow-switch value="flow">
        <Icon icon={WorkflowSquare03Icon} />
        Flow
      </ToggleGroupItem>
    </ToggleGroup>
  );
};
