import {
  ArrowRight01Icon,
  CheckListIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode, Ref } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  RoleAvatar,
  WorkerAvatar,
} from "#/components/agent-roles/role-avatar.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { ChecklistLine } from "#/components/thread/agent-checklist.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import type { OpenSession } from "#/components/thread/thread-timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import {
  checklistCounts,
  checklistFor,
  currentLine,
} from "#/lib/agent-todos.ts";
import type { ThreadStatus } from "#/lib/mock-data.ts";
import { useAgentRoles } from "#/lib/team.ts";
import type {
  AgentParticipant,
  AgentState,
  AgentTodoList,
  Participant,
  ThreadTodo,
  ThreadTodoStatus,
} from "#/lib/thread-types.ts";

const glyphStatus: Record<ThreadTodoStatus, ThreadStatus> = {
  pending: "todo",
  in_progress: "progress",
  done: "done",
  cancelled: "cancelled",
};

const statusWord: Record<ThreadTodoStatus, string> = {
  pending: "Pending",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
};

const titleTone: Record<ThreadTodoStatus, string> = {
  pending: "text-fg-2",
  in_progress: "text-foreground",
  done: "text-fg-3 line-through",
  cancelled: "text-fg-4 line-through",
};

const segmentTone: Record<ThreadTodoStatus, string> = {
  pending: "bg-transparent",
  in_progress: "bg-amber",
  done: "bg-green",
  cancelled: "bg-transparent",
};

/**
 * A step in the header strip; one in progress fills (green over amber) as
 * far as its agent is through its own list.
 */
const StripSegment = ({
  fill,
  status,
}: {
  fill: number;
  status: ThreadTodoStatus;
}) => (
  <span
    className={cn(
      "relative flex-1 overflow-hidden transition-colors",
      segmentTone[status]
    )}
  >
    {status === "in_progress" && fill > 0 ? (
      <span
        className="bg-green absolute inset-y-0 left-0 w-full origin-left transition-transform duration-500 ease-out"
        style={{ transform: `scaleX(${fill})` }}
      />
    ) : null}
  </span>
);

const agentSuffix: Record<AgentState, string | undefined> = {
  working: undefined,
  done: "reported",
  "needs-you": "needs you",
  error: "failed",
  paused: "paused",
};

const isOpenItem = (todo: ThreadTodo): boolean =>
  todo.status === "pending" || todo.status === "in_progress";

const workerOf = (
  byId: Map<string, Participant>,
  key: string | undefined
): AgentParticipant | undefined => {
  const found = key === undefined ? undefined : byId.get(key);
  return found && found.kind === "worker" ? found : undefined;
};

type AgentRole = ReturnType<typeof useAgentRoles>["roles"][number];

type Owner =
  | { agent: AgentParticipant; kind: "agent" }
  | { kind: "planned"; role: AgentRole | undefined; roleId: string }
  | { kind: "none" };

const GENERIC_ROLE = "Worker";

const ownerOf = (
  todo: ThreadTodo,
  byId: Map<string, Participant>,
  roles: readonly AgentRole[]
): Owner => {
  const found = todo.assigneeKey ? byId.get(todo.assigneeKey) : undefined;
  if (found && found.kind !== "human") {
    return { kind: "agent", agent: found };
  }
  if (todo.roleId && !todo.assigneeKey) {
    return {
      kind: "planned",
      role: roles.find((item) => item._id === todo.roleId),
      roleId: todo.roleId,
    };
  }
  return { kind: "none" };
};

const roleName = (role: AgentRole | undefined): string =>
  role?.name ?? GENERIC_ROLE;

const PLANNED_RING =
  "rounded-md opacity-60 outline-1 outline-dashed outline-border-strong outline-offset-1";

const PlannedAvatar = ({ role }: { role: AgentRole | undefined }) => (
  <span aria-hidden="true" className={cn("inline-flex", PLANNED_RING)}>
    <RoleAvatar role={role ?? { name: GENERIC_ROLE }} size={20} />
  </span>
);

