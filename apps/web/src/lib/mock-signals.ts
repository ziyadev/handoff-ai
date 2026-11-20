// MOCK: incoming signals (alerts and events from connected integrations) and
// the orchestrator's triage decision for each. Nothing here talks to Convex;
// the Signals page keeps triage actions in local state.

export type SignalSource =
  | "sentry"
  | "posthog"
  | "clickhouse"
  | "github"
  | "clerk";

export type SignalSeverity = "critical" | "high" | "medium" | "low";

export type TriageKind =
  | "opened"
  | "attached"
  | "ignored"
  | "pending"
  | "below-threshold";

export interface SignalThreadRef {
  /** Route param for `/threads/$threadId`. */
  id: string;
  key: string;
  title: string;
}

export interface TriageDecision {
  kind: TriageKind;
  /** Short reason shown after the decision, e.g. "known flaky". */
  note?: string;
  /** The lead's triage rule that sent it there ("CVE >= high"). */
  routedRule?: string;
  /** Specialist orchestrator id the lead handed the work to. */
  routedTo?: string;
  thread?: SignalThreadRef;
}

export interface MockSignal {
  decision: TriageDecision;
  environment: string;
  events: number;
  firstSeen: string;
  /** How many raw alerts the orchestrator folded into this signal. */
  grouped: number;
  id: string;
  /** Issue / alert id in the source tool. */
  issueKey: string;
  lastSeen: string;
  /** Raw webhook payload excerpt, pretty-printed JSON. */
  payload: string;
  /** Orchestrator's triage reasoning, one step per line. */
  reasoning: string[];
  repo: string;
  severity: SignalSeverity;
  source: SignalSource;
  /** Where it fired: route, job, table or check. */
  subject: string;
  title: string;
  /** Event counts in 12 five-minute buckets, oldest first. */
  trend: number[];
}

export const sourceLabel: Record<SignalSource, string> = {
  sentry: "Sentry",
  posthog: "PostHog",
  clickhouse: "ClickHouse",
  github: "GitHub",
  clerk: "Clerk",
};

export const severityLabel: Record<SignalSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const triageLabel: Record<TriageKind, string> = {
  opened: "Opened thread",
  attached: "Attached",
  ignored: "Ignored",
  pending: "Waiting for triage",
  "below-threshold": "Below threshold",
};

// Thread refs match the fixtures in lib/mock-thread-details/.
const HND_88: SignalThreadRef = {
  id: "hnd-88",
  key: "HND-88",
  title: "Checkout returns 500 after deploy",
};
const HND_91: SignalThreadRef = {
  id: "hnd-91",
  key: "HND-91",
  title: "Signup conversion dropped 18% on mobile Safari",
};
const HND_92: SignalThreadRef = {
  id: "hnd-92",
  key: "HND-92",
  title: "Patch critical jsonwebtoken advisory",
};
const HND_86: SignalThreadRef = {
  id: "hnd-86",
  key: "HND-86",
  title: "Duplicate receipt emails for split shipments",
};
const HND_85: SignalThreadRef = {
  id: "hnd-85",
  key: "HND-85",
  title: "Backfill fails on events with null session_id",
};
const HND_83: SignalThreadRef = {
  id: "hnd-83",
  key: "HND-83",
  title: "Flaky e2e: cart badge count",
};
const HND_84: SignalThreadRef = {
  id: "hnd-84",
  key: "HND-84",
  title: "Roll back api@2026.11.19-3: p95 spike on /v2/search",
};

