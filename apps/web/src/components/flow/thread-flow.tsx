import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FlowGraph, FlowNode } from "@handoff/backend/convex/flowMapModel";
import { withLiveWork } from "@handoff/backend/convex/flowMapModel";
import {
  Cancel01Icon,
  Maximize01Icon,
  WorkflowSquare03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { ThreadNodePanel } from "#/components/flow/flow-panel.tsx";
import { FlowSkeleton, FlowView } from "#/components/flow/flow-view.tsx";
import { STATUS_DOT } from "#/components/flow/flow-words.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { Activity, Participant } from "#/lib/thread-types.ts";

// A task's Flow tab: the live map of who handed what to whom (api.flowMap
// .forThread), lit up by the turns running right now (api.threads.liveFor,
// merged in here since it changes every second). "Open full screen" shows
// the same map over the whole window.

export interface ThreadFlowProps {
  activities: readonly Activity[];
  authors?: ReadonlyMap<string, Participant>;
  mapId: (key: string) => string;
  threadId: Id<"threads">;
  threadKey: string;
}

const LEGEND = [
  { status: "working", label: "Working" },
  { status: "needs-you", label: "Needs you" },
  { status: "done", label: "Done" },
] as const;

const Legend = () => (
  <ul className="text-fg-3 flex items-center gap-3 text-xs max-sm:hidden">
    {LEGEND.map((item) => (
      <li className="flex items-center gap-1.5" key={item.status}>
        <span
          aria-hidden="true"
          className={`size-1.5 rounded-full ${STATUS_DOT[item.status]}`}
        />
        {item.label}
      </li>
    ))}
  </ul>
);

/** What the map says in one line ("Handoff and 2 helpers · 1 working"). */
const summaryOf = (graph: FlowGraph): string => {
  const helpers = graph.nodes.filter(
    (node) => node.kind === "helper" || node.kind === "team"
  ).length;
  const working = graph.nodes.filter(
    (node) => node.status === "working"
  ).length;
  const who =
    helpers === 0
      ? "Handoff on its own"
      : `Handoff and ${helpers} ${helpers === 1 ? "helper" : "helpers"}`;
  return working > 0 ? `${who} · ${working} working` : who;
};

const useThreadFlow = (threadId: Id<"threads">) => {
  const { data: graph } = useQuery(
    convexQuery(api.flowMap.forThread, { threadId })
  );
  const { data: liveRows } = useQuery(
    convexQuery(api.threads.liveFor, { threadId })
  );
  const merged = useMemo(
    () => (graph ? withLiveWork(graph, liveRows ?? []) : graph),
    [graph, liveRows]
  );
  return { graph: merged, liveRows, pending: graph === undefined };
};

export const ThreadFlow = ({
  activities,
  authors,
  mapId,
  threadId,
  threadKey,
}: ThreadFlowProps) => {
  const { graph, liveRows, pending } = useThreadFlow(threadId);
  const [full, setFull] = useState(false);
  const openFull = useCallback(() => setFull(true), []);
  const panel = useCallback(
    (node: FlowNode, close: () => void) => (
      <ThreadNodePanel
        activities={activities}
        authors={authors}
        handedIn={graph?.edges.find((edge) => edge.to === node.id)?.label}
        liveRows={liveRows}
        mapId={mapId}
        node={node}
        onClose={close}
        threadId={threadId}
      />
    ),
    [activities, authors, graph, liveRows, mapId, threadId]
  );
  if (pending) {
    return <FlowSkeleton className="flex-1" />;
  }
  if (!graph || graph.nodes.length === 0) {
    return (
      <EmptyState
        description="The map fills in as soon as Handoff starts on this task."
        icon={WorkflowSquare03Icon}
        title="Nothing to show yet"
      />
    );
  }
  const label = `How ${threadKey} flows`;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-flow-tab>
      <div className="max-nav:px-4 flex h-11 shrink-0 items-center gap-3 border-b px-6">
        <p className="text-fg-2 min-w-0 truncate text-sm" data-flow-summary>
          {summaryOf(graph)}
        </p>
        <div className="ml-auto flex items-center gap-3">
          <Legend />
          <Button onClick={openFull} size="sm" variant="secondary">
            <Icon icon={Maximize01Icon} />
            Open full screen
          </Button>
        </div>
      </div>
      <FlowView graph={graph} label={label} panel={panel} />
      <DialogPrimitive.Root onOpenChange={setFull} open={full}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="bg-background fixed inset-0 z-50 flex flex-col outline-none"
            data-flow-full
          >
            <div className="flex h-13 shrink-0 items-center gap-3 border-b px-6">
              <DialogPrimitive.Title className="text-md font-semibold tracking-[-0.01em]">
                {label}
              </DialogPrimitive.Title>
              <p className="text-fg-3 text-sm max-sm:hidden">
                {summaryOf(graph)}
              </p>
              <div className="ml-auto flex items-center gap-3">
                <Legend />
                <DialogPrimitive.Close asChild>
                  <Button
                    aria-label="Close full screen"
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Icon icon={Cancel01Icon} />
                  </Button>
                </DialogPrimitive.Close>
              </div>
            </div>
            <FlowView graph={graph} label={label} panel={panel} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
};