const UnassignedAvatar = () => (
  <span
    aria-hidden="true"
    className="border-border-strong text-fg-4 grid size-5 shrink-0 place-items-center rounded-full border-[1.3px] border-dashed"
  >
    <Icon className="size-[11px]" icon={UserIcon} />
  </span>
);

const AssigneeButton = ({
  onOpenSession,
  todo,
  worker,
}: {
  onOpenSession: OpenSession;
  todo: ThreadTodo;
  worker: AgentParticipant;
}) => {
  const open = useCallback(
    () => onOpenSession(worker.id, todo.sessionId),
    [onOpenSession, todo.sessionId, worker.id]
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`Open @${worker.handle}'s session`}
          className="hover:bg-surface-3 flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1 transition-colors"
          onClick={open}
          type="button"
        >
          <WorkerAvatar
            name={worker.name}
            roleId={worker.roleId}
            roleLabel={worker.role}
            size="sm"
          />
          <span className="text-fg-2 text-xs max-sm:hidden">
            @{worker.handle}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{worker.name}</TooltipContent>
    </Tooltip>
  );
};

interface AssigneeProps {
  onOpenSession: OpenSession;
  owner: Owner;
  todo: ThreadTodo;
}

const Assignee = ({ onOpenSession, owner, todo }: AssigneeProps) => {
  if (owner.kind === "agent") {
    const { agent } = owner;
    if (agent.kind === "worker") {
      return (
        <AssigneeButton
          onOpenSession={onOpenSession}
          todo={todo}
          worker={agent}
        />
      );
    }
    return (
      <span className="flex h-6 shrink-0 items-center gap-1.5 px-1">
        <ParticipantAvatar participant={agent} size={20} />
        <span className="text-fg-2 text-xs max-sm:hidden">{agent.name}</span>
      </span>
    );
  }
  if (owner.kind === "planned") {
    const label = roleName(owner.role);
    return (
      <span
        className="flex h-6 shrink-0 items-center gap-1.5 px-1"
        title={`Planned for ${label}`}
      >
        <PlannedAvatar role={owner.role} />
        <span className="text-fg-3 text-xs max-sm:hidden">{label}</span>
        <span className="sr-only">Planned for {label}</span>
      </span>
    );
  }
  return (
    <span
      className="flex h-6 shrink-0 items-center gap-1.5 px-1"
      title="Unassigned"
    >
      <UnassignedAvatar />
      <span className="text-fg-3 text-xs max-sm:hidden">Unassigned</span>
      <span className="sr-only">Unassigned</span>
    </span>
  );
};

const MAX_STACK = 4;

interface StackOwner {
  key: string;
  label: string;
  node: ReactNode;
}

const stackOwners = (
  todos: ThreadTodo[],
  byId: Map<string, Participant>,
  roles: readonly AgentRole[]
): StackOwner[] => {
  const agents = new Map<string, StackOwner>();
  const planned = new Map<string, StackOwner>();
  for (const todo of todos) {
    const owner = ownerOf(todo, byId, roles);
    if (owner.kind === "agent" && !agents.has(owner.agent.id)) {
      agents.set(owner.agent.id, {
        key: owner.agent.id,
        label: owner.agent.name,
        node: <ParticipantAvatar participant={owner.agent} size={20} />,
      });
    }
    if (owner.kind === "planned" && !planned.has(owner.roleId)) {
      planned.set(owner.roleId, {
        key: `planned:${owner.roleId}`,
        label: `${roleName(owner.role)} (planned)`,
        node: <PlannedAvatar role={owner.role} />,
      });
    }
  }
  return [...agents.values(), ...planned.values()];
};

const OwnerStack = ({ owners }: { owners: StackOwner[] }) => {
  if (owners.length === 0) {
    return null;
  }
  const shown = owners.slice(0, MAX_STACK);
  const extra = owners.length - shown.length;
  return (
    <span aria-hidden="true" className="inline-flex items-center gap-1">
      {shown.map((owner) => (
        <span className="inline-flex" key={owner.key}>
          {owner.node}
        </span>
      ))}
      {extra > 0 ? (
        <span className="bg-surface-3 text-fg-2 relative z-[1] grid size-5 place-items-center rounded-full text-[11px] font-semibold shadow-[0_0_0_1.5px_var(--card)]">
          +{extra}
        </span>
      ) : null}
    </span>
  );
};

