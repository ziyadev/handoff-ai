// MOCK: HND-87. Omar asks for a rate limit on the public webhooks endpoint
// (GitHub issue acme/api#311). Fixer ships a token-bucket middleware, the
// lead considers Security and declines the hand-off with its reasoning, and
// Reviewer approves with two values left for Omar to decide.

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
  OMAR,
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
    activity: "Handed PR #317 to Omar for the limit values",
    lastActive: "26m ago",
    cost: 0.22,
  }),
  worker("fixer", LEAD_ID, {
    role: "Ship the rate limiter as a pull request",
    sandbox: "vm-0b6d · us-east-1",
    sessionId: "ses-fixer-87",
    status: "done",
    activity: "Opened PR #317, 9/9 checks passing",
    lastActive: "57m ago",
    cost: 1.88,
  }),
  worker("reviewer", LEAD_ID, {
    role: "Review the rate limiter before it ships",
    sandbox: "vm-e3a8 · us-east-1",
    sessionId: "ses-reviewer-87",
    status: "needs-you",
    activity: "Waiting on @omar: burst size and Retry-After",
    lastActive: "26m ago",
    cost: 0.41,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-issue",
    kind: "issue",
    provider: "github",
    ref: "acme/api#311",
    title: "Rate-limit POST /v1/webhooks/inbound per workspace",
    url: "https://github.com/acme/api/issues/311",
    state: "Open",
    linkedById: "omar",
    how: "opened this thread from the issue",
    at: "09:05",
    source: true,
  },
  {
    id: "link-pr",
    kind: "pull-request",
    provider: "github",
    ref: "#317",
    title: "feat(webhooks): token-bucket rate limit per workspace",
    url: "https://github.com/acme/api/pull/317",
    prNumber: 317,
    linkedById: "fixer",
    how: "opened the PR",
    at: "10:21",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "09:05",
    source: "github",
    label: "GitHub issue",
    issueKey: "acme/api#311",
    title: "Rate-limit POST /v1/webhooks/inbound per workspace",
    context: "acme/api · opened by Omar",
    environment: "open",
    stats: [
      { label: "Repository", value: "acme/api", mono: true },
      { label: "Endpoint", value: "POST /v1/webhooks/inbound", mono: true },
      { label: "Replay rate", value: "~400 req/s" },
      { label: "Opened", value: "09:05 today" },
    ],
  },
  {
    type: "message",
    id: "a2",
    at: "09:05",
    authorId: "omar",
    body: "One integration partner replays failed webhooks at about 400 req/s and it starves the API's connection pool. Can we rate-limit POST /v1/webhooks/inbound per workspace and return 429 when they go over?",
  },
  {
    type: "message",
    id: "a3",
    at: "09:06",
    authorId: LEAD_ID,
    body: "Plan: @fixer adds a per-workspace token bucket on POST /v1/webhooks/inbound using the Redis client we already have, returns 429 when the bucket is empty, and covers it with tests. Then @reviewer reviews. Starting values: 20 req/s with a burst of 50, overridable per workspace. Budget cap is $6.",
  },
  {
    type: "delegation",
    id: "a4",
    at: "09:06",
    fromId: LEAD_ID,
    toId: "fixer",
    task: "Add a per-workspace token-bucket rate limit to POST /v1/webhooks/inbound (20 req/s, burst 50, overridable per workspace). Keep the check atomic in Redis, return 429 when limited, and open a draft PR with tests and a load test.",
  },
  {
    type: "update",
    id: "a5",
    at: "10:20",
    authorId: "fixer",
    summary:
      "Added a token-bucket middleware backed by a Redis Lua script, so the refill and take happen in one atomic call. Limited requests get a 429 with a JSON error. A 400 req/s load test against one workspace accepts 20 req/s plus the burst, and other workspaces are unaffected.",
    facts: [
      { label: "Limiter", value: "Redis token bucket, one Lua call" },
      { label: "Defaults", value: "20 req/s · burst 50" },
      {
        label: "Files",
        value:
          "src/middleware/rate-limit.ts, src/routes/webhooks/inbound.ts, src/lib/redis-scripts/token-bucket.lua",
        mono: true,
        paths: true,
      },
      { label: "Tests", value: "14 new · load test 400 → 20 req/s accepted" },
      { label: "New dependencies", value: "None" },
    ],
  },
  {
    type: "pr",
    id: "a6",
    at: "10:21",
    authorId: "fixer",
    number: 317,
    title: "feat(webhooks): token-bucket rate limit per workspace",
    branch: "handoff/hnd-87-webhook-rate-limit",
    additions: 212,
    deletions: 18,
    files: 7,
    state: "open",
    checks: { done: 9, total: 9, state: "passing" },
  },
  {
    type: "message",
    id: "a7",
    at: "10:24",
    authorId: LEAD_ID,
    body: "Considered Security: the diff only adds token-bucket middleware. No auth, payments or secrets are touched and there are no new dependencies. Reviewer covers it. Not handing off.",
  },
  {
    type: "delegation",
    id: "a8",
    at: "10:24",
    fromId: LEAD_ID,
    toId: "reviewer",
    task: "Review PR #317: check the bucket is atomic under concurrency, that 429s are well-formed, and that a Redis outage fails open rather than blocking all webhooks.",
  },
  {
    type: "event",
    id: "a9",
    at: "10:51",
    actorId: "reviewer",
    kind: "review",
    text: "approved PR #317 with 2 comments",
  },
  {
    type: "message",
    id: "a10",
    at: "10:52",
    authorId: "reviewer",
    body: "@omar approved #317. Two calls for you before merge: 1) A burst of 50 lets a partner send 50 requests at once after idling; your traffic graphs suggest 30 is enough. 2) Should 429s include `Retry-After`? I'd add it, since most webhook senders back off on it.",
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Human request with a clear ask. Small middleware change in acme/api: Fixer then Reviewer.",
    },
    {
      type: "thought",
      id: "o2",
      text: "PR #317 is in. Check the hand-off rules: Security covers auth, payments, secrets and dependency changes. The diff touches none of them and adds no packages. Reviewer is enough.",
    },
    {
      type: "message",
      id: "o3",
      authorId: LEAD_ID,
      text: "Not handing off to Security. Sent #317 to @reviewer.",
    },
  ],
  fixer: [
    {
      type: "message",
      id: "f1",
      authorId: LEAD_ID,
      text: "Add a per-workspace token-bucket rate limit to POST /v1/webhooks/inbound (20 req/s, burst 50). Atomic in Redis, 429 when limited, draft PR with tests and a load test.",
    },
    {
      type: "thought",
      id: "f2",
      text: "A GET-then-SET bucket races under load. Do the refill and take in one Lua script so Redis runs it atomically.",
    },
    {
      type: "tool-call",
      id: "f3",
      tool: "Write",
      command: "src/lib/redis-scripts/token-bucket.lua",
    },
    {
      type: "tool-result",
      id: "f4",
      output:
        "local tokens = math.min(capacity, stored + (now - ts) * rate)\nif tokens < 1 then return {0, tokens} end\nredis.call('HSET', KEYS[1], 'tokens', tokens - 1, 'ts', now)\nreturn {1, tokens - 1}",
    },
    {
      type: "tool-call",
      id: "f5",
      tool: "Bash",
      command: "bun test src/middleware src/routes/webhooks",
    },
    {
      type: "tool-result",
      id: "f6",
      exitCode: 0,
      output: "✓ 61 pass · 0 fail (3.1s)",
    },
    {
      type: "tool-call",
      id: "f7",
      tool: "Bash",
      command:
        "k6 run load/webhooks-inbound.js --env RATE=400 --env WORKSPACE=ws_load",
    },
    {
      type: "tool-result",
      id: "f8",
      exitCode: 0,
      output:
        "http_reqs......: 24000  400/s\nstatus 202.....: 1250   20.8/s\nstatus 429.....: 22750  379.2/s\np95 latency....: 3.4ms",
    },
    {
      type: "tool-call",
      id: "f9",
      tool: "Bash",
      command:
        'gh pr create --title "feat(webhooks): token-bucket rate limit per workspace"',
    },
    {
      type: "tool-result",
      id: "f10",
      exitCode: 0,
      output: "https://github.com/acme/api/pull/317",
    },
  ],
  reviewer: [
    {
      type: "message",
      id: "r1",
      authorId: LEAD_ID,
      text: "Review PR #317: atomic under concurrency, well-formed 429s, and a Redis outage should fail open.",
    },
    {
      type: "tool-call",
      id: "r2",
      tool: "Bash",
      command: "gh pr diff 317",
    },
    {
      type: "tool-result",
      id: "r3",
      exitCode: 0,
      output:
        " src/middleware/rate-limit.ts           | 94 +++++++\n src/routes/webhooks/inbound.ts         | 11 +-\n src/lib/redis-scripts/token-bucket.lua | 21 ++\n 7 files changed, 212 insertions(+), 18 deletions(-)",
    },
    {
      type: "thought",
      id: "r4",
      text: "The Lua script makes it atomic. The middleware catches Redis errors and lets the request through, so an outage fails open. Good.",
    },
    {
      type: "review",
      id: "r5",
      authorId: "reviewer",
      verdict: "approve",
      text: "Looks good. Two values need a human call before merge.",
      comments: [
        {
          path: "src/middleware/rate-limit.ts",
          line: 12,
          body: "Burst 50 allows a 50-request spike after idle. Partner traffic peaks at 26 req in one second, so 30 may be enough.",
        },
        {
          path: "src/middleware/rate-limit.ts",
          line: 58,
          body: "Consider a `Retry-After` header with the seconds until the next token, so senders back off instead of hammering.",
        },
      ],
    },
    {
      type: "message",
      id: "r6",
      authorId: "reviewer",
      text: "Approved with two comments. Asking @omar to pick the values.",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "PR #317 is approved and green. I'll merge once @omar picks the burst size and decides on Retry-After.",
  fixer:
    "Changing the burst is one line in the config. Retry-After is about ten lines; I can push both as soon as Omar decides.",
  reviewer:
    "Nothing else blocks the merge. The two comments are judgement calls, not bugs.",
};

export const hnd87: ThreadFixture = {
  detail: {
    id: "hnd-87",
    key: "HND-87",
    title: "Rate-limit the public webhooks endpoint",
    status: "review",
    opened: "Today, 09:05",
    repo: "acme/api",
    source: { icon: "github", label: "GitHub", issueKey: "acme/api#311" },
    budget: { used: sumAgentCost(agents), limit: 6 },
    participants: [OMAR, ...agents],
  },
  list: {
    status: "review",
    source: "github",
    sourceRef: "acme/api#311",
    lastUpdate: {
      authorId: "reviewer",
      text: "PR #317 approved. Two values left for @omar: burst size and Retry-After.",
    },
    updatedMinutesAgo: 26,
    unread: true,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-reviewer-87": {
      sandbox: {
        vm: "vm-e3a8",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "54m",
      },
    },
    "ses-fixer-87": {
      sandbox: {
        vm: "vm-0b6d",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 1h 14m",
      },
    },
  },
};
