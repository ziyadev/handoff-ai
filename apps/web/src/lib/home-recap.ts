// What Handoff says when you open Home: a plain-words recap of what your
// agents finished, what they're doing and what waits on you, built from the
// same queries as the Home cards (home-cards.ts). Nothing here is mocked.

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { LiveSession, NeedsYouItem } from "#/lib/home-cards.ts";
import { useLiveSessions, useNeedsYou } from "#/lib/home-cards.ts";
import { threadListQuery, toListItem } from "#/lib/threads.ts";

const DAY_MS = 86_400_000;
const MAX_DONE = 2;
const MAX_RUNNING = 2;

export interface RecapDone {
  agent: string;
  id: string;
  title: string;
}

export interface Recap {
  done: RecapDone[];
  /** False until every query has answered. */
  loaded: boolean;
  needsYou: NeedsYouItem[];
  running: LiveSession[];
  /** Every task the workspace has had (a brand-new one has none). */
  totalTasks: number;
  /** Tasks waiting on the person, beyond the inbox's own rows. */
  waiting: RecapDone[];
}

/** "a", "a and b", "a, b and c". */
export const joinWords = (parts: readonly string[]): string => {
  if (parts.length <= 1) {
    return parts[0] ?? "";
  }
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
};

const TRAILING_STOP = /[.!]+$/u;
const quoted = (title: string) =>
  `“${title.trim().replace(TRAILING_STOP, "")}”`;

/**
 * The recap as a few short, friendly sentences (empty when nothing
 * happened: the caller says something calm instead).
 */
export const recapSentences = (recap: Recap): string[] => {
  const lines: string[] = [];
  const done = recap.done.slice(0, MAX_DONE);
  if (done.length > 0) {
    lines.push(
      `While you were away, ${joinWords(
        done.map((item) => `${item.agent} finished ${quoted(item.title)}`)
      )} ✓`
    );
  }
  const working = recap.running
    .filter((session) => session.tone === "working")
    .slice(0, MAX_RUNNING);
  if (working.length > 0) {
    lines.push(
      `${joinWords(
        working.map(
          (session) =>
            `${session.agent} is working on ${quoted(session.threadTitle)}`
        )
      )}.`
    );
  }
  const asking = recap.waiting.length + recap.needsYou.length;
  if (asking === 1) {
    const who = recap.waiting[0]?.agent ?? recap.needsYou[0]?.fromName;
    lines.push(`${who} needs a quick answer from you.`);
  } else if (asking > 1) {
    lines.push(`${asking} things need a quick answer from you.`);
  }
  return lines;
};

/** The recap for Home's greeting, live. */
export const useRecap = (): Recap => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const { data: threads, isError } = useQuery(threadListQuery);
  const { done, waiting } = useMemo(() => {
    const since = Date.now() - DAY_MS;
    const items = (threads ?? [])
      .map(toListItem)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const asked = new Set(needsYou.items.map((item) => item.link.threadId));
    const toRecap = (item: (typeof items)[number]): RecapDone => {
      const worker = item.agents.find((agent) => !agent.isLead);
      return {
        id: item.id,
        title: item.title,
        agent: worker?.name ?? "Handoff",
      };
    };
    return {
      done: items
        .filter((item) => item.status === "done" && item.updatedAt >= since)
        .map(toRecap),
      waiting: items
        .filter((item) => item.status === "needs-you" && !asked.has(item.id))
        .map(toRecap),
    };
  }, [threads, needsYou.items]);
  const doneIds = useMemo(() => new Set(done.map((item) => item.id)), [done]);
  return {
    done,
    loaded:
      !(sessions.isPending || needsYou.isPending) &&
      (threads !== undefined || isError),
    needsYou: needsYou.items,
    // A finished task's agent can linger a moment: it isn't "working".
    running: sessions.items.filter((session) => !doneIds.has(session.threadId)),
    waiting,
    totalTasks: threads?.length ?? 0,
  };
};
