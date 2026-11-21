// MOCK: HND-88, the flagship example thread. A Sentry alert on checkout opens
// it; the lead investigates, fixes and reviews with its own workers, and hands
// PR #482 to Security because it touches payments and a migration.

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
  MAYA,
  OMAR,
  specialist,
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
    status: "needs-you",
    activity: "Asked to mark PR #482 ready for review",
    lastActive: "1m ago",
    cost: 0.38,
  }),
  worker("investigator", LEAD_ID, {
    role: "Find the root cause",
    sandbox: "vm-7f3a · us-east-1",
    sessionId: "ses-investigator-88",
    status: "done",
    activity: "Found root cause: null currency on Paystream",
    lastActive: "6m ago",
    cost: 1.21,
  }),
  worker("fixer", LEAD_ID, {
    role: "Ship the fix as a pull request",
    sandbox: "vm-2c91 · us-east-1",
    sessionId: "ses-fixer-88",
    status: "working",
    activity: "Running bun test src/payments",
    activityElapsed: 41,
    lastActive: "now",
    cost: 1.53,
  }),
  worker("reviewer", LEAD_ID, {
    role: "Review the fix before it ships",
    sandbox: "vm-9e04 · us-east-1",
    sessionId: "ses-reviewer-88",
    status: "paused",
    activity: "Waiting for PR #482 to leave draft",
    lastActive: "2m ago",
    cost: 0.12,
  }),
  specialist("security", {
    role: "Audits risky diffs for vulns and secrets",
    status: "done",
    activity: "Reported 2 findings on PR #482",
    lastActive: "4m ago",
    cost: 0.13,
  }),
  worker("vuln-scanner", "security", {
    role: "Scan the diff for injection and dependency CVEs",
    sandbox: "vm-4d1b · us-east-1",
    sessionId: "ses-vuln-scanner-88",
    status: "done",
    activity: "Flagged pg CVE-2026-1123, patch available",
    lastActive: "5m ago",
    cost: 0.17,
  }),
  worker("secret-scanner", "security", {
    role: "Look for leaked tokens and credentials",
    sandbox: "vm-6a2e · us-east-1",
    sessionId: "ses-secret-scanner-88",
    status: "done",
    activity: "Found a Paystream token in a debug log",
    lastActive: "5m ago",
    cost: 0.11,
  }),
];

