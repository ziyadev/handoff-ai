import type { MessageAsk, Participant } from "#/lib/thread-types.ts";
import { isViewerId } from "#/lib/viewer.ts";

// The "Needs your input" card's words (components/thread/ask-card.tsx):
// who an ask waits on, and what became of it once settled.

type ById = ReadonlyMap<string, Participant>;

export type AskOutcomeKind = "answered" | "closed" | "superseded";

export interface AskOutcome {
  kind: AskOutcomeKind;
  text: string;
}

const nameOf = (id: string | undefined, byId: ById): string => {
  if (isViewerId(id)) {
    return "you";
  }
  return (id ? byId.get(id)?.name : undefined) ?? "a teammate";
};

/** What became of a settled ask, in a few words; null while it waits. */
export const askOutcome = (ask: MessageAsk, byId: ById): AskOutcome | null => {
  switch (ask.state) {
    case "answered": {
      const who = nameOf(ask.answeredById, byId);
      return {
        kind: "answered",
        text: ask.answer
          ? `Answered by ${who}: “${ask.answer}”`
          : `Answered by ${who}`,
      };
    }
    case "superseded":
      return { kind: "superseded", text: "Replaced by a newer question" };
    case "closed":
      return { kind: "closed", text: "No longer needed" };
    default:
      return null;
  }
};

/** "for you", "for Sam", "for you and Sam"; null when nobody is named. */
export const askedFor = (ask: MessageAsk, byId: ById): string | null => {
  const mine = ask.askedIds.some((id) => isViewerId(id));
  const others = ask.askedIds
    .filter((id) => !isViewerId(id))
    .map((id) => byId.get(id)?.name)
    .filter((name): name is string => Boolean(name));
  if (mine) {
    return others.length > 0 ? `for you and ${others.join(", ")}` : "for you";
  }
  return others.length > 0 ? `for ${others.join(", ")}` : null;
};
