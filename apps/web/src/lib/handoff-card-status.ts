import type { SettledHandoffCard } from "@handoff/backend/convex/agentHandoffModel";
import { AGENT_HANDOFF_STATUS_LABEL } from "@handoff/backend/convex/agentHandoffModel";
import type { AgentState } from "#/lib/thread-types.ts";

// What a hand-off card's footer says. The card is posted once, so what it
// shows comes from live sources, in this order: how the work ended
// (api.agentHandoffs.cardStatus: the hand-off between teams, or the task
// closing), a recall, the specialist's report in the thread, then the
// specialist's own live state. An ended hand-off never reads "Working".

export type HandoffCardFooter =
  | {
      detail?: string;
      kind: "settled";
      label: string;
      status: SettledHandoffCard["status"];
      tone: "green" | "red" | "default";
    }
  | { kind: "recalled" }
  | { at: string; kind: "reported" }
  | { kind: "live"; state: AgentState }
  | { kind: "none" };

const SETTLED_TONE: Record<
  SettledHandoffCard["status"],
  "green" | "red" | "default"
> = {
  done: "green",
  blocked: "red",
  failed: "red",
  cancelled: "default",
};

export const handoffCardFooter = ({
  recalled,
  reportedAt,
  settled,
  specialistState,
}: {
  recalled: boolean;
  reportedAt: string | undefined;
  /** api.agentHandoffs.cardStatus; null while open, undefined while loading. */
  settled: SettledHandoffCard | null | undefined;
  specialistState: AgentState | undefined;
}): HandoffCardFooter => {
  if (settled) {
    return {
      kind: "settled",
      status: settled.status,
      label: AGENT_HANDOFF_STATUS_LABEL[settled.status],
      tone: SETTLED_TONE[settled.status],
      ...(settled.detail ? { detail: settled.detail } : {}),
    };
  }
  if (recalled) {
    return { kind: "recalled" };
  }
  if (reportedAt) {
    return { kind: "reported", at: reportedAt };
  }
  return specialistState
    ? { kind: "live", state: specialistState }
    : { kind: "none" };
};

/** The work is over: nothing left to recall. */
export const handoffCardOpen = (footer: HandoffCardFooter) =>
  footer.kind === "live" || footer.kind === "none";