/** Everything attached to the thread, in the order it was linked. */
const links: ThreadLink[] = [
  {
    id: "link-sentry",
    kind: "signal",
    provider: "sentry",
    ref: "STOREFRONT-4F2",
    title: "TypeError: Cannot read properties of null (reading 'toUpperCase')",
    url: "https://acme.sentry.io/issues/STOREFRONT-4F2/",
    detail: "1,284 events",
    how: "opened this thread from the alert",
    at: "10:41",
    source: true,
  },
  {
    id: "link-release",
    kind: "release",
    provider: "vercel",
    ref: "dpl_8Kq2vT",
    title: "storefront@2026.11.20-1",
    url: "https://vercel.com/acme/storefront/deployments",
    detail: "Production · suspect release",
    how: "from the Sentry release",
    at: "10:41",
  },
  {
    id: "link-linear",
    kind: "ticket",
    provider: "linear",
    ref: "PAY-214",
    title: "Paystream saved cards missing currency",
    url: "https://linear.app/acme/issue/PAY-214/paystream-saved-cards-missing-currency",
    state: "In progress",
    linkedById: "maya",
    how: "linked manually",
    at: "10:46",
  },
  {
    id: "link-pr",
    kind: "pull-request",
    provider: "github",
    ref: "#482",
    title: "fix(payments): default null currency on Paystream path",
    url: "https://github.com/acme/storefront/pull/482",
    prNumber: 482,
    linkedById: "fixer",
    how: "opened the PR",
    at: "11:06",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "10:41",
    source: "sentry",
    issueKey: "STOREFRONT-4F2",
    title: "TypeError: Cannot read properties of null (reading 'toUpperCase')",
    label: "Sentry alert",
    context: "POST /api/checkout · formatAmount(src/payments/format.ts)",
    environment: "production",
    stats: [
      { label: "Events", value: "1,284" },
      { label: "Users affected", value: "312" },
      { label: "First seen", value: "10:37 today" },
      { label: "Release", value: "storefront@2026.11.20-1", mono: true },
    ],
  },
  {
    type: "event",
    id: "a2",
    at: "10:41",
    kind: "opened",
    text: "opened this thread from a Sentry alert",
  },
  {
    type: "message",
    id: "a3",
    at: "10:42",
    authorId: "orchestrator",
    body: "Triage: 500s started 4 minutes after release 2026.11.20-1 went out, only on POST /api/checkout. That release added the new Paystream provider path. Plan: 1) find the root cause, 2) ship a fix behind a draft PR, 3) confirm in staging. Budget cap is $10.",
  },
  {
    type: "delegation",
    id: "a4",
    at: "10:42",
    fromId: "orchestrator",
    toId: "investigator",
    task: "Find the root cause of the checkout 500s. Start from the Sentry stack trace and the diff of release 2026.11.20-1. Report back with the failing code path and evidence.",
  },
  {
    type: "event",
    id: "a5",
    at: "10:43",
    actorId: "maya",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "event",
    id: "a5b",
    at: "10:46",
    actorId: "maya",
    kind: "linked",
    text: "linked Linear ticket `PAY-214`",
  },
  {
    type: "update",
    id: "a6",
    at: "10:51",
    authorId: "investigator",
    summary:
      "Root cause found: the Paystream adapter returns `currency: null` for saved cards, and `formatAmount` calls `currency.toUpperCase()` without a fallback. Reproduced locally with a saved-card fixture.",
    facts: [
      { label: "Root cause", value: "null currency on Paystream path" },
      {
        label: "Files",
        value: "src/payments/paystream.ts, src/payments/format.ts",
        mono: true,
        paths: true,
      },
      { label: "Introduced in", value: "a91c2e7", mono: true },
      { label: "Confidence", value: "High, reproduced 5/5" },
    ],
  },
  {
    type: "event",
    id: "a7",
    at: "10:51",
    actorId: "investigator",
    kind: "status",
    text: "finished its task",
  },
  {
    type: "delegation",
    id: "a8",
    at: "10:52",
    fromId: "orchestrator",
    toId: "fixer",
    task: "Default the currency to the merchant's settlement currency on the Paystream path, backfill the 37 orders stored with a null currency, and open a draft PR with a regression test.",
  },
  {
    type: "approval",
    id: "a9",
    at: "10:58",
    authorId: "fixer",
    question: "Run the DB migration in staging?",
    detail:
      "Backfills currency on 37 orders where it is null. Reversible: the down migration restores the nulls.",
    state: "approved",
    resolvedBy: YOU_ID,
  },
  {
    type: "pr",
    id: "a10",
    at: "11:06",
    authorId: "fixer",
    number: 482,
    title: "fix(payments): default null currency on Paystream path",
    branch: "handoff/hnd-88-null-currency",
    additions: 64,
    deletions: 9,
    files: 4,
    state: "draft",
    checks: { done: 5, total: 7, state: "running" },
  },
  {
    type: "delegation",
    id: "a10b",
    at: "11:07",
    fromId: "orchestrator",
    toId: "reviewer",
    task: "Review PR #482 once it leaves draft: check the migration is reversible and the regression test covers saved cards.",
  },
  {
    type: "message",
    id: "a11",
    at: "11:08",
    authorId: YOU_ID,
    body: "@investigator why did this only show up after the deploy? Saved cards existed before.",
  },
  {
    type: "event",
    id: "a12",
    at: "11:08",
    kind: "routed",
    actorId: "investigator",
    text: "was asked a question",
  },
  {
    type: "message",
    id: "a13",
    at: "11:09",
    authorId: "investigator",
    body: "Before the deploy, saved cards went through the Stripe path, which always sets currency. Release 2026.11.20-1 routed saved cards to Paystream behind the `paystream_saved_cards` flag at 100%, and Paystream omits currency for tokenised cards.",
  },
  {
    type: "handoff",
    id: "a10c",
    at: "11:10",
    fromId: LEAD_ID,
    toId: "security",
    task: "Audit PR #482: it touches payments and a migration.",
    reason: "Matched rule: Risky change (payments, migration)",
    scope: ["Secrets", "SQL injection", "Dependency CVEs"],
    budget: 3,
  },
  {
    type: "event",
    id: "a10d",
    at: "11:10",
    actorId: "security",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "delegation",
    id: "a10e",
    at: "11:10",
    fromId: "security",
    toId: "vuln-scanner",
    task: "Scan the PR #482 diff and the migration for injection risks, and check every changed dependency against known CVEs.",
  },
  {
    type: "delegation",
    id: "a10f",
    at: "11:11",
    fromId: "security",
    toId: "secret-scanner",
    task: "Look for tokens, keys and credentials in the PR #482 diff, including log statements and test fixtures.",
  },
  {
    type: "update",
    id: "a10g",
    at: "11:13",
    authorId: "vuln-scanner",
    summary:
      "The migration uses parameterised queries only, so no injection path. One dependency issue: `pg` is pinned to a version affected by CVE-2026-1123.",
    facts: [
      { label: "Injection", value: "None found, 3 queries checked" },
      { label: "Dependency", value: "pg@8.11.2 · CVE-2026-1123", mono: true },
      { label: "Fix", value: "Patch available in pg@8.11.5" },
    ],
  },
  {
    type: "report",
    id: "a10h",
    at: "11:14",
    authorId: "security",
    toId: LEAD_ID,
    verdict: "action-needed",
    summary:
      "No injection risk in the migration. One finding should be fixed before merge, the other can be tracked separately.",
    findings: [
      {
        id: "f-token-log",
        severity: "medium",
        title: "Raw Paystream token logged at debug level",
        detail:
          "The new error path logs the full charge response, including the card token.",
        ref: "src/payments/paystream.ts:88",
      },
      {
        id: "f-pg-cve",
        severity: "low",
        title: "pg pinned to a version with CVE-2026-1123 (patch available)",
        ref: "package.json",
      },
    ],
    cost: 0.41,
  },
  {
    type: "message",
    id: "a10i",
    at: "11:15",
    authorId: LEAD_ID,
    body: "Reviewed Security's report. Asked @fixer to drop the debug log; the CVE is tracked separately.",
  },
  {
    type: "approval",
    id: "a14",
    at: "11:16",
    authorId: "orchestrator",
    question: "Mark PR #482 ready and request review from @maya?",
    detail:
      "Unit and integration checks are green so far; the regression test reproduces the original 500.",
    state: "pending",
    outcome: {
      approvedWorking: "Marking PR #482 ready for review",
      approvedReply:
        "Done. PR #482 is ready for review and @maya has been requested.",
      deniedReply:
        "Understood. Leaving #482 as a draft until the e2e checks finish.",
      opensPrNumber: 482,
    },
  },
];

