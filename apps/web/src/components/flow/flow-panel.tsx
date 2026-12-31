import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FlowNode } from "@handoff/backend/convex/flowMapModel";
import { ArrowUpRight01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import { useMemo } from "react";
import {
  NodeMark,
  StatusPill,
  ToolChip,
} from "#/components/flow/flow-node.tsx";
import { KIND_WORD } from "#/components/flow/flow-words.ts";
import { Markdown } from "#/components/markdown.tsx";
import { SessionTranscript } from "#/components/sessions/session-transcript.tsx";
import { useSessionTranscript } from "#/components/thread/use-thread-state.ts";
import {
  useNow,
  WorkStepList,
  WorkSummary,
} from "#/components/thread/work-steps.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { Activity, Participant } from "#/lib/thread-types.ts";
import { harnessName } from "#/lib/threads.ts";

// What opens beside the map for a picked card: who it is and its job, what
// it was handed and handed back, the tools it used, then its steps and
// messages, drawn with the same parts as the chat (the "Worked for" steps
// and a helper's run transcript).

type LiveRows = FunctionReturnType<typeof api.threads.liveFor>;

const TURNS_SHOWN = 3;
const MESSAGES_SHOWN = 3;

const Section = ({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) => (
  <section className="border-divider flex flex-col gap-1.5 border-t px-4 py-3">
    <h3 className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
      {title}
    </h3>
    {children}
  </section>
);

const PanelHeader = ({
  node,
  onClose,
}: {
  node: FlowNode;
  onClose: () => void;
}) => (
  <header className="flex items-start gap-2.5 px-4 pt-3.5 pb-3">
    <NodeMark node={node} size="lg" />
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <h2 className="truncate text-base font-semibold tracking-[-0.01em]">
        {node.name}
      </h2>
      <p className="text-fg-3 text-xs">
        {node.job ?? KIND_WORD[node.kind]}
        {node.kind === "helper" && node.harnessId
          ? ` · ${harnessName(node.harnessId)}`
          : ""}
      </p>
      <div className="mt-1">
        <StatusPill status={node.status} />
      </div>
    </div>
    <Button
      aria-label="Close"
      className="-mr-1.5"
      onClick={onClose}
      size="icon-sm"
      variant="ghost"
    >
      <Icon icon={Cancel01Icon} />
    </Button>
  </header>
);

/** What it was handed, waits on, handed back and used: the same for every card. */
export const NodeFacts = ({
  handedIn,
  node,
}: {
  handedIn?: string;
  node: FlowNode;
}) => (
  <>
    {node.waitingOn ? (
      <Section title="Waiting on you">
        <p className="text-sm leading-[1.55]">{node.waitingOn}</p>
      </Section>
    ) : null}
    {node.status === "working" && node.activity ? (
      <Section title="Right now">
        <p className="text-sm leading-[1.55]">{node.activity}</p>
      </Section>
    ) : null}
    {handedIn ? (
      <Section title={node.kind === "lead" ? "You asked" : "Handed to it"}>
        <p className="text-fg-2 text-sm leading-[1.55]">{handedIn}</p>
      </Section>
    ) : null}
    {node.handedBack ? (
      <Section title="Handed back">
        <p className="text-sm leading-[1.55]">{node.handedBack}</p>
      </Section>
    ) : null}
    {node.tools.length > 0 ? (
      <Section title={node.status === "planned" ? "Can use" : "Used"}>
        <ul className="flex flex-col gap-1.5">
          {node.tools.map((tool) => (
            <li
              className="flex min-w-0 items-center gap-2"
              key={`${tool.kind}:${tool.label}`}
            >
              <ToolChip tool={tool} />
              {tool.detail || tool.uses ? (
                <span className="text-fg-3 truncate text-xs">
                  {tool.detail ??
                    (tool.uses === 1 ? "Once" : `${tool.uses} times`)}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>
    ) : null}
  </>
);

/** A lead's or team's turns: the one running now, then the last finished few. */
const OrchestratorSteps = ({
  agentKey,
  liveRows,
  threadId,
}: {
  agentKey: string;
  liveRows: LiveRows | undefined;
  threadId: Id<"threads">;
}) => {
  const live = liveRows?.find((row) => row.agentKey === agentKey)?.work;
  const now = useNow(live !== undefined);
  const { data: turns } = useQuery(
    convexQuery(api.threads.turnWorkFor, { threadId })
  );
  const mine = (turns ?? [])
    .filter((turn) => turn.agentKey === agentKey)
    .slice(-TURNS_SHOWN)
    .reverse();
  if (!live && mine.length === 0) {
    return <p className="text-fg-3 text-sm">No steps yet.</p>;
  }
  return (
    <div className="flex flex-col gap-1.5" data-flow-steps={agentKey}>
      {live ? <WorkStepList now={now} work={live} /> : null}
      {mine.map((turn) => (
        <div className="-ml-[34px]" key={turn._id}>
          <WorkSummary
            agentKey={turn.agentKey}
            endedAt={turn.endedAt}
            turnId={turn._id}
            work={turn}
          />
        </div>
      ))}
    </div>
  );
};

const HelperRun = ({
  authors,
  mapId,
  node,
}: {
  authors?: ReadonlyMap<string, Participant>;
  mapId: (key: string) => string;
  node: FlowNode;
}) => {
  const { items, pending } = useSessionTranscript(node.sessionId, mapId);
  if (pending) {
    return <p className="text-fg-3 text-sm">Loading its steps…</p>;
  }
  return (
    <div
      className="-mx-4 flex min-h-0 flex-col"
      data-flow-steps={node.agentKey}
    >
      <SessionTranscript
        authors={authors}
        className="px-4 pt-1 pb-2"
        empty={<p className="text-fg-3 text-sm">No steps yet.</p>}
        items={items}
        label={`${node.name}'s steps`}
        live={node.status === "working"}
        sessionId={node.sessionId}
      />
    </div>
  );
};

const RecentMessages = ({ messages }: { messages: readonly Activity[] }) => (
  <ol className="flex flex-col gap-2.5">
    {messages.map((item) =>
      item.type === "message" ? (
        <li className="text-sm leading-[1.55]" key={item.id}>
          <Markdown text={item.body} />
        </li>
      ) : null
    )}
  </ol>
);

export interface ThreadNodePanelProps {
  activities: readonly Activity[];
  authors?: ReadonlyMap<string, Participant>;
  /** The arrow's label into this card: what it was handed. */
  handedIn?: string;
  liveRows: LiveRows | undefined;
  mapId: (key: string) => string;
  node: FlowNode;
  onClose: () => void;
  threadId: Id<"threads">;
}

/** A task's card: its facts, then its steps and the messages it wrote. */
export const ThreadNodePanel = ({
  activities,
  authors,
  handedIn,
  liveRows,
  mapId,
  node,
  onClose,
  threadId,
}: ThreadNodePanelProps) => {
  const { agentKey } = node;
  const messages = useMemo(
    () =>
      agentKey
        ? activities
            .filter(
              (item) =>
                item.type === "message" && item.authorId === mapId(agentKey)
            )
            .slice(-MESSAGES_SHOWN)
        : [],
    [activities, agentKey, mapId]
  );
  let steps: ReactNode = null;
  if (node.agentKind === "worker" && node.sessionId) {
    steps = <HelperRun authors={authors} mapId={mapId} node={node} />;
  } else if (node.agentKind === "orchestrator" && agentKey) {
    steps = (
      <OrchestratorSteps
        agentKey={agentKey}
        liveRows={liveRows}
        threadId={threadId}
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PanelHeader node={node} onClose={onClose} />
      <NodeFacts handedIn={handedIn} node={node} />
      {node.threadKey ? (
        <Section title="Its task">
          <Button asChild className="self-start" size="sm" variant="secondary">
            <Link
              params={{ threadId: node.threadKey.toLowerCase() }}
              to="/threads/$threadId"
            >
              Open {node.threadKey}
              <Icon icon={ArrowUpRight01Icon} />
            </Link>
          </Button>
        </Section>
      ) : null}
      {steps ? <Section title="Steps">{steps}</Section> : null}
      {node.agentKind === "orchestrator" && messages.length > 0 ? (
        <Section title="Messages">
          <RecentMessages messages={messages} />
        </Section>
      ) : null}
    </div>
  );
};

/** A planned card (a routine or a team): what it does and may use. */
export const PlanNodePanel = ({
  node,
  onClose,
}: {
  node: FlowNode;
  onClose: () => void;
}) => (
  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PanelHeader node={node} onClose={onClose} />
    <NodeFacts node={node} />
    <Section title="Steps">
      <p className="text-fg-3 text-sm leading-[1.55]">
        This is the plan. Its steps show here once a task runs.
      </p>
    </Section>
  </div>
);
