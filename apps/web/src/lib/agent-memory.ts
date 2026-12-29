import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

// What an agent remembers (api.agentMemories.*): short facts and preferences
// it keeps with its remember tool, its own and its team's. People see, add,
// edit and delete them on the agent's page; every change has Undo.

export type MemoryList = FunctionReturnType<typeof api.agentMemories.list>;
export type MemoryEntry = MemoryList["own"][number];
export type MemoryOwnerArgs =
  | { kind: "role"; id: string }
  | { kind: "orchestrator"; id: string };

export { MEMORY_TEXT_MAX } from "@handoff/backend/convex/agentMemoryModel";

export const memoryListQuery = (owner: MemoryOwnerArgs) =>
  convexQuery(api.agentMemories.list, owner);
