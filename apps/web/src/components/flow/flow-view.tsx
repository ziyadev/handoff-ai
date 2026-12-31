import type { FlowGraph, FlowNode } from "@handoff/backend/convex/flowMapModel";
import { cn } from "cn";
import type { ReactNode } from "react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Skeleton } from "#/components/ui/skeleton.tsx";

// The flow map with its side panel: the canvas (loaded on first open, it
// carries the graph libraries) and, once a card is picked, that member's
// panel beside it. Escape closes the panel; the canvas keeps the rest.

const FlowCanvas = lazy(() =>
  import("#/components/flow/flow-canvas.tsx").then((module) => ({
    default: module.FlowCanvas,
  }))
);

export const FlowSkeleton = ({ className }: { className?: string }) => (
  <div
    aria-busy="true"
    className={cn(
      "bg-sunken flex size-full items-center justify-center gap-16 p-8",
      className
    )}
  >
    <span className="sr-only">Loading the map</span>
    <Skeleton className="h-16 w-40 rounded-xl" />
    <Skeleton className="h-24 w-60 rounded-xl" />
    <div className="flex flex-col gap-6">
      <Skeleton className="h-24 w-56 rounded-xl" />
      <Skeleton className="h-24 w-56 rounded-xl" />
    </div>
  </div>
);

export interface FlowViewProps {
  className?: string;
  graph: FlowGraph;
  /** Read by screen readers before the cards. */
  label: string;
  /** The side panel for the picked card. */
  panel: (node: FlowNode, close: () => void) => ReactNode;
}

export const FlowView = ({ className, graph, label, panel }: FlowViewProps) => {
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const selected = graph.nodes.find((node) => node.id === selectedId);
  const close = useCallback(() => setSelectedId(undefined), []);
  const select = useCallback(
    (id: string) =>
      setSelectedId((current) => (current === id ? undefined : id)),
    []
  );
  useEffect(() => {
    if (!selectedId) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setSelectedId(undefined);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId]);
  return (
    <div className={cn("relative flex min-h-0 min-w-0 flex-1", className)}>
      <div className="relative min-h-0 min-w-0 flex-1">
        <Suspense fallback={<FlowSkeleton />}>
          <FlowCanvas
            graph={graph}
            label={label}
            onSelect={select}
            selectedId={selected?.id}
          />
        </Suspense>
      </div>
      {selected ? (
        <aside
          aria-label={`${selected.name}: steps and messages`}
          className="bg-background animate-pop-in relative z-10 flex w-[min(380px,100%)] shrink-0 flex-col border-l max-sm:absolute max-sm:inset-0"
          data-flow-panel={selected.id}
        >
          {panel(selected, close)}
        </aside>
      ) : null}
    </div>
  );
};