interface PlanRowProps {
  byId: Map<string, Participant>;
  checklist: AgentTodoList | undefined;
  justDone: boolean;
  onOpenSession: OpenSession;
  roles: readonly AgentRole[];
  todo: ThreadTodo;
}

const PlanRow = ({
  byId,
  checklist,
  justDone,
  onOpenSession,
  roles,
  todo,
}: PlanRowProps) => {
  const owner = ownerOf(todo, byId, roles);
  const worker =
    owner.kind === "agent" ? workerOf(byId, owner.agent.id) : undefined;
  const live = todo.status === "in_progress" && worker?.status === "working";
  const suffix =
    todo.status === "in_progress" && worker
      ? agentSuffix[worker.status]
      : undefined;
  return (
    <li
      className={cn(
        "border-divider flex min-h-[38px] items-center gap-2.5 border-t px-3.5",
        checklist && "py-1.5"
      )}
    >
      <span aria-hidden="true">
        <StatusIcon
          className={cn(
            live && "motion-safe:animate-pulse",
            justDone && "motion-safe:animate-[pop-check_240ms_ease-out]"
          )}
          status={glyphStatus[todo.status]}
        />
      </span>
      <span className="sr-only">{statusWord[todo.status]}: </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn("truncate text-sm", titleTone[todo.status])}
          title={todo.title}
        >
          {todo.title}
          {suffix ? (
            <span className="text-fg-3 text-xs"> · {suffix}</span>
          ) : null}
        </span>
        {checklist ? <ChecklistLine list={checklist} /> : null}
      </span>
      <Assignee onOpenSession={onOpenSession} owner={owner} todo={todo} />
    </li>
  );
};

interface ThreadPlanProps {
  /** Each agent run's own list: shown under the step it works on. */
  agentTodos?: readonly AgentTodoList[];
  /** Owns the polite count announcement; render it on only one copy. */
  announce?: boolean;
  byId: Map<string, Participant>;
  onOpenSession: OpenSession;
  /** Pinned copy only: scrolls the inline card into view. */
  onShowInThread?: () => void;
  ref?: Ref<HTMLElement>;
  todos: ThreadTodo[];
  /** Inline sits in the timeline, open; pinned floats above the composer, collapsed. */
  variant: "inline" | "pinned";
}

/** True while any step is pending or in progress. */
export const hasOpenTodos = (todos: ThreadTodo[]): boolean =>
  todos.some(isOpenItem);

const NO_LISTS: readonly AgentTodoList[] = [];

/** What the agent on `step` is doing now, from its own list. */
const agentLineOf = (
  step: ThreadTodo | undefined,
  lists: ReadonlyMap<string, AgentTodoList>
): string | undefined => {
  const list = step ? checklistFor(step, lists) : undefined;
  return list ? currentLine(list.items) : undefined;
};

/** How far a step's agent is through its own list (0..1), for the strip. */
const stepFill = (list: AgentTodoList | undefined): number => {
  if (!list) {
    return 0;
  }
  const { done, total } = checklistCounts(list.items);
  return total > 0 ? done / total : 0;
};

