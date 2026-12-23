import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useMemo } from "react";
import type { AgentParticipant } from "#/lib/thread-types.ts";
import { liveIndex, withLive } from "#/lib/threads.ts";

type LiveRows = FunctionReturnType<typeof api.threads.liveFor>;

/** Stands in for the reply being written: most readers only need to know there is one. */
const WRITING = "…";

const withoutDrafts = (rows: LiveRows): LiveRows =>
  rows.map((row) => (row.draft ? { ...row, draft: WRITING } : row));

const writingKeys = (rows: LiveRows): string[] =>
  rows.filter((row) => row.draft).map((row) => row.agentKey);

const liveQuery = (threadId: Id<"threads"> | undefined) =>
  convexQuery(api.threads.liveFor, threadId ? { threadId } : "skip");

/** Agents whose reply is streaming in. Changes when one starts or stops, not as it grows. */
export const useWritingAgents = (
  threadId: Id<"threads"> | undefined
): ReadonlySet<string> => {
  const { data } = useQuery({ ...liveQuery(threadId), select: writingKeys });
  return useMemo(() => new Set(data), [data]);
};

/** The reply `agentId` is writing, as far as it has arrived. */
export const useDraftText = (
  threadId: Id<"threads"> | undefined,
  agentId: string
): string | undefined => {
  const { data } = useQuery({
    ...liveQuery(threadId),
    select: (rows: LiveRows) =>
      rows.find((row) => row.agentKey === agentId)?.draft ?? null,
  });
  return data ?? undefined;
};

/**
 * The thread's agents with what each is doing this second (its live step).
 * Only the small components that draw it call this; the page and its timeline
 * read `state.agents`. A growing reply changes nothing here: its text is read
 * by the one row that shows it (`useDraftText`).
 */
export const useLiveAgents = (
  agents: AgentParticipant[],
  threadId: Id<"threads"> | undefined
): AgentParticipant[] => {
  const { data } = useQuery({ ...liveQuery(threadId), select: withoutDrafts });
  return useMemo(
    () => (threadId ? withLive(agents, threadId, liveIndex(data)) : agents),
    [agents, data, threadId]
  );
};