const transcripts: Record<string, SessionItem[]> = {
  investigator: [
    {
      type: "message",
      id: "s1",
      authorId: "orchestrator",
      text: "Find the root cause of the checkout 500s. Start from the Sentry stack trace and the diff of release 2026.11.20-1.",
    },
    {
      type: "thought",
      id: "s2",
      text: "The stack trace ends in formatAmount. I'll check what changed in the release around payments.",
    },
    {
      type: "tool-call",
      id: "s3",
      tool: "Bash",
      command: "git diff v2026.11.19..v2026.11.20-1 --stat -- src/payments",
    },
    {
      type: "tool-result",
      id: "s4",
      exitCode: 0,
      output:
        " src/payments/paystream.ts | 142 +++++++++++++\n src/payments/router.ts    |  18 +-\n 2 files changed, 151 insertions(+), 9 deletions(-)",
    },
    {
      type: "tool-call",
      id: "s5",
      tool: "Read",
      command: "src/payments/paystream.ts:23-28",
    },
    {
      type: "tool-result",
      id: "s6",
      output:
        'const toCharge = (res: PaystreamChargeResponse): Charge => ({\n  id: res.id,\n  amount: res.amount,\n  currency: res.card?.currency ?? null,\n  provider: "paystream",\n});',
    },
    {
      type: "thought",
      id: "s7",
      text: "Tokenised cards have no `card.currency`, so this returns null. formatAmount does not guard against that.",
    },
    {
      type: "tool-call",
      id: "s8",
      tool: "Bash",
      command: "bun test src/payments --filter saved-card",
    },
    {
      type: "tool-result",
      id: "s9",
      exitCode: 1,
      output:
        "✗ formats a saved-card charge\n  TypeError: Cannot read properties of null (reading 'toUpperCase')\n    at formatAmount (src/payments/format.ts:18:33)\n\n0 pass · 1 fail",
    },
    {
      type: "message",
      id: "s10",
      authorId: "investigator",
      text: "Reproduced. Root cause is the null currency on the Paystream path. Posting the summary to the thread.",
    },
  ],
  fixer: [
    {
      type: "message",
      id: "f1",
      authorId: "orchestrator",
      text: "Default the currency to the merchant's settlement currency on the Paystream path, backfill the null orders, open a draft PR with a regression test.",
    },
    {
      type: "thought",
      id: "f2",
      text: "Fix at the adapter boundary so nothing downstream sees a null currency. Then add a migration for the 37 stored orders.",
    },
    {
      type: "tool-call",
      id: "f3",
      tool: "Edit",
      command: "src/payments/paystream.ts",
    },
    {
      type: "tool-result",
      id: "f4",
      output:
        "-    currency: res.card?.currency ?? null,\n+    currency: res.card?.currency ?? merchant.settlementCurrency,",
    },
    {
      type: "tool-call",
      id: "f5",
      tool: "Bash",
      command: "bun run db:migrate --env staging",
    },
    {
      type: "tool-result",
      id: "f6",
      exitCode: 0,
      output:
        "→ 20261120_backfill_order_currency\n  updated 37 rows\n✓ migration applied (staging)",
    },
    {
      type: "tool-call",
      id: "f7",
      tool: "Bash",
      command: "bun test src/payments",
    },
    {
      type: "tool-result",
      id: "f8",
      exitCode: 0,
      output: "✓ 48 pass · 0 fail (2.4s)",
    },
    {
      type: "tool-call",
      id: "f9",
      tool: "Bash",
      command:
        'gh pr create --draft --title "fix(payments): default null currency on Paystream path"',
    },
    {
      type: "tool-result",
      id: "f10",
      exitCode: 0,
      output: "https://github.com/acme/storefront/pull/482",
    },
    {
      type: "thought",
      id: "f11",
      text: "Waiting on the e2e checks. Meanwhile, add a guard in formatAmount too so a future provider can't break checkout the same way.",
    },
  ],
  reviewer: [
    {
      type: "message",
      id: "r1",
      authorId: "orchestrator",
      text: "Review PR #482 once it leaves draft: check the migration is reversible and the regression test covers saved cards.",
    },
    {
      type: "tool-call",
      id: "r2",
      tool: "Bash",
      command: "gh pr view 482 --json isDraft,statusCheckRollup",
    },
    {
      type: "tool-result",
      id: "r3",
      exitCode: 0,
      output: '{ "isDraft": true, "checks": "5/7 passing" }',
    },
    {
      type: "thought",
      id: "r4",
      text: "Still a draft with checks running. Pausing until it is marked ready.",
    },
  ],
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Sentry spike on POST /api/checkout right after release 2026.11.20-1. Split into investigate → fix → verify.",
    },
    {
      type: "message",
      id: "o2",
      authorId: "orchestrator",
      text: "Delegated root cause to @investigator, then the fix to @fixer. Watching checks on PR #482.",
    },
  ],
  security: [
    {
      type: "message",
      id: "sc1",
      authorId: LEAD_ID,
      text: "Audit PR #482: it touches payments and a migration. Scope: secrets, SQL injection, dependency CVEs. Cap $3.",
    },
    {
      type: "thought",
      id: "sc2",
      text: "Two independent checks: the diff and dependencies for vulns, and the diff for secrets. Run them in parallel.",
    },
    {
      type: "message",
      id: "sc3",
      authorId: "security",
      text: "Delegated to @vuln-scanner and @secret-scanner. Will report back to Handoff with findings.",
    },
  ],
  "vuln-scanner": [
    {
      type: "message",
      id: "vs1",
      authorId: "security",
      text: "Scan the PR #482 diff and the migration for injection risks, and check every changed dependency against known CVEs.",
    },
    {
      type: "tool-call",
      id: "vs2",
      tool: "Bash",
      command:
        "gh pr diff 482 -- migrations/ src/payments/ | semgrep --config p/sql-injection -",
    },
    {
      type: "tool-result",
      id: "vs3",
      exitCode: 0,
      output: "Ran 41 rules on 3 files: 0 findings.",
    },
    {
      type: "tool-call",
      id: "vs4",
      tool: "Bash",
      command:
        "bun audit --json | jq '.advisories[] | {module, cves, patched}'",
    },
    {
      type: "tool-result",
      id: "vs5",
      exitCode: 0,
      output:
        '{ "module": "pg", "cves": ["CVE-2026-1123"], "patched": ">=8.11.5" }',
    },
    {
      type: "message",
      id: "vs6",
      authorId: "vuln-scanner",
      text: "No injection path. pg@8.11.2 is affected by CVE-2026-1123; 8.11.5 fixes it.",
    },
  ],
  "secret-scanner": [
    {
      type: "message",
      id: "ss1",
      authorId: "security",
      text: "Look for tokens, keys and credentials in the PR #482 diff, including log statements and test fixtures.",
    },
    {
      type: "tool-call",
      id: "ss2",
      tool: "Bash",
      command: "gitleaks detect --log-opts='origin/main..HEAD' --no-banner",
    },
    {
      type: "tool-result",
      id: "ss3",
      exitCode: 0,
      output: "no leaks found",
    },
    {
      type: "thought",
      id: "ss4",
      text: "No committed secrets. Now check what the new code logs at runtime: tokens can leak through logs too.",
    },
    {
      type: "tool-call",
      id: "ss5",
      tool: "Read",
      command: "src/payments/paystream.ts:86-90",
    },
    {
      type: "tool-result",
      id: "ss6",
      output:
        'if (!res.card?.currency) {\n  logger.debug("paystream charge without currency", { res });\n}',
    },
    {
      type: "message",
      id: "ss7",
      authorId: "secret-scanner",
      text: "Line 88 logs the whole charge response at debug level, which includes the raw card token. Should log the charge id only.",
    },
  ],
};

