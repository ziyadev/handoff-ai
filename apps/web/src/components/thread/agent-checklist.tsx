import { ArrowRight01Icon, CheckListIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { checklistCounts, currentLine } from "#/lib/agent-todos.ts";
import type { ThreadStatus } from "#/lib/mock-data.ts";
import type {
  AgentParticipant,
  AgentTodo,
  AgentTodoList,
  ThreadTodoStatus,
} from "#/lib/thread-types.ts";

// An agent's own to-do list, live, as its harness keeps it (Claude Code's
// TodoWrite and task tools, Codex plan items, Gemini's write_todos; read by
// the runtime and stored per run, api.sessionTodos.listForThread). Shown
// under the plan step the agent works on (ChecklistLine), or on its own
// above the composer while the agent works on something the plan doesn't
// name (AgentChecklists).

const glyphStatus: Record<ThreadTodoStatus, ThreadStatus> = {
  pending: "todo",
  in_progress: "progress",
  done: "done",
  cancelled: "cancelled",
};

const titleTone: Record<ThreadTodoStatus, string> = {
  pending: "text-fg-2",
  in_progress: "text-foreground",
  done: "text-fg-3 line-through",
  cancelled: "text-fg-4 line-through",
};

const segmentTone: Record<ThreadTodoStatus, string> = {
  pending: "bg-transparent",
  in_progress: "bg-amber motion-safe:animate-pulse",
  done: "bg-green",
  cancelled: "bg-transparent",
};

/** Ids that just turned done (since the last render): their check pops. */
const useJustDone = (items: readonly AgentTodo[]): Set<string> => {
  const before = useRef<Map<string, ThreadTodoStatus> | null>(null);
  const justDone = new Set<string>();
  for (const item of items) {
    const was = before.current?.get(item.id);
    if (was !== undefined && was !== "done" && item.status === "done") {
      justDone.add(item.id);
    }
  }
  useEffect(() => {
    before.current = new Map(items.map((item) => [item.id, item.status]));
  }, [items]);
  return justDone;
};

/** One segment per item: done green, in progress amber, the rest track. */
const Segments = ({
  className,
  items,
}: {
  className?: string;
  items: readonly AgentTodo[];
}) => (
  <span
    aria-hidden="true"
    className={cn(
      "bg-surface-3 flex h-1.5 gap-0.5 overflow-hidden rounded-full",
      className
    )}
  >
    {items
      .filter((item) => item.status !== "cancelled")
      .map((item) => (
        <span
          className={cn(
            "flex-1 transition-colors duration-300",
            segmentTone[item.status]
          )}
          key={item.id}
        />
      ))}
  </span>
);

/** "2/5": a count that rises into place when it changes. */
const Count = ({ done, total }: { done: number; total: number }) => (
  <span
    className="text-fg-2 inline-block text-xs tabular-nums motion-safe:animate-[pop-in_220ms_var(--ease-out-quint)]"
    data-agent-todo-count=""
    key={`${done}/${total}`}
  >
    {done}/{total}
  </span>
);

/**
 * The agent's progress on one line, under the plan step it works on:
 * segments, "2/5" and the item it is on.
 */
export const ChecklistLine = ({ list }: { list: AgentTodoList }) => {
  const { done, total } = checklistCounts(list.items);
  if (total === 0) {
    return null;
  }
  const line = currentLine(list.items);
  return (
    <span
      className="text-fg-3 flex min-w-0 items-center gap-2 text-xs"
      data-agent-checklist={list.sessionId}
    >
      <Segments className="w-14 shrink-0" items={list.items} />
      <Count done={done} total={total} />
      {line ? (
        <span className="min-w-0 truncate" title={line}>
          {line}
        </span>
      ) : null}
      <span className="sr-only">
        {`${done} of ${total} of the agent's steps done${line ? `, now: ${line}` : ""}`}
      </span>
    </span>
  );
};

const ChecklistRow = ({
  item,
  justDone,
}: {
  item: AgentTodo;
  justDone: boolean;
}) => {
  const live = item.status === "in_progress";
  return (
    <li className="border-divider flex min-h-[34px] items-center gap-2.5 border-t px-3.5 motion-safe:animate-[row-in_200ms_var(--ease-out-quint)]">
      <span aria-hidden="true">
        <StatusIcon
          className={cn(
            live && "motion-safe:animate-pulse",
            justDone && "motion-safe:animate-[pop-check_240ms_ease-out]"
          )}
          status={glyphStatus[item.status]}
        />
      </span>
      <span
        className={cn(
          "flex-1 truncate text-sm transition-colors duration-300",
          titleTone[item.status]
        )}
        title={item.title}
      >
        {live && item.activeForm ? item.activeForm : item.title}
      </span>
    </li>
  );
};

interface AgentChecklistProps {
  /** Owns the polite count announcement. */
  announce?: boolean;
  list: AgentTodoList;
  worker: AgentParticipant | undefined;
}

/** One agent's list above the composer: collapsed to its progress, opens to every item. */
export const AgentChecklist = ({
  announce = false,
  list,
  worker,
}: AgentChecklistProps) => {
  const [open, setOpen] = useState(false);
  const justDone = useJustDone(list.items);
  const { done, total } = checklistCounts(list.items);
  if (total === 0) {
    return null;
  }
  const line = currentLine(list.items);
  const name = worker ? `@${worker.handle}` : `@${list.agentKey}`;
  const summary = `${name}: ${done} of ${total} steps done`;
  return (
    <section
      aria-label={`${name}'s checklist`}
      className="animate-rise-in mb-2"
      data-agent-checklist={list.sessionId}
    >
      {announce ? (
        <span aria-live="polite" className="sr-only">
          {summary}
        </span>
      ) : null}
      <Collapsible
        className="bg-card overflow-hidden rounded-xl border"
        onOpenChange={setOpen}
        open={open}
      >
        <CollapsibleTrigger asChild>
          <button
            className="hover:bg-surface-2 flex h-9 w-full min-w-0 items-center gap-2.5 px-3.5 text-left transition-colors"
            type="button"
          >
            <Icon
              aria-hidden="true"
              className="text-fg-3 size-3.5 shrink-0"
              icon={CheckListIcon}
            />
            <span className="flex shrink-0 items-center gap-1.5">
              <ParticipantAvatar participant={worker} showState size={18} />
              <span className="text-sm font-semibold">{name}</span>
            </span>
            <span className="text-fg-2 min-w-0 flex-1 truncate text-sm">
              {line}
            </span>
            <span className="sr-only">{`${summary}${line ? `, now: ${line}` : ""}`}</span>
            <Segments className="w-24 max-sm:hidden" items={list.items} />
            <Count done={done} total={total} />
            <Icon
              aria-hidden="true"
              className={cn(
                "text-fg-3 size-3.5 shrink-0 transition-transform",
                open && "rotate-90"
              )}
              icon={ArrowRight01Icon}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent asChild forceMount>
          <Collapse open={open}>
            <ol className="max-h-[min(240px,36vh)] overflow-y-auto">
              {list.items.map((item) => (
                <ChecklistRow
                  item={item}
                  justDone={justDone.has(item.id)}
                  key={item.id}
                />
              ))}
            </ol>
          </Collapse>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
};

/** Every live agent's checklist, stacked above the composer. */
export const AgentChecklists = ({
  lists,
}: {
  lists: { list: AgentTodoList; worker: AgentParticipant }[];
}) => (
  <>
    {lists.map(({ list, worker }, index) => (
      <AgentChecklist
        announce={index === 0}
        key={list.sessionId}
        list={list}
        worker={worker}
      />
    ))}
  </>
);
