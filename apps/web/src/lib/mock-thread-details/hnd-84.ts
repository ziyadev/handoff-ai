// MOCK: HND-84. A p95 spike on /v2/search right after an API deploy matches
// Release's rule, so the lead hands it the rollback. Release's captain rolls
// back with Omar's approval and Release reports "clear"; the lead then sends
// Investigator and Fixer to fix the slow query, and PR #309 ships. Done.

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
  OMAR,
  specialist,
  sumAgentCost,
  worker,
} from "#/lib/mock-thread-details/shared.ts";
import type {
  Activity,
  AgentParticipant,
  SessionItem,
  ThreadLink,
} from "#/lib/thread-types.ts";

const agents: AgentParticipant[] = [
  lead({
    status: "done",
    activity: "Closed: PR #309 shipped, p95 at 176ms",
    lastActive: "5h ago",
    cost: 0.31,
  }),
  specialist("release", {
    role: "Decides on and runs the rollback",
    status: "done",
    activity: "Reported the rollback as clear",
    lastActive: "6h ago",
    cost: 0.09,
  }),
  worker("release-captain", "release", {
    role: "Compare releases and roll back",
    sandbox: "vm-3e9c · us-east-1",
    sessionId: "ses-release-captain-84",
    status: "done",
    activity: "Rolled back to api@2026.11.19-2",
    lastActive: "6h ago",
    cost: 0.58,
  }),
  worker("investigator", LEAD_ID, {
    role: "Find why the tag filter is slow",
    sandbox: "vm-8b12 · us-east-1",
    sessionId: "ses-investigator-84",
    status: "done",
    activity: "Found a sequential scan on products.tags",
    lastActive: "6h ago",
    cost: 0.92,
  }),
  worker("fixer", LEAD_ID, {
    role: "Ship the query fix as a pull request",
    sandbox: "vm-4c03 · us-east-1",
    sessionId: "ses-fixer-84",
    status: "done",
    activity: "Opened PR #309, 12/12 checks passing",
    lastActive: "5h ago",
    cost: 1.1,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-sentry",
    kind: "signal",
    provider: "sentry",
    ref: "API-8B7",
    title: "Transaction p95 regression: GET /v2/search",
    url: "https://acme.sentry.io/issues/API-8B7/",
    detail: "18,420 events",
    how: "opened this thread from the alert",
    at: "04:31",
    source: true,
  },
  {
    id: "link-release",
    kind: "release",
    provider: "github",
    ref: "api@2026.11.19-3",
    title: "api@2026.11.19-3",
    url: "https://github.com/acme/api/releases/tag/api%402026.11.19-3",
    detail: "Rolled back at 04:46",
    how: "from the Sentry release",
    at: "04:31",
  },
  {
    id: "link-pr-305",
    kind: "pull-request",
    provider: "github",
    ref: "#305",
    title: "feat(search): filter products by tag",
    url: "https://github.com/acme/api/pull/305",
    state: "Merged",
    linkedById: "release-captain",
    how: "linked it as the suspect change",
    at: "04:39",
  },
  {
    id: "link-pr-309",
    kind: "pull-request",
    provider: "github",
    ref: "#309",
    title: "fix(search): GIN index for the tag filter",
    url: "https://github.com/acme/api/pull/309",
    prNumber: 309,
    state: "Merged",
    linkedById: "fixer",
    how: "opened the PR",
    at: "05:41",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "04:30",
    source: "sentry",
    issueKey: "API-8B7",
    title: "Transaction p95 regression: GET /v2/search 180ms → 2.4s",
    label: "Sentry alert",
    context: "GET /v2/search · SearchRepo.query(src/search/repo.ts)",
    environment: "production",
    stats: [
      { label: "Events", value: "18,420" },
      { label: "Users affected", value: "2,941" },
      { label: "First seen", value: "04:18 today" },
      { label: "Release", value: "api@2026.11.19-3", mono: true },
    ],
  },
  {
    type: "event",
    id: "a2",
    at: "04:31",
    kind: "opened",
    text: "opened this thread from a Sentry alert",
  },
  {
    type: "message",
    id: "a3",
    at: "04:31",
    authorId: LEAD_ID,
    body: "Triage: p95 on GET /v2/search went from 180ms to 2.4s at 04:18, six minutes after api@2026.11.19-3 deployed, and 5xx doubled with it. That matches Release's rule (error rate doubles within 30 minutes of a deploy), so Release decides on a rollback first. Root cause comes after traffic is safe. Budget cap is $10.",
  },
  {
    type: "handoff",
    id: "a4",
    at: "04:31",
    fromId: LEAD_ID,
    toId: "release",
    task: "Decide whether to roll back api@2026.11.19-3, and do it if so.",
    reason:
      "Matched rule: error rate doubles within 30 minutes of a deploy (Release)",
    scope: ["Deploys", "Rollbacks"],
    budget: 4,
  },
  {
    type: "event",
    id: "a5",
    at: "04:31",
    actorId: "release",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "delegation",
    id: "a6",
    at: "04:32",
    fromId: "release",
    toId: "release-captain",
    task: "Compare api@2026.11.19-3 with -2: error rate, p95 and what changed. Prepare a rollback to -2 and wait for approval before running it.",
  },
  {
    type: "event",
    id: "a7",
    at: "04:36",
    actorId: "omar",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "update",
    id: "a8",
    at: "04:39",
    authorId: "release-captain",
    summary:
      "Release -3 has 4 PRs; only #305 touches search (a new tag filter). p95 is at 2.4s and 5xx at 1.8% since the deploy. There are no migrations between -2 and -3, so rolling back is safe.",
    facts: [
      { label: "Release", value: "api@2026.11.19-3", mono: true },
      { label: "p95", value: "180ms → 2,410ms" },
      { label: "5xx", value: "0.04% → 1.8%" },
      { label: "Suspect", value: "#305 · filter products by tag" },
      { label: "Migrations", value: "None between -2 and -3" },
    ],
  },
  {
    type: "approval",
    id: "a9",
    at: "04:40",
    authorId: "release",
    question: "Roll back api to 2026.11.19-2?",
    detail:
      "Redeploys the previous image; no migrations to undo. Takes about 3 minutes. #305 and three unrelated PRs leave production until a fix ships.",
    state: "approved",
    resolvedBy: "omar",
  },
  {
    type: "update",
    id: "a10",
    at: "04:52",
    authorId: "release-captain",
    summary:
      "Rolled back. api@2026.11.19-2 has served 100% of traffic since 04:46. p95 is back to 182ms and 5xx to 0.04%.",
    facts: [
      { label: "Serving", value: "api@2026.11.19-2", mono: true },
      { label: "p95", value: "182ms" },
      { label: "5xx", value: "0.04%" },
    ],
  },
  {
    type: "report",
    id: "a11",
    at: "04:58",
    authorId: "release",
    toId: LEAD_ID,
    verdict: "clear",
    summary:
      "Rolled back to api@2026.11.19-2. Latency and errors have been at baseline for 12 minutes. The cause is still in #305, so -3 stays out of production until it's fixed.",
    findings: [
      {
        id: "f-baseline",
        severity: "info",
        title: "p95 and 5xx back to baseline after the rollback",
        detail: "p95 182ms, 5xx 0.04%, steady since 04:46.",
      },
      {
        id: "f-305",
        severity: "medium",
        title: "#305 can't be re-released as is",
        detail:
          "Its tag filter is the only search change in -3. Re-release only with a fix.",
        ref: "src/search/repo.ts",
      },
    ],
    cost: 0.67,
  },
  {
    type: "message",
    id: "a12",
    at: "05:00",
    authorId: LEAD_ID,
    body: "Thanks, Release. Traffic is safe. Now fixing #305 so the other three PRs can go back out: @investigator finds why the tag filter is slow, then @fixer ships the fix.",
  },
  {
    type: "delegation",
    id: "a13",
    at: "05:00",
    fromId: LEAD_ID,
    toId: "investigator",
    task: "Find why the tag filter from #305 makes GET /v2/search slow. Use EXPLAIN on a snapshot in your sandbox; don't query production.",
  },
  {
    type: "update",
    id: "a14",
    at: "05:14",
    authorId: "investigator",
    summary:
      "The filter flattens the tags array and matches it with `array_to_string(tags, ',') ILIKE '%' || $1 || '%'`, which can't use an index, so every search scans all 2.1M products. Filtering with `tags @> ARRAY[$1]` on a GIN index takes the same query from 2,180ms to 3ms on a snapshot.",
    facts: [
      { label: "Plan", value: "Seq Scan on products (2.1M rows)" },
      {
        label: "Query",
        value: "array_to_string(tags, ',') ILIKE ...",
        mono: true,
      },
      { label: "Fix", value: "GIN index on tags, filter with @>" },
      {
        label: "Files",
        value: "src/search/repo.ts",
        mono: true,
        paths: true,
      },
      { label: "Snapshot", value: "2,180ms → 3ms" },
    ],
  },
  {
    type: "delegation",
    id: "a15",
    at: "05:15",
    fromId: LEAD_ID,
    toId: "fixer",
    task: "Switch the tag filter to `tags @> ARRAY[$1]` with a GIN index, add the index in a concurrent migration, and open a PR with a test.",
  },
  {
    type: "approval",
    id: "a16",
    at: "05:28",
    authorId: "fixer",
    question: "Run the index migration in staging?",
    detail:
      "CREATE INDEX CONCURRENTLY on products.tags. No table lock; about 40 seconds on staging.",
    state: "approved",
    resolvedBy: "omar",
  },
  {
    type: "pr",
    id: "a17",
    at: "05:41",
    authorId: "fixer",
    number: 309,
    title: "fix(search): GIN index for the tag filter",
    branch: "handoff/hnd-84-search-tag-index",
    additions: 48,
    deletions: 11,
    files: 3,
    state: "open",
    checks: { done: 12, total: 12, state: "passing" },
  },
  {
    type: "message",
    id: "a18",
    at: "05:42",
    authorId: LEAD_ID,
    body: "#309 adds a migration, but it only creates an index concurrently: no data change, no auth or payments. Omar already approved it on staging, so I'm not handing it to Security.",
  },
  {
    type: "message",
    id: "a19",
    at: "05:55",
    authorId: "omar",
    body: "Merged #309 and shipped it with the other three PRs in api@2026.11.20-1.",
  },
  {
    type: "message",
    id: "a20",
    at: "05:58",
    authorId: LEAD_ID,
    body: "PR #309 merged and shipped in api@2026.11.20-1. p95 has been at 176ms for 15 minutes. Closing.",
  },
  {
    type: "event",
    id: "a21",
    at: "05:58",
    actorId: LEAD_ID,
    kind: "status",
    text: "moved the thread to Done",
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Latency spike six minutes after a deploy, errors doubled. Users first: Release owns rollbacks. Root cause after.",
    },
    {
      type: "message",
      id: "o2",
      authorId: LEAD_ID,
      text: "Handed the rollback to @release. Will fix #305 once traffic is safe.",
    },
    {
      type: "thought",
      id: "o3",
      text: "Release reported clear. #305 is the only search change; send Investigator, then Fixer.",
    },
  ],
  release: [
    {
      type: "message",
      id: "rl1",
      authorId: LEAD_ID,
      text: "Decide whether to roll back api@2026.11.19-3, and do it if so. Cap $4.",
    },
    {
      type: "thought",
      id: "rl2",
      text: "Rollbacks always wait for a human. Have the captain prepare one with evidence, then ask the on-call.",
    },
    {
      type: "message",
      id: "rl3",
      authorId: "release",
      text: "Sent @release-captain to compare -3 with -2 and prepare the rollback. Asking @omar to approve it.",
    },
  ],
  "release-captain": [
    {
      type: "message",
      id: "rc1",
      authorId: "release",
      text: "Compare api@2026.11.19-3 with -2 and prepare a rollback to -2. Wait for approval.",
    },
    {
      type: "tool-call",
      id: "rc2",
      tool: "Bash",
      command:
        "gh api repos/acme/api/compare/api@2026.11.19-2...api@2026.11.19-3 --jq '.commits[].commit.message' | head -4",
    },
    {
      type: "tool-result",
      id: "rc3",
      exitCode: 0,
      output:
        "feat(search): filter products by tag (#305)\nchore: bump pino to 9.6 (#306)\nfix(orders): include tax in CSV export (#304)\ndocs: webhook retry policy (#303)",
    },
    {
      type: "tool-call",
      id: "rc4",
      tool: "Bash",
      command:
        "ls migrations/ | sort | tail -2 && git diff api@2026.11.19-2 api@2026.11.19-3 --stat -- migrations/",
    },
    {
      type: "tool-result",
      id: "rc5",
      exitCode: 0,
      output:
        "0047_orders_tax.sql\n0048_partner_webhooks.sql\n(no changes in migrations/)",
    },
    {
      type: "message",
      id: "rc6",
      authorId: "omar",
      text: "Approved, go.",
    },
    {
      type: "tool-call",
      id: "rc7",
      tool: "Bash",
      command: "deployctl rollback api --to api@2026.11.19-2 --wait",
    },
    {
      type: "tool-result",
      id: "rc8",
      exitCode: 0,
      output:
        "→ rolling 24 pods to api@2026.11.19-2\n✓ 24/24 healthy (2m 51s)\n✓ api@2026.11.19-2 serving 100%",
    },
    {
      type: "message",
      id: "rc9",
      authorId: "release-captain",
      text: "Rolled back at 04:46. p95 182ms, 5xx 0.04%.",
    },
  ],
  investigator: [
    {
      type: "message",
      id: "iv1",
      authorId: LEAD_ID,
      text: "Find why the tag filter from #305 makes GET /v2/search slow. EXPLAIN on a snapshot only.",
    },
    {
      type: "tool-call",
      id: "iv2",
      tool: "Bash",
      command:
        "psql $SNAPSHOT_URL -c \"EXPLAIN ANALYZE SELECT id FROM products WHERE array_to_string(tags, ',') ILIKE '%outdoor%' LIMIT 50\"",
    },
    {
      type: "tool-result",
      id: "iv3",
      exitCode: 0,
      output:
        "Limit (actual time=2179.8..2180.1 rows=50)\n  -> Seq Scan on products (rows=2104311)\n       Filter: (array_to_string(tags, ','::text) ~~* '%outdoor%'::text)\nExecution Time: 2180.4 ms",
    },
    {
      type: "thought",
      id: "iv4",
      text: "A leading-wildcard ILIKE on a flattened array can't use any index. tags is already text[], so containment on a GIN index fits better than trigram search. Try it on the sandbox snapshot.",
    },
    {
      type: "tool-call",
      id: "iv5",
      tool: "Bash",
      command:
        'psql $SNAPSHOT_URL -c "CREATE INDEX products_tags_gin ON products USING gin (tags)" -c "EXPLAIN ANALYZE SELECT id FROM products WHERE tags @> ARRAY[\'outdoor\'] LIMIT 50"',
    },
    {
      type: "tool-result",
      id: "iv6",
      exitCode: 0,
      output:
        "Limit (actual time=2.6..2.9 rows=50)\n  -> Bitmap Heap Scan on products\n       -> Bitmap Index Scan on products_tags_gin\nExecution Time: 3.1 ms",
    },
    {
      type: "message",
      id: "iv7",
      authorId: "investigator",
      text: "Seq scan from the ILIKE. A GIN index with @> gets it to 3ms.",
    },
  ],
  fixer: [
    {
      type: "message",
      id: "f1",
      authorId: LEAD_ID,
      text: "Switch the tag filter to `tags @> ARRAY[$1]` with a GIN index in a concurrent migration, and open a PR with a test.",
    },
    {
      type: "tool-call",
      id: "f2",
      tool: "Write",
      command: "migrations/0049_products_tags_gin.sql",
    },
    {
      type: "tool-result",
      id: "f3",
      output:
        "-- no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS products_tags_gin\n  ON products USING gin (tags);",
    },
    {
      type: "tool-call",
      id: "f4",
      tool: "Bash",
      command: "bun run db:migrate --env staging",
    },
    {
      type: "tool-result",
      id: "f5",
      exitCode: 0,
      output: "→ 0049_products_tags_gin\n✓ migration applied (staging, 41s)",
    },
    {
      type: "tool-call",
      id: "f6",
      tool: "Bash",
      command: "bun test src/search",
    },
    {
      type: "tool-result",
      id: "f7",
      exitCode: 0,
      output: "✓ 37 pass · 0 fail (1.9s)",
    },
    {
      type: "tool-call",
      id: "f8",
      tool: "Bash",
      command:
        'gh pr create --title "fix(search): GIN index for the tag filter"',
    },
    {
      type: "tool-result",
      id: "f9",
      exitCode: 0,
      output: "https://github.com/acme/api/pull/309",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "Closed. The rollback took 3 minutes and #309 shipped about an hour later. Nothing else is open.",
  release:
    "The rollback is complete and -3 is retired. api@2026.11.20-1 is the current release.",
  "release-captain":
    "Rollback ran at 04:46 and finished in under 3 minutes. No pods failed health checks.",
  investigator:
    "Only the tag filter was slow. The rest of the search query uses existing indexes.",
  fixer: "#309 is merged. The index took 41 seconds on staging.",
};

export const hnd84: ThreadFixture = {
  detail: {
    id: "hnd-84",
    key: "HND-84",
    title: "Roll back api@2026.11.19-3: p95 spike on /v2/search",
    status: "done",
    opened: "Today, 04:31",
    repo: "acme/api",
    source: { icon: "sentry", label: "Sentry", issueKey: "API-8B7" },
    budget: { used: sumAgentCost(agents), limit: 10 },
    participants: [OMAR, ...agents],
  },
  list: {
    status: "done",
    source: "sentry",
    sourceRef: "API-8B7",
    lastUpdate: {
      authorId: LEAD_ID,
      text: "PR #309 merged and shipped. p95 back to 176ms. Closing.",
    },
    updatedMinutesAgo: 320,
    unread: false,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-release-captain-84": {
      sandbox: {
        vm: "vm-3e9c",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "ran 24m",
      },
    },
    "ses-investigator-84": {
      sandbox: {
        vm: "vm-8b12",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 14m",
      },
    },
    "ses-fixer-84": {
      sandbox: {
        vm: "vm-4c03",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 26m",
      },
    },
  },
};
