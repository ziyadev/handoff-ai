import { StatusIcon } from "#/components/status-icon.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import type { ChatTask } from "#/lib/chats-api.ts";
import { taskKey } from "#/lib/chats-api.ts";
import {
  listStatusGlyph,
  listStatusLabel,
  threadParam,
  toListStatus,
} from "#/lib/threads.ts";

/** One task the orchestrator started: key, title and its live status. */
const TaskChip = ({ task }: { task: ChatTask }) => {
  const key = taskKey(task);
  const status = toListStatus(task.status, "none");
  const label = listStatusLabel[status];
  return (
    <li className="animate-pop-in min-w-0">
      <ThreadLink
        aria-label={`${key} ${task.title}, ${label}`}
        className="border-border bg-background hover:bg-surface-2 hover:border-border-strong focus-visible:ring-ring rounded-pill flex h-7.5 max-w-[300px] min-w-0 items-center gap-1.5 border px-2.5 transition-colors outline-none focus-visible:ring-2"
        threadId={threadParam(key)}
        title={`${task.title} · ${label}`}
      >
        <StatusIcon
          className="size-3.5 shrink-0"
          status={listStatusGlyph[status]}
        />
        <span className="text-fg-3 shrink-0 font-mono text-[12px]">{key}</span>
        <span className="min-w-0 truncate text-sm">{task.title}</span>
      </ThreadLink>
    </li>
  );
};

/**
 * The tasks this conversation started, with live status: a quiet strip over
 * the composer, newest last. Each opens its task thread.
 */
export const ChatTasks = ({ tasks }: { tasks: readonly ChatTask[] }) => {
  if (tasks.length === 0) {
    return null;
  }
  return (
    <nav aria-label="Tasks from this chat" className="mb-2">
      <ul className="flex scrollbar-none gap-1.5 overflow-x-auto">
        {tasks.map((task) => (
          <TaskChip key={task._id} task={task} />
        ))}
      </ul>
    </nav>
  );
};
