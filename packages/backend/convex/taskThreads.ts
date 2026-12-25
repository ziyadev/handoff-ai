import type { Doc } from "./_generated/dataModel";
import { isChatThread } from "./threadModel";

// Task threads only: Home chats (chats.ts) share the threads table but are
// never listed or counted as tasks.

/**
 * Extra rows a list may read past its limit to skip chats, so a member with
 * many chats still sees a full page of tasks.
 */
const CHAT_SCAN_SLACK = 100;

/** Up to `limit` task threads from `rows` in order, skipping chats. */
export const takeTasks = async (
  rows: AsyncIterable<Doc<"threads">>,
  limit: number
): Promise<Doc<"threads">[]> => {
  const tasks: Doc<"threads">[] = [];
  if (limit <= 0) {
    return tasks;
  }
  let scanned = 0;
  for await (const thread of rows) {
    scanned += 1;
    if (!isChatThread(thread)) {
      tasks.push(thread);
      if (tasks.length >= limit) {
        break;
      }
    }
    if (scanned >= limit + CHAT_SCAN_SLACK) {
      break;
    }
  }
  return tasks;
};

/** The rows that are tasks (drops chats). */
export const onlyTasks = <T extends Pick<Doc<"threads">, "kind">>(
  rows: readonly T[]
): T[] => rows.filter((thread) => !isChatThread(thread));
