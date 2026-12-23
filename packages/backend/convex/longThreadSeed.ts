import type { ActivityInput } from "./threadModel";

// The content of devSeed.longThread: `count` timeline entries that look like
// a real, busy thread (chat, long markdown, code, tables, cards, event
// lines), the same for the same index so perf runs compare. Pure module.

const PARAGRAPH =
  "The checkout handler returns early when the cart holds a discount code, so the button does nothing. The guard was added for **expired codes** but it also matches active ones, because `isStale()` compares local time with the server's UTC value.";

const LONG_MESSAGE = `${PARAGRAPH}

## What I checked

- \`apps/web/src/checkout/submit.ts\`: the early return
- \`apps/api/src/discounts/stale.ts\`: the comparison
- Sentry: 214 events in the last day, all with a code applied

${PARAGRAPH} See [the failing run](https://github.com/acme/shop/actions/runs/1) for the full log.

1. Compare both sides in UTC
2. Keep the guard for expired codes only
3. Add a test for a code that expires tonight`;

const CODE_MESSAGE = `Here is the change:

\`\`\`ts
export const isStale = (code: Discount, now = Date.now()): boolean => {
  if (code.expiresAt === undefined) {
    return false;
  }
  // Both sides are epoch milliseconds, whatever the server's time zone is.
  return code.expiresAt <= now;
};

export const submit = async (cart: Cart): Promise<Receipt> => {
  const live = cart.codes.filter((code) => !isStale(code));
  return await post("/checkout", { ...cart, codes: live });
};
\`\`\`

It keeps the guard, only the comparison moves.`;

const TABLE_MESSAGE = `Timings before and after:

| Step | Before | After | Change |
| --- | ---: | ---: | :-: |
| Load cart | 120 ms | 118 ms | same |
| Apply codes | 340 ms | 42 ms | **-88%** |
| Submit | 610 ms | 540 ms | -11% |
| Receipt | 95 ms | 96 ms | same |

> Measured on staging, 50 runs each.`;

const HUMAN_LINES = [
  "Can you check why checkout fails with a discount code?",
  "Nice. Does it also happen on mobile?",
  "Please keep the change small, we ship on Tuesday.",
  "@fixer rebase on main first, there was a conflict in `submit.ts`.",
  "Looks good to me",
] as const;

const AGENT_LINES = [
  "On it. I'll look at the handler first.",
  "Found it: the guard compares local time with UTC. A small fix is enough.",
  "Tests pass on the branch, waiting for CI.",
  "Yes, the same handler runs on mobile, so one fix covers both.",
] as const;

const TASK = `Fix the stale discount check in \`apps/api/src/discounts/stale.ts\`.

- Compare in UTC
- Add a test for a code that expires tonight
- Don't touch the submit handler`;

const FACT_COMMIT_BASE = 0xa1_b2_c3;
const HEX = 16;
const CYCLE = 20;

export interface SeedKeys {
  human: string;
  lead: string;
  worker: string;
}

const pick = <T>(items: readonly T[], index: number): T =>
  items[index % items.length] as T;

/** Entry `index` of a seeded thread. */
export const seededActivity = (
  index: number,
  { human, lead, worker }: SeedKeys
): ActivityInput => {
  const say = (author: string, body: string): ActivityInput => ({
    type: "message",
    authorKey: author,
    authorId: author,
    body,
  });
  switch (index % CYCLE) {
    case 3:
      return say(lead, LONG_MESSAGE);
    case 7:
      return say(lead, CODE_MESSAGE);
    case 11:
      return say(lead, TABLE_MESSAGE);
    case 4:
      return {
        type: "delegation",
        authorKey: lead,
        fromId: lead,
        toId: worker,
        summary: "Fix the stale discount check",
        task: TASK,
      };
    case 8:
      return {
        type: "update",
        authorKey: worker,
        authorId: worker,
        summary: "Compared both sides in UTC and added a test.",
        facts: [
          { label: "Branch", value: `handoff/fix-${index}`, mono: true },
          { label: "Files changed", value: "2 files, +18 -4" },
          {
            label: "Commit",
            value: (FACT_COMMIT_BASE + index).toString(HEX),
            mono: true,
          },
        ],
      };
    case 12:
      return {
        type: "approval",
        authorKey: lead,
        authorId: lead,
        question: `Open a pull request for run ${index}?`,
        detail: "2 files changed, tests pass.",
        state: "approved",
        resolvedBy: human,
      };
    case 13:
      return {
        type: "pr",
        authorKey: worker,
        authorId: worker,
        additions: 18,
        deletions: 4,
        files: 2,
        branch: `handoff/fix-${index}`,
        checks: { done: 6, total: 6, state: "passing" },
        number: index,
        state: "merged",
        title: "Compare discount expiry in UTC",
        url: `https://github.com/acme/shop/pull/${index}`,
      };
    case 5:
    case 15:
      return {
        type: "event",
        authorKey: human,
        actorId: human,
        kind: "status",
        text: "moved the thread to In progress",
      };
    default:
      return index % 2 === 0
        ? say(human, pick(HUMAN_LINES, index))
        : say(lead, pick(AGENT_LINES, index));
  }
};

const WORDS = PARAGRAPH.replaceAll(/[*`]/gu, "").split(" ");

const SPACES = /\s+/u;

/** A markdown reply of about `words` words, for the streaming runs. */
export const longReply = (words: number): string => {
  const parts: string[] = [];
  let count = 0;
  for (let section = 1; count < words; section += 1) {
    const text = [
      `## Part ${section}`,
      PARAGRAPH,
      LONG_MESSAGE.slice(PARAGRAPH.length + 2),
      section % 2 === 0 ? TABLE_MESSAGE : CODE_MESSAGE,
      WORDS.join(" "),
    ].join("\n\n");
    parts.push(text);
    count += text.split(SPACES).length;
  }
  return parts.join("\n\n");
};