export const mockSignals: MockSignal[] = [
  {
    id: "sig-4f2",
    source: "sentry",
    issueKey: "STOREFRONT-4F2",
    title: "TypeError: Cannot read properties of null (reading 'toUpperCase')",
    subject: "POST /api/checkout · formatAmount",
    repo: "acme/storefront",
    severity: "critical",
    environment: "production",
    events: 1284,
    grouped: 14,
    firstSeen: "10:37",
    lastSeen: "2m ago",
    trend: [0, 0, 0, 0, 0, 12, 96, 188, 240, 262, 251, 235],
    decision: { kind: "opened", thread: HND_88 },
    reasoning: [
      "New issue, first seen 4 minutes after release storefront@2026.11.20-1.",
      "1,284 events from 312 users on POST /api/checkout, which is revenue-critical.",
      "Folded 14 Sentry alerts with the same fingerprint into one signal.",
      "No open thread covers checkout or this release, so I opened HND-88 and delegated root cause to Investigator.",
    ],
    payload: `{
  "action": "triggered",
  "data": {
    "issue": {
      "shortId": "STOREFRONT-4F2",
      "title": "TypeError: Cannot read properties of null (reading 'toUpperCase')",
      "culprit": "formatAmount(src/payments/format.ts)",
      "level": "error",
      "count": 1284,
      "userCount": 312,
      "firstSeen": "2026-11-20T10:37:12Z",
      "release": "storefront@2026.11.20-1"
    }
  }
}`,
  },
  {
    id: "sig-ph-checkout",
    source: "posthog",
    issueKey: "alert/checkout-conversion",
    title: "Checkout conversion down 31% vs. the previous hour",
    subject: "Insight · Checkout funnel",
    repo: "acme/storefront",
    severity: "high",
    environment: "production",
    events: 3,
    grouped: 3,
    firstSeen: "10:44",
    lastSeen: "8m ago",
    trend: [9, 9, 10, 9, 9, 8, 5, 4, 4, 3, 3, 4],
    decision: { kind: "attached", thread: HND_88 },
    reasoning: [
      "Drop starts at 10:38, one minute after the STOREFRONT-4F2 spike.",
      "Only the payment step regresses; cart and shipping steps are flat.",
      "Same root cause as HND-88, so I attached it there instead of opening a new thread.",
    ],
    payload: `{
  "alert": "Checkout conversion",
  "insight": "checkout_funnel",
  "condition": "decrease > 25% vs previous hour",
  "value": -0.31,
  "triggered_at": "2026-11-20T10:44:03Z"
}`,
  },
  {
    id: "sig-sentry-timeout",
    source: "sentry",
    issueKey: "API-2K9",
    title: "TimeoutError: Paystream /v2/charges exceeded 10000ms",
    subject: "POST /payments/charge · PaystreamClient.charge",
    repo: "acme/api",
    severity: "high",
    environment: "production",
    events: 87,
    grouped: 4,
    firstSeen: "11:12",
    lastSeen: "just now",
    trend: [0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 31, 50],
    decision: { kind: "pending" },
    reasoning: [
      "Arrived 40 seconds ago; still collecting events before deciding.",
      "Could be related to HND-88 (same provider), but the stack is in acme/api, not the storefront checkout path.",
    ],
    payload: `{
  "action": "triggered",
  "data": {
    "issue": {
      "shortId": "API-2K9",
      "title": "TimeoutError: Paystream /v2/charges exceeded 10000ms",
      "level": "error",
      "count": 87,
      "firstSeen": "2026-11-20T11:12:40Z"
    }
  }
}`,
  },
  {
    id: "sig-sentry-receipts",
    source: "sentry",
    issueKey: "API-9C1",
    title: "ReceiptSentTwice: receipt already sent for this order",
    subject: "shipment.fulfilled webhook · sendReceipt",
    repo: "acme/api",
    severity: "medium",
    environment: "production",
    events: 214,
    grouped: 3,
    firstSeen: "Nov 17",
    lastSeen: "18m ago",
    trend: [6, 5, 7, 6, 8, 7, 6, 9, 8, 7, 8, 9],
    decision: { kind: "opened", thread: HND_86 },
    reasoning: [
      "Warning level, but 96 customers and 9 support tickets mention being charged twice.",
      "Stripe shows one capture per order, so it's the receipt emails, not the charges.",
      "Started with api@2026.11.17-1. Opened HND-86 and kept it in-house: email logic, no payments code.",
    ],
    payload: `{
  "action": "triggered",
  "data": {
    "issue": {
      "shortId": "API-9C1",
      "title": "ReceiptSentTwice: receipt already sent for this order",
      "level": "warning",
      "count": 214,
      "userCount": 96,
      "release": "api@2026.11.17-1"
    }
  }
}`,
  },
  {
    id: "sig-ph-signup",
    source: "posthog",
    issueKey: "alert/mobile-signup",
    title: "Mobile signup funnel: step 2 conversion down 18 points",
    subject: "Insight · Signup funnel (Mobile Safari)",
    repo: "acme/storefront",
    severity: "high",
    environment: "production",
    events: 5,
    grouped: 5,
    firstSeen: "09:12",
    lastSeen: "1h ago",
    trend: [3, 4, 4, 5, 5, 4, 5, 5, 4, 5, 5, 5],
    decision: { kind: "opened", thread: HND_91 },
    reasoning: [
      "Down since storefront@2026.11.19-2 went out yesterday at 16:40, only on Mobile Safari, at the email step.",
      "No error in Sentry, so it needs analysis rather than a stack trace.",
      "No specialist charter covers funnel analysis or a UI bug, so I opened HND-91 and sent Analyst.",
    ],
    payload: `{
  "alert": "Mobile signup funnel",
  "breakdown": { "$browser": "Mobile Safari" },
  "step": 2,
  "conversion": { "before": 0.614, "after": 0.432 },
  "triggered_at": "2026-11-20T09:12:05Z"
}`,
  },
  {
    id: "sig-ch-backfill",
    source: "clickhouse",
    issueKey: "job/events_backfill",
    title: "events_backfill failed on partition 2026-10",
    subject: "Job events_backfill · table events_v2",
    repo: "acme/data-pipeline",
    severity: "high",
    environment: "production",
    events: 3,
    grouped: 3,
    firstSeen: "03:10",
    lastSeen: "2h ago",
    trend: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
    decision: { kind: "opened", thread: HND_85 },
    reasoning: [
      "The nightly job failed 3 times on the same partition with a NULL conversion error on session_id.",
      "The 2026-09 partition went through, so it's a data problem in October, not the job.",
      "Opened HND-85 and sent Analyst to find the null rows.",
    ],
    payload: `{
  "job": "events_backfill",
  "partition": "202610",
  "status": "failed",
  "error": "Code: 349. Cannot convert NULL value to non-Nullable type: while converting source column session_id",
  "failed_at": "2026-11-20T03:10:41Z"
}`,
  },
  {
    id: "sig-gh-e2e",
    source: "github",
    issueKey: "check_run/e2e",
    title: "CI failing on main: e2e/cart.spec.ts › badge count",
    subject: "acme/storefront · workflow ci.yml",
    repo: "acme/storefront",
    severity: "medium",
    environment: "ci",
    events: 9,
    grouped: 9,
    firstSeen: "08:15",
    lastSeen: "21m ago",
    trend: [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1],
    decision: {
      kind: "opened",
      thread: HND_83,
      routedTo: "qa",
      routedRule: "Flaky test",
    },
    reasoning: [
      "Same test failed 9 times today and passed on retry every time.",
      "A test that fails then passes on retry is QA's charter, so I handed it to QA instead of sending Fixer.",
      "Opened HND-83; QA's Smoke tester is rerunning it with tracing.",
    ],
    payload: `{
  "action": "completed",
  "check_run": {
    "name": "e2e (chromium)",
    "conclusion": "failure",
    "head_branch": "main",
    "output": { "title": "1 failed: cart.spec.ts:42 badge count" }
  }
}`,
  },
  {
    id: "sig-sentry-search",
    source: "sentry",
    issueKey: "API-8B7",
    title: "Transaction p95 regression: GET /v2/search 180ms → 2.4s",
    subject: "GET /v2/search · SearchRepo.query",
    repo: "acme/api",
    severity: "critical",
    environment: "production",
    events: 18_420,
    grouped: 6,
    firstSeen: "04:18",
    lastSeen: "6h ago",
    trend: [0, 0, 120, 410, 520, 488, 140, 12, 6, 4, 5, 4],
    decision: {
      kind: "opened",
      thread: HND_84,
      routedTo: "release",
      routedRule: "Error rate doubles after a deploy",
    },
    reasoning: [
      "p95 jumped six minutes after api@2026.11.19-3 deployed, and 5xx doubled with it.",
      "That matches Release's rule for errors doubling within 30 minutes of a deploy, so Release decided on the rollback first.",
      "Opened HND-84. Release rolled back with Omar's approval; the fix shipped in PR #309.",
    ],
    payload: `{
  "action": "triggered",
  "data": {
    "issue": {
      "shortId": "API-8B7",
      "title": "Transaction p95 regression: GET /v2/search",
      "issueType": "performance_p95_regression",
      "count": 18420,
      "release": "api@2026.11.19-3",
      "firstSeen": "2026-11-20T04:18:22Z"
    }
  }
}`,
  },
  {
    id: "sig-clerk-webhook",
    source: "clerk",
    issueKey: "webhook/svix-verify",
    title: "Webhook signature verification failures",
    subject: "user.created → /api/webhooks/clerk",
    repo: "acme/api",
    severity: "medium",
    environment: "staging",
    events: 46,
    grouped: 2,
    firstSeen: "Yesterday",
    lastSeen: "3h ago",
    trend: [4, 5, 3, 4, 4, 5, 3, 4, 4, 3, 4, 3],
    decision: { kind: "pending" },
    reasoning: [
      "Only staging, only since the signing secret was rotated on Tuesday.",
      "Fixing it means reading or rotating a secret, which agents can't do. Holding it for a human.",
    ],
    payload: `{
  "type": "message.attempt.failed",
  "data": {
    "eventType": "user.created",
    "endpoint": "https://staging.acme.dev/api/webhooks/clerk",
    "responseStatusCode": 401,
    "response": "invalid signature"
  }
}`,
  },
  {
    id: "sig-gh-advisory",
    source: "github",
    issueKey: "GHSA-8cf7-32gw",
    title: "Dependabot: critical advisory in jsonwebtoken < 9.0.3",
    subject: "acme/api · package.json",
    repo: "acme/api",
    severity: "critical",
    environment: "all",
    events: 1,
    grouped: 1,
    firstSeen: "09:02",
    lastSeen: "2h ago",
    trend: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    decision: {
      kind: "opened",
      thread: HND_92,
      routedTo: "security",
      routedRule: "CVE >= high",
    },
    reasoning: [
      "Critical advisory on a direct dependency used for session tokens.",
      "Matched the rule for Dependabot and CodeQL alerts at high or above, so I handed it to Security.",
      "Opened HND-92; Security gave its Vuln scanner a $2 cap to check exposure and test 9.0.3 against the auth suite.",
    ],
    payload: `{
  "action": "created",
  "alert": {
    "security_advisory": { "ghsa_id": "GHSA-8cf7-32gw", "severity": "critical" },
    "dependency": { "package": { "name": "jsonwebtoken" }, "manifest_path": "package.json" },
    "security_vulnerability": { "first_patched_version": { "identifier": "9.0.3" } }
  }
}`,
  },
  {
    id: "sig-gh-codeql",
    source: "github",
    issueKey: "codeql/js/clear-text-logging",
    title: "CodeQL: clear-text logging of sensitive information",
    subject: "acme/storefront#482 · src/payments/paystream.ts:88",
    repo: "acme/storefront",
    severity: "high",
    environment: "pull request",
    events: 1,
    grouped: 1,
    firstSeen: "11:12",
    lastSeen: "6m ago",
    trend: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    decision: {
      kind: "attached",
      thread: HND_88,
      routedTo: "security",
      routedRule: "CVE >= high",
    },
    reasoning: [
      "High-severity CodeQL alert on PR #482, which HND-88 opened.",
      "Security already has PR #482 from my hand-off, so I attached the alert to HND-88 and routed it to Security.",
      "Security's secret scanner found the same line: the raw Paystream token is logged at debug level.",
    ],
    payload: `{
  "action": "created",
  "alert": {
    "rule": { "id": "js/clear-text-logging", "security_severity_level": "high" },
    "most_recent_instance": {
      "ref": "refs/pull/482/head",
      "location": { "path": "src/payments/paystream.ts", "start_line": 88 }
    }
  }
}`,
  },
  {
    id: "sig-clerk-signin",
    source: "clerk",
    issueKey: "alert/failed-sign-ins",
    title: "Spike in failed sign-ins from 3 IP addresses",
    subject: "Sign-in attempts · password strategy",
    repo: "acme/storefront",
    severity: "medium",
    environment: "production",
    events: 412,
    grouped: 7,
    firstSeen: "10:58",
    lastSeen: "4m ago",
    trend: [0, 0, 0, 0, 0, 0, 0, 38, 92, 110, 95, 77],
    decision: { kind: "pending" },
    reasoning: [
      "Looks like credential stuffing, not a product bug.",
      "Security issues need a human decision before an agent acts, so I'm holding this for you.",
    ],
    payload: `{
  "alert": "failed_sign_ins",
  "window": "15m",
  "count": 412,
  "top_ips": ["185.220.101.4", "185.220.101.9", "45.141.84.12"],
  "strategy": "password"
}`,
  },
  {
    id: "sig-sentry-resize",
    source: "sentry",
    issueKey: "STOREFRONT-3A0",
    title: "ResizeObserver loop completed with undelivered notifications",
    subject: "/products/[slug] · Gallery",
    repo: "acme/storefront",
    severity: "low",
    environment: "production",
    events: 64,
    grouped: 1,
    firstSeen: "3 days ago",
    lastSeen: "12m ago",
    trend: [5, 6, 5, 4, 6, 5, 5, 6, 4, 5, 6, 5],
    decision: { kind: "below-threshold", note: "benign browser warning" },
    reasoning: [
      "Benign browser warning with no user impact and a flat rate for 3 days.",
      "Below the workspace threshold (100 events/hour or any user-facing error).",
    ],
    payload: `{
  "action": "triggered",
  "data": {
    "issue": {
      "shortId": "STOREFRONT-3A0",
      "title": "ResizeObserver loop completed with undelivered notifications",
      "level": "warning",
      "count": 64
    }
  }
}`,
  },
  {
    id: "sig-ch-disk",
    source: "clickhouse",
    issueKey: "alert/disk-usage",
    title: "Disk usage at 81% on ch-events-2",
    subject: "Node ch-events-2 · /var/lib/clickhouse",
    repo: "acme/data-pipeline",
    severity: "low",
    environment: "production",
    events: 2,
    grouped: 2,
    firstSeen: "06:00",
    lastSeen: "1h ago",
    trend: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    decision: { kind: "below-threshold", note: "under 85%" },
    reasoning: [
      "Growing 0.4% a day; at this rate it reaches 85% in about 10 days.",
      "Below the 85% threshold. I'll re-check if it climbs faster.",
    ],
    payload: `{
  "rule": "disk_usage",
  "host": "ch-events-2",
  "path": "/var/lib/clickhouse",
  "used_ratio": 0.81,
  "threshold": 0.85
}`,
  },
];
