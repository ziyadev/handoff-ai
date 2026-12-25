import { useCallback, useEffect, useMemo, useState } from "react";
import { liveOf } from "#/components/thread/live-activity.tsx";
import type { Activity, AgentParticipant } from "#/lib/thread-types.ts";
import { answerersOf } from "#/lib/timeline-rows.ts";

/** An agent that hasn't started by now shows only what the backend says. */
const GIVE_UP_MS = 8000;

interface Asked {
  agentId: string;
  at: number;
  /** Its turn showed up: from then on the live row speaks for it. */
  started: boolean;
}

/**
 * The agents a message just sent will wake, so they show as thinking the
 * moment it is sent instead of a round trip later. An agent leaves the list
 * once its turn has come and gone, it has answered, or nothing happened.
 */
export const useAskedAgents = ({
  activities,
  agents,
  parked,
}: {
  activities: readonly Activity[];
  agents: AgentParticipant[];
  parked: boolean;
}) => {
  const [asked, setAsked] = useState<readonly Asked[]>([]);
  const ask = useCallback(
    (text: string) => {
      const at = Date.now();
      const ids = answerersOf(text, agents, parked);
      setAsked((current) => [
        ...current.filter((item) => !ids.includes(item.agentId)),
        ...ids.map((agentId) => ({ agentId, at, started: false })),
      ]);
    },
    [agents, parked]
  );
  const cancel = useCallback(() => setAsked([]), []);
  /** Stops expecting an answer from one agent (it was handed off). */
  const forget = useCallback(
    (agentId: string) =>
      setAsked((current) =>
        current.some((item) => item.agentId === agentId)
          ? current.filter((item) => item.agentId !== agentId)
          : current
      ),
    []
  );

  useEffect(() => {
    setAsked((current) => {
      if (current.length === 0) {
        return current;
      }
      const last = activities.at(-1);
      const next = current.flatMap((item) => {
        const agent = agents.find(({ id }) => id === item.agentId);
        const working = agent !== undefined && liveOf(agent) !== undefined;
        const answered =
          last?.type === "message" &&
          last.authorId === item.agentId &&
          last.time > item.at;
        if (answered || (item.started && !working)) {
          return [];
        }
        return [working && !item.started ? { ...item, started: true } : item];
      });
      const same =
        next.length === current.length &&
        next.every((item, index) => item === current[index]);
      return same ? current : next;
    });
  }, [activities, agents]);

  const oldest = asked[0]?.at;
  useEffect(() => {
    if (oldest === undefined) {
      return;
    }
    const timer = window.setTimeout(
      () =>
        setAsked((current) =>
          current.filter((item) => item.started || item.at > oldest)
        ),
      Math.max(0, oldest + GIVE_UP_MS - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [oldest]);

  return {
    ask,
    asked: useMemo(
      () => new Map(asked.map((item) => [item.agentId, item.at])),
      [asked]
    ),
    cancel,
    forget,
  };
};
