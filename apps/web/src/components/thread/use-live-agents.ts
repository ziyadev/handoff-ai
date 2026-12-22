import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { AgentParticipant } from "#/lib/thread-types.ts";
import { liveIndex, withLive } from "#/lib/threads.ts";

/**
 * The thread's agents with what each is doing this second (its live step and
 * the reply it is streaming). The live row changes several times a second, so
 * only the small components that draw it call this; the page and its timeline
 * read `state.agents`, which stays put while a reply streams in.
 */
export const useLiveAgents = (
  agents: AgentParticipant[],
  threadId: Id<"threads"> | undefined
): AgentParticipant[] => {
  const { data } = useQuery(
    convexQuery(api.threads.liveFor, threadId ? { threadId } : "skip")
  );
  return useMemo(
    () => (threadId ? withLive(agents, threadId, liveIndex(data)) : agents),
    [agents, data, threadId]
  );
};
