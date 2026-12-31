import type { FlowGraph, FlowNode } from "@handoff/backend/convex/flowMapModel";
import { Cancel01Icon, Maximize01Icon } from "@hugeicons/core-free-icons";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useState } from "react";
import { PlanNodePanel } from "#/components/flow/flow-panel.tsx";
import { FlowSkeleton, FlowView } from "#/components/flow/flow-view.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// A routine's or team's planned flow (api.flowMap.forRoutine / forTeam): what
// starts it, the team that gets the work, its helpers with what they may
// use, and the teams it can hand work to, before anything runs. The same
// map as a task's Flow tab, in a card, with "Open full screen".

const planPanel = (node: FlowNode, close: () => void) => (
  <PlanNodePanel node={node} onClose={close} />
);

export const PlanFlowCard = ({
  description,
  graph,
  title,
}: {
  description: string;
  /** Undefined while loading; null when there is no plan to show. */
  graph: FlowGraph | null | undefined;
  title: string;
}) => {
  const [full, setFull] = useState(false);
  const openFull = useCallback(() => setFull(true), []);
  if (graph === null) {
    return null;
  }
  return (
    <Card data-flow-plan>
      <CardHeader className="items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        <CardAction>
          <Button
            disabled={!graph}
            onClick={openFull}
            size="sm"
            variant="secondary"
          >
            <Icon icon={Maximize01Icon} />
            Open full screen
          </Button>
        </CardAction>
      </CardHeader>
      <div className="flex h-[340px] overflow-hidden rounded-b-xl border-t">
        {graph ? (
          <FlowView graph={graph} label={title} panel={planPanel} />
        ) : (
          <FlowSkeleton />
        )}
      </div>
      {graph ? (
        <DialogPrimitive.Root onOpenChange={setFull} open={full}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className="bg-background fixed inset-0 z-50 flex flex-col outline-none"
              data-flow-full
            >
              <div className="flex h-13 shrink-0 items-center gap-3 border-b px-6">
                <DialogPrimitive.Title className="text-md font-semibold tracking-[-0.01em]">
                  {title}
                </DialogPrimitive.Title>
                <p className="text-fg-3 text-sm max-sm:hidden">{description}</p>
                <DialogPrimitive.Close asChild>
                  <Button
                    aria-label="Close full screen"
                    className="ml-auto"
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Icon icon={Cancel01Icon} />
                  </Button>
                </DialogPrimitive.Close>
              </div>
              <FlowView graph={graph} label={title} panel={planPanel} />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      ) : null}
    </Card>
  );
};