/** Canned replies when someone @mentions an agent in the mock. */
const replies: Record<string, string> = {
  orchestrator:
    "On it. Current plan: wait for e2e checks on #482, then ask you to mark it ready. Spend so far is within budget.",
  investigator:
    "Checked again: no other provider returns a null currency. Only Paystream tokenised cards hit this path.",
  fixer:
    "I'm adding a guard in formatAmount now; I'll push it to #482 in a few minutes.",
  reviewer:
    "I'll start as soon as #482 leaves draft. The migration already has a down step, so that part looks safe.",
  security:
    "Only the debug log blocks the merge. The pg CVE needs network access to a malicious server, so tracking it separately is fine.",
  "vuln-scanner": "Re-checked: no other changed dependency has a known CVE.",
  "secret-scanner":
    "Nothing else in the diff looks like a credential. The fixture tokens are test-mode placeholders.",
};

export const hnd88: ThreadFixture = {
  detail: {
    id: "hnd-88",
    key: "HND-88",
    title: "Checkout returns 500 after deploy",
    status: "progress",
    opened: "Today, 10:41",
    repo: "acme/storefront",
    source: { icon: "sentry", label: "Sentry", issueKey: "STOREFRONT-4F2" },
    budget: { used: sumAgentCost(agents), limit: 10 },
    participants: [VIEWER, MAYA, OMAR, ...agents],
  },
  list: {
    status: "needs-you",
    source: "sentry",
    sourceRef: "STOREFRONT-4F2",
    lastUpdate: {
      authorId: LEAD_ID,
      text: "Mark PR #482 ready and request review from @maya?",
    },
    updatedMinutesAgo: 2,
    unread: true,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-fixer-88": {
      sandbox: {
        vm: "vm-2c91",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "21m",
      },
      lastActivity: "Adding a null guard to formatAmount while e2e checks run",
    },
    "ses-investigator-88": {
      sandbox: {
        vm: "vm-7f3a",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 9m",
      },
      lastActivity: "Answered: why the bug only appeared after the deploy",
    },
    "ses-reviewer-88": {
      sandbox: {
        vm: "vm-9e04",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "4m",
      },
    },
    "ses-vuln-scanner-88": {
      sandbox: {
        vm: "vm-4d1b",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "ran 3m",
      },
    },
    "ses-secret-scanner-88": {
      sandbox: {
        vm: "vm-6a2e",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "ran 3m",
      },
    },
  },
};
