// MOCK: HND-86. Customers with split shipments get one receipt per parcel,
// each with the full order total, so it reads like a double charge. The lead
// keeps it in-house; Fixer confirms the cause and asks the viewer a product
// question (one receipt per order or per parcel) before writing the fix.

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
  sumAgentCost,
  VIEWER,
  worker,
} from "#/lib/mock-thread-details/shared.ts";
import type {
  Activity,
  AgentParticipant,
  SessionItem,
  ThreadLink,
} from "#/lib/thread-types.ts";
import { YOU_ID } from "#/lib/thread-types.ts";

const agents: AgentParticipant[] = [
  lead({
    status: "paused",
    activity: "Waiting on your answer to Fixer's question",
    lastActive: "41m ago",
    cost: 0.28,
  }),
  worker("fixer", LEAD_ID, {
    role: "Confirm the cause and prepare the fix",
    sandbox: "vm-5e44 · us-east-1",
    sessionId: "ses-fixer-86",
    status: "needs-you",
    activity: "Asked @you: one receipt per order or per parcel?",
    lastActive: "41m ago",
    cost: 0.79,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-sentry",
    kind: "signal",
    provider: "sentry",
    ref: "API-9C1",
    title: "ReceiptSentTwice: receipt already sent for this order",
    url: "https://acme.sentry.io/issues/API-9C1/",
    detail: "214 events",
    how: "opened this thread from the alert",
    at: "10:05",
    source: true,
  },
  {
    id: "link-linear",
    kind: "ticket",
    provider: "linear",
    ref: "SUP-532",
    title: "Customers report being charged twice (split orders)",
    url: "https://linear.app/acme/issue/SUP-532/customers-report-being-charged-twice-split-orders",
    state: "Triage",
    linkedById: YOU_ID,
    how: "linked manually",
    at: "10:14",
  },
  {
    id: "link-pr-298",
    kind: "pull-request",
    provider: "github",
    ref: "#298",
    title: "feat(email): send receipts on shipment.fulfilled",
    url: "https://github.com/acme/api/pull/298",
    state: "Merged",
    linkedById: "fixer",
    how: "linked it as the change that started it",
    at: "10:31",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "10:04",
    source: "sentry",
    issueKey: "API-9C1",
    title: "ReceiptSentTwice: receipt already sent for this order",
    label: "Sentry alert",
    context: "shipment.fulfilled webhook · sendReceipt(src/email/receipts.ts)",
    environment: "production",
    stats: [
      { label: "Events", value: "214" },
      { label: "Users affected", value: "96" },
      { label: "First seen", value: "Nov 17, 14:20" },
      { label: "Release", value: "api@2026.11.17-1", mono: true },
    ],
  },
  {
    type: "event",
    id: "a2",
    at: "10:05",
    kind: "opened",
    text: "opened this thread from a Sentry alert",
  },
  {
    type: "message",
    id: "a3",
    at: "10:05",
    authorId: LEAD_ID,
    body: "Triage: orders that ship in several parcels get one receipt email per parcel, each with the full order total, so customers think they were charged twice. Support has 9 tickets. It started with api@2026.11.17-1, which moved receipts from `order.paid` to `shipment.fulfilled`. Charges themselves are correct. Keeping this in-house: email logic only, no payments code, no deploy problem. Budget cap is $5.",
  },
  {
    type: "delegation",
    id: "a4",
    at: "10:05",
    fromId: LEAD_ID,
    toId: "fixer",
    task: "Confirm why split shipments send several receipts and how many orders are affected. Prepare a fix on a branch, but don't open the PR until we know which behaviour we want.",
  },
  {
    type: "event",
    id: "a5",
    at: "10:12",
    actorId: YOU_ID,
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "event",
    id: "a6",
    at: "10:14",
    actorId: YOU_ID,
    kind: "linked",
    text: "linked Linear ticket `SUP-532`",
  },
  {
    type: "update",
    id: "a7",
    at: "10:31",
    authorId: "fixer",
    summary:
      "Confirmed: `onShipmentFulfilled` calls `sendReceipt(order)` for every shipment. An order with 2 parcels gets 2 receipts, each showing the full total. The idempotency check only logs a warning (that's the Sentry issue); it doesn't stop the send.",
    facts: [
      { label: "Cause", value: "One receipt per shipment.fulfilled event" },
      {
        label: "Files",
        value: "src/webhooks/shipment-fulfilled.ts, src/email/receipts.ts",
        mono: true,
        paths: true,
      },
      { label: "Introduced in", value: "#298 · c04e1aa", mono: true },
      { label: "Affected", value: "1,906 orders since Nov 17 (11%)" },
    ],
  },
  {
    type: "message",
    id: "a8",
    at: "10:34",
    authorId: LEAD_ID,
    body: "There are two valid fixes and they change what customers receive, so this is a product call, not mine. Asked @fixer to put both options to you.",
  },
  {
    type: "message",
    id: "a9",
    at: "10:37",
    authorId: "fixer",
    body: "@you should split shipments send one receipt per order or one per parcel? A) One receipt when the first parcel ships, listing every item; later parcels get a shipping notice only. B) One email per parcel, but each lists only that parcel's items and says 'part 1 of 2'. A is about 20 lines; B needs a new template.",
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Warning-level Sentry issue, but 9 support tickets mention double charges. Check charges first: Stripe shows one capture per order, so it's the emails.",
    },
    {
      type: "thought",
      id: "o2",
      text: "Receipts aren't billing logic and nothing here is a deploy or test problem. No specialist needed.",
    },
    {
      type: "message",
      id: "o3",
      authorId: LEAD_ID,
      text: "Sent @fixer to confirm the cause. The fix depends on a product decision, so I'll route that to a human.",
    },
  ],
  fixer: [
    {
      type: "message",
      id: "f1",
      authorId: LEAD_ID,
      text: "Confirm why split shipments send several receipts and how many orders are affected. Prepare a fix, but don't open the PR yet.",
    },
    {
      type: "tool-call",
      id: "f2",
      tool: "Read",
      command: "src/webhooks/shipment-fulfilled.ts:14-22",
    },
    {
      type: "tool-result",
      id: "f3",
      output:
        "export const onShipmentFulfilled = async (event: ShipmentFulfilled) => {\n  const order = await orders.get(event.orderId);\n  await markShipped(order, event.shipmentId);\n  await sendReceipt(order);\n};",
    },
    {
      type: "thought",
      id: "f4",
      text: "sendReceipt runs once per shipment. Count how many orders had more than one shipment since the change went out.",
    },
    {
      type: "tool-call",
      id: "f5",
      tool: "Bash",
      command:
        "psql $READONLY_URL -c \"SELECT count(*) FROM orders o WHERE created_at >= '2026-11-17 14:00' AND (SELECT count(*) FROM shipments s WHERE s.order_id = o.id) > 1\"",
    },
    {
      type: "tool-result",
      id: "f6",
      exitCode: 0,
      output: " count\n-------\n  1906\n(1 row)",
    },
    {
      type: "tool-call",
      id: "f7",
      tool: "Bash",
      command: "git switch -c handoff/hnd-86-single-receipt",
    },
    {
      type: "tool-result",
      id: "f8",
      exitCode: 0,
      output: "Switched to a new branch 'handoff/hnd-86-single-receipt'",
    },
    {
      type: "thought",
      id: "f9",
      text: "Option A is a guard on `order.receiptSentAt`. Option B needs a per-parcel template. Which one is a product decision; asking before I write either.",
    },
    {
      type: "message",
      id: "f10",
      authorId: "fixer",
      text: "Asked in the thread: one receipt per order, or one per parcel with only that parcel's items.",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "Waiting on your call between A and B. Once you pick, Fixer writes it, opens a PR and Reviewer checks it.",
  fixer:
    "If you pick A, I'll also stop the warning from firing. For B, I'd reuse the shipping notice layout so it ships today.",
};

export const hnd86: ThreadFixture = {
  detail: {
    id: "hnd-86",
    key: "HND-86",
    title: "Duplicate receipt emails for split shipments",
    status: "progress",
    opened: "Today, 10:05",
    repo: "acme/api",
    source: { icon: "sentry", label: "Sentry", issueKey: "API-9C1" },
    budget: { used: sumAgentCost(agents), limit: 5 },
    participants: [VIEWER, ...agents],
  },
  list: {
    status: "needs-you",
    source: "sentry",
    sourceRef: "API-9C1",
    lastUpdate: {
      authorId: "fixer",
      text: "@you should split shipments send one receipt per order or one per parcel?",
    },
    updatedMinutesAgo: 41,
    unread: true,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-fixer-86": {
      state: "sleeping",
      sandbox: {
        vm: "vm-5e44",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "1h 13m",
      },
      lastActivity:
        "Sleeping until you answer: one receipt per order or per parcel",
    },
  },
};
