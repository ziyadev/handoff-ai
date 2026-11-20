// MOCK: what needs the human, for /inbox. Every item points at a thread in
// lib/mock-threads.ts. Approve/deny, replies and read state live in page state.

import type { ChecksState } from "#/lib/mock-thread.ts";

interface InboxBase {
  /** Agent (or human) that raised the item. */
  authorId: string;
  id: string;
  minutesAgo: number;
  threadId: string;
  unread: boolean;
}

export interface ApprovalItem extends InboxBase {
  detail: string;
  kind: "approval";
  question: string;
}

export interface MentionItem extends InboxBase {
  body: string;
  kind: "mention";
  /** One-tap replies offered under the question. */
  suggestions: string[];
}

export interface ReviewItem extends InboxBase {
  additions: number;
  branch: string;
  checks: { done: number; state: ChecksState; total: number };
  deletions: number;
  files: number;
  kind: "review";
  number: number;
  summary: string;
  title: string;
}

export interface FailureItem extends InboxBase {
  kind: "failure";
  reason: string;
  /** Last lines of the session, shown in a log well. */
  tail: string;
  variant: "failed" | "stalled";
}

export type InboxItem = ApprovalItem | MentionItem | ReviewItem | FailureItem;
export type InboxKind = InboxItem["kind"];

export const inboxKindLabel: Record<InboxKind, string> = {
  approval: "Approvals",
  mention: "Mentions",
  review: "PRs to review",
  failure: "Failed or stalled",
};

export const INBOX_KINDS: InboxKind[] = [
  "approval",
  "mention",
  "review",
  "failure",
];

/**
 * Mirrors the fixtures in lib/mock-thread-details/: each item points at a
 * thread by id, its author is a participant there, and approvals and
 * questions match the pending activity on that thread's timeline.
 */
export const mockInbox: InboxItem[] = [
  {
    kind: "approval",
    id: "i1",
    threadId: "hnd-88",
    authorId: "orchestrator",
    minutesAgo: 2,
    unread: true,
    question: "Mark PR #482 ready and request review from @maya?",
    detail:
      "Unit and integration checks are green so far; the regression test reproduces the original 500.",
  },
  {
    kind: "mention",
    id: "i2",
    threadId: "hnd-88",
    authorId: "security",
    minutesAgo: 4,
    unread: true,
    body: "@you 2 findings on PR #482. Medium: the new error path logs the raw Paystream card token at debug level (paystream.ts:88); Fixer is removing it before merge. Low: pg is pinned to a version with CVE-2026-1123, tracked separately.",
    suggestions: ["Thanks, looks right", "Block the merge until it's fixed"],
  },
  {
    kind: "approval",
    id: "i3",
    threadId: "hnd-92",
    authorId: "release",
    minutesAgo: 6,
    unread: true,
    question: "Promote api@2026.11.20-2 to 100%?",
    detail:
      "Canary at 10% for 30 minutes with errors, 401s and auth latency at baseline. Promoting rolls out to all pods over about 5 minutes; rolling back takes about 3.",
  },
  {
    kind: "review",
    id: "i4",
    threadId: "hnd-88",
    authorId: "fixer",
    minutesAgo: 12,
    unread: false,
    number: 482,
    title: "fix(payments): default null currency on Paystream path",
    branch: "handoff/hnd-88-null-currency",
    additions: 64,
    deletions: 9,
    files: 4,
    checks: { done: 5, total: 7, state: "running" },
    summary:
      "Draft. Regression test reproduces the original 500 and passes with the fix.",
  },
  {
    kind: "review",
    id: "i5",
    threadId: "hnd-87",
    authorId: "fixer",
    minutesAgo: 26,
    unread: true,
    number: 317,
    title: "feat(webhooks): token-bucket rate limit per workspace",
    branch: "handoff/hnd-87-webhook-rate-limit",
    additions: 212,
    deletions: 18,
    files: 7,
    checks: { done: 9, total: 9, state: "passing" },
    summary:
      "Reviewer approved with two comments for a human call: the default burst size (50) and whether 429s should include Retry-After.",
  },
  {
    kind: "mention",
    id: "i6",
    threadId: "hnd-86",
    authorId: "fixer",
    minutesAgo: 41,
    unread: true,
    body: "@you should split shipments send one receipt per order or one per parcel? Today every parcel sends a receipt with the full order total, which is why customers think they were charged twice.",
    suggestions: ["One receipt per order", "One per parcel, items only"],
  },
  {
    kind: "failure",
    id: "i7",
    threadId: "hnd-85",
    authorId: "analyst",
    minutesAgo: 74,
    unread: true,
    variant: "failed",
    reason: "Sandbox ran out of memory on the 2026-10 partition (2 attempts).",
    tail: "INSERT INTO events_v2 SELECT ... WHERE toYYYYMM(timestamp) = 202610\nCode: 241. DB::Exception: Memory limit (total) exceeded: would use 8.00 GiB\n✗ attempt 2/2 failed, stopping",
  },
];