export const ThreadPlan = ({
  agentTodos = NO_LISTS,
  announce = false,
  byId,
  onOpenSession,
  onShowInThread,
  ref,
  todos,
  variant,
}: ThreadPlanProps) => {
  const pinned = variant === "pinned";
  const { roles } = useAgentRoles();
  const [open, setOpen] = useState(!pinned);

  // Statuses as last committed: a row animates its check only when it flips
  // to done while mounted, never on expand or first load.
  const prevStatuses = useRef<Map<string, ThreadTodoStatus> | null>(null);
  const justDone = new Set<string>();
  for (const todo of todos) {
    const before = prevStatuses.current?.get(todo.id);
    if (before !== undefined && before !== "done" && todo.status === "done") {
      justDone.add(todo.id);
    }
  }
  useEffect(() => {
    prevStatuses.current = new Map(todos.map((todo) => [todo.id, todo.status]));
  }, [todos]);

  const lists = new Map(agentTodos.map((list) => [list.sessionId, list]));
  const counted = todos.filter((todo) => todo.status !== "cancelled");
  if (todos.length === 0) {
    return null;
  }
  const done = counted.filter((todo) => todo.status === "done").length;
  const total = counted.length;
  const current =
    todos.find((todo) => todo.status === "in_progress") ??
    todos.find((todo) => todo.status === "pending");
  const currentAgentLine = agentLineOf(current, lists);
  const owners = stackOwners(todos, byId, roles);
  const ownersText =
    owners.length > 0
      ? `, owners: ${owners.map((owner) => owner.label).join(", ")}`
      : "";
  const summary = `${done} of ${total} steps done`;
  const hasCount = total > 0;
  const triggerSummary = `Plan, ${hasCount ? summary : "no active steps"}${
    current ? `, current: ${current.title}` : ""
  }${ownersText}`;

  return (
    <section
      aria-label={pinned ? "Pinned plan" : "Plan"}
      className={cn(pinned && "animate-rise-in mb-2")}
      ref={ref}
    >
      {announce ? (
        <span aria-live="polite" className="sr-only">
          {hasCount ? summary : ""}
        </span>
      ) : null}
      <Collapsible
        className="bg-card overflow-hidden rounded-xl border"
        onOpenChange={setOpen}
        open={open}
      >
        <div className="flex items-center">
          <CollapsibleTrigger asChild>
            <button
              className="hover:bg-surface-2 flex h-9 min-w-0 flex-1 items-center gap-2.5 px-3.5 text-left transition-colors"
              type="button"
            >
              <Icon
                aria-hidden="true"
                className="text-fg-3 size-3.5"
                icon={CheckListIcon}
              />
              <span className="text-sm font-semibold">Plan</span>
              {open ? (
                <span className="flex-1" />
              ) : (
                <span className="text-fg-2 min-w-0 flex-1 truncate text-sm">
                  {current?.title}
                  {currentAgentLine ? (
                    <span className="text-fg-3"> · {currentAgentLine}</span>
                  ) : null}
                </span>
              )}
              <OwnerStack owners={owners} />
              <span className="sr-only">{triggerSummary}</span>
              {hasCount ? (
                <>
                  <span
                    aria-hidden="true"
                    className="bg-surface-3 flex h-1.5 w-24 gap-0.5 overflow-hidden rounded-full max-sm:hidden"
                  >
                    {counted.map((todo) => (
                      <StripSegment
                        fill={stepFill(checklistFor(todo, lists))}
                        key={todo.id}
                        status={todo.status}
                      />
                    ))}
                  </span>
                  <span
                    aria-hidden="true"
                    className="text-fg-2 text-xs tabular-nums"
                  >
                    {done}/{total}
                  </span>
                </>
              ) : null}
              <Icon
                aria-hidden="true"
                className={cn(
                  "text-fg-3 size-3.5 transition-transform",
                  open && "rotate-90"
                )}
                icon={ArrowRight01Icon}
              />
            </button>
          </CollapsibleTrigger>
          {onShowInThread ? (
            <Button
              className="mr-2 shrink-0"
              onClick={onShowInThread}
              size="sm"
              variant="ghost"
            >
              Show in task
            </Button>
          ) : null}
        </div>
        <CollapsibleContent asChild forceMount>
          <Collapse open={open}>
            <ol className="max-h-[min(264px,40vh)] overflow-y-auto">
              {todos.map((todo) => (
                <PlanRow
                  byId={byId}
                  checklist={checklistFor(todo, lists)}
                  justDone={justDone.has(todo.id)}
                  key={todo.id}
                  onOpenSession={onOpenSession}
                  roles={roles}
                  todo={todo}
                />
              ))}
            </ol>
          </Collapse>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
};
