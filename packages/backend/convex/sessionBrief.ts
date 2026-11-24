import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

// The thread's original request, appended to a worker's first prompt so it
// sees what the person asked for, not only the orchestrator's task. Stub:
// filled in by workstream B; today nothing is appended.

export const originalRequestFor = async (
  _ctx: QueryCtx,
  _thread: Doc<"threads">
): Promise<string> => await Promise.resolve("");
