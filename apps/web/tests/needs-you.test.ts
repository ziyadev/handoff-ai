import { describe, expect, test } from "bun:test";
import type { NeedsInputItem } from "../src/lib/home-cards.ts";
import { toNeedsYou } from "../src/lib/home-cards.ts";
import { inboxBadgeOf } from "../src/lib/nav-counts.ts";

// "Needs you" is one set (api.inbox.needsInput): Home lists it, answers it
// in place, and the Inbox badge counts it.

const NOW = 1_000_000;

const ask = (fields: Partial<NeedsInputItem> = {}): NeedsInputItem =>
  ({
    _id: "inbox_1",
    kind: "request",
    title: "Should I send the refund reply?",
    createdAt: NOW - 60_000,
    unread: false,
    threadId: "thread_1",
    threadKey: "HND-4",
    threadTitle: "Refund for Lee",
    activityId: "act_1",
    actor: {
      kind: "worker",
      key: "reply-writer",
      name: "Reply Writer",
      image: null,
    },
    ...fields,
  }) as NeedsInputItem;

describe("toNeedsYou", () => {
  test("an ask: its quick replies, who asked, a deep link, and where a reply goes", () => {
    const item = toNeedsYou(ask({ choices: ["Approve", "Decline"] }), NOW);
    expect(item).toMatchObject({
      kind: "request",
      text: "Should I send the refund reply?",
      fromName: "Reply Writer",
      threadTitle: "Refund for Lee",
      threadDocId: "thread_1",
      choices: ["Approve", "Decline"],
      link: { threadId: "hnd-4", hash: "activity-act_1" },
      unread: false,
    });
    expect(item.approvalId).toBeUndefined();
  });

  test("an approval: answered by its timeline row, with its capability", () => {
    const item = toNeedsYou(
      ask({ kind: "approval", capability: "agent:manage" }),
      NOW
    );
    expect(item).toMatchObject({
      kind: "approval",
      approvalId: "act_1",
      capability: "agent:manage",
    });
    expect(item.choices).toBeUndefined();
  });
});

describe("inboxBadgeOf", () => {
  test("what waits on you first, loud; else unread, quiet; else nothing", () => {
    expect(inboxBadgeOf({ needsYou: 2, inboxUnread: 5 })).toEqual({
      kind: "needsYou",
      value: 2,
    });
    expect(inboxBadgeOf({ needsYou: 0, inboxUnread: 3 })).toEqual({
      kind: "count",
      value: 3,
    });
    expect(inboxBadgeOf({ needsYou: 0, inboxUnread: 0 })).toBeUndefined();
  });
});
