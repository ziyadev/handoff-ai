// MOCK: HND-92. A critical Dependabot advisory in jsonwebtoken. The CVE
// matches the lead's rule r7, so Security audits it first: its Vuln scanner
// confirms the exposure and tests the patch, and Security reports clear. The
// lead then hands the patch release to Release, whose captain ships a 10%
// canary; Release escalates the promotion to a human (Omar, on call).

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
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

const agents: AgentParticipant[] = [
  lead({
    status: "paused",
    activity: "Waiting on Release's canary promotion",
    lastActive: "1h ago",
    cost: 0.27,
  }),
  specialist("security", {
    role: "Audits the advisory and the patch",
    status: "done",
    activity: "Reported the patch as clear",
    lastActive: "1h ago",
    cost: 0.12,
  }),
  worker("vuln-scanner", "security", {
    role: "Check exposure and test the patched version",
    sandbox: "vm-1d6f · us-east-1",
    sessionId: "ses-vuln-scanner-92",
    status: "done",
    activity: "Confirmed exposure; 9.0.3 rejects forged tokens",
    lastActive: "1h ago",
    cost: 0.48,
  }),
  specialist("release", {
    role: "Ships the patch release as a canary",
    status: "needs-you",
    activity: "Asked @omar to promote api@2026.11.20-2 to 100%",
    lastActive: "6m ago",
    cost: 0.1,
  }),
  worker("release-captain", "release", {
    role: "Open the PR, cut the release and run the canary",
    sandbox: "vm-9a44 · us-east-1",
    sessionId: "ses-release-captain-92",
    status: "paused",
    activity: "Watching the 10% canary until promotion is approved",
    lastActive: "6m ago",
    cost: 0.61,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-advisory",
    kind: "signal",
    provider: "github",
    ref: "GHSA-8cf7-32gw",
    title: "Dependabot: critical advisory in jsonwebtoken < 9.0.3",
    url: "https://github.com/acme/api/security/dependabot/41",
    detail: "Critical · direct dependency",
    how: "opened this thread from the Dependabot alert",
    at: "09:02",
    source: true,
  },
  {
    id: "link-pr",
    kind: "pull-request",
    provider: "github",
    ref: "#322",
    title: "fix(auth): bump jsonwebtoken to 9.0.3 and pin RS256",
    url: "https://github.com/acme/api/pull/322",
    prNumber: 322,
    linkedById: "release-captain",
    how: "opened the PR",
    at: "09:52",
  },
  {
    id: "link-release",
    kind: "release",
    provider: "github",
    ref: "api@2026.11.20-2",
    title: "api@2026.11.20-2",
    url: "https://github.com/acme/api/releases/tag/api%402026.11.20-2",
    detail: "Canary · 10% of traffic",
    state: "Canary",
    linkedById: "release-captain",
    how: "cut the release",
    at: "10:41",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "09:02",
    source: "github",
    label: "Dependabot alert",
    issueKey: "GHSA-8cf7-32gw",
    title: "Dependabot: critical advisory in jsonwebtoken < 9.0.3",
    context: "acme/api · package.json",
    environment: "critical",
    stats: [
      { label: "Package", value: "jsonwebtoken", mono: true },
      { label: "Installed", value: "9.0.2", mono: true },
      { label: "Patched in", value: "9.0.3", mono: true },
      { label: "Alert", value: "Dependabot #41" },
    ],
  },
  {
    type: "message",
    id: "a2",
    at: "09:02",
    authorId: LEAD_ID,
    body: "Triage: Dependabot reports a critical advisory in jsonwebtoken < 9.0.3, and acme/api is on 9.0.2. It verifies session tokens on every request. A CVE at high or above matches rule r7, so Security audits it first. Once Security clears a patch, Release ships it. Budget cap is $8.",
  },
  {
    type: "handoff",
    id: "a3",
    at: "09:03",
    fromId: LEAD_ID,
    toId: "security",
    task: "Check whether we're exploitable on jsonwebtoken 9.0.2, test the patched version against the auth suite, and tell me if it's safe to ship.",
    reason:
      "Matched rule r7: Dependabot or CodeQL alert, severity high or above",
    scope: ["CVEs", "Auth"],
    budget: 3,
  },
  {
    type: "event",
    id: "a4",
    at: "09:03",
    actorId: "security",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "delegation",
    id: "a5",
    at: "09:04",
    fromId: "security",
    toId: "vuln-scanner",
    task: "Check whether our jwt.verify() calls are exploitable on 9.0.2, then test 9.0.3 in your sandbox against the auth suite and a forged token. Cap $2.",
  },
  {
    type: "event",
    id: "a6",
    at: "09:10",
    actorId: "omar",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "update",
    id: "a7",
    at: "09:31",
    authorId: "vuln-scanner",
    summary:
      "We were exposed: `verifySession` calls `jwt.verify(token, publicKey)` without `algorithms`, so 9.0.2 accepts an HS256 token signed with our RSA public key. In the sandbox, 9.0.3 rejects that forged token, and adding `algorithms: ['RS256']` closes it regardless of version. Auth tests pass.",
    facts: [
      {
        label: "Package",
        value: "jsonwebtoken 9.0.2 → 9.0.3",
        mono: true,
      },
      { label: "Exposure", value: "Yes: verify() without algorithms" },
      {
        label: "Files",
        value:
          "src/auth/session.ts, src/webhooks/partner-auth.ts, package.json",
        mono: true,
        paths: true,
      },
      { label: "Auth suite", value: "86 pass · 0 fail" },
      { label: "Forged HS256 token", value: "Rejected on 9.0.3" },
    ],
  },
  {
    type: "report",
    id: "a8",
    at: "09:36",
    authorId: "security",
    toId: LEAD_ID,
    verdict: "clear",
    summary:
      "The patch is safe to ship: jsonwebtoken 9.0.3 plus explicit `algorithms: ['RS256']` closes the advisory, the auth suite passes, and 30 days of auth logs show no forged tokens. No key rotation needed.",
    findings: [
      {
        id: "f-exposure",
        severity: "info",
        title: "Exposure confirmed and closed by the patch",
        detail:
          "9.0.2 accepted a forged HS256 token; 9.0.3 with pinned algorithms rejects it.",
        ref: "src/auth/session.ts:31",
      },
      {
        id: "f-partner",
        severity: "low",
        title: "Partner webhook auth also called verify() without algorithms",
        detail: "Include it in the same patch.",
        ref: "src/webhooks/partner-auth.ts:18",
      },
      {
        id: "f-logs",
        severity: "info",
        title: "No sign of exploitation in the last 30 days",
        detail: "0 HS256-signed tokens in 41M auth log lines.",
      },
    ],
    cost: 0.6,
  },
  {
    type: "message",
    id: "a9",
    at: "09:38",
    authorId: LEAD_ID,
    body: "Security cleared the patch. It changes auth on every request, so it goes out as a canary: handing the patch release to Release.",
  },
  {
    type: "handoff",
    id: "a10",
    at: "09:38",
    fromId: LEAD_ID,
    toId: "release",
    task: "Ship the jsonwebtoken patch: open the PR with Security's changes, cut api@2026.11.20-2 and canary it before going to 100%.",
    reason: "Release charter: deploys, canaries and rollbacks",
    scope: ["Deploys", "Changelogs"],
    budget: 4,
  },
  {
    type: "event",
    id: "a11",
    at: "09:38",
    actorId: "release",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "delegation",
    id: "a12",
    at: "09:39",
    fromId: "release",
    toId: "release-captain",
    task: "Open a PR with jsonwebtoken 9.0.3 and `algorithms: ['RS256']` in both verify() calls. Once merged, cut api@2026.11.20-2 and run a 10% canary for 30 minutes. Don't promote without a human.",
  },
  {
    type: "pr",
    id: "a13",
    at: "09:52",
    authorId: "release-captain",
    number: 322,
    title: "fix(auth): bump jsonwebtoken to 9.0.3 and pin RS256",
    branch: "handoff/hnd-92-jsonwebtoken-9.0.3",
    additions: 14,
    deletions: 6,
    files: 3,
    state: "open",
    checks: { done: 10, total: 10, state: "passing" },
  },
  {
    type: "event",
    id: "a14",
    at: "10:18",
    actorId: "omar",
    kind: "review",
    text: "approved PR #322",
  },
  {
    type: "message",
    id: "a15",
    at: "10:21",
    authorId: LEAD_ID,
    body: "Merged #322 after @omar's review. Over to Release for the canary.",
  },
  {
    type: "update",
    id: "a16",
    at: "11:12",
    authorId: "release-captain",
    summary:
      "Cut api@2026.11.20-2 (changelog: #322 only) and started a 10% canary at 10:42. After 30 minutes everything is at baseline: errors, 401s and auth latency.",
    facts: [
      { label: "Release", value: "api@2026.11.20-2", mono: true },
      { label: "Canary", value: "10% since 10:42" },
      { label: "5xx", value: "0.03% (baseline 0.04%)" },
      { label: "401 rate", value: "1.2% (baseline 1.2%)" },
      { label: "Auth p95", value: "4.1ms (baseline 4.0ms)" },
    ],
  },
  {
    type: "event",
    id: "a17",
    at: "11:12",
    actorId: "release",
    kind: "escalated",
    text: "escalated to the on-call engineer: promoting to 100% needs a human",
  },
  {
    type: "approval",
    id: "a18",
    at: "11:12",
    authorId: "release",
    question: "Promote api@2026.11.20-2 to 100%?",
    detail:
      "Canary at 10% for 30 minutes with errors, 401s and auth latency at baseline. Promoting rolls out to all pods over about 5 minutes; rolling back takes about 3.",
    state: "pending",
    outcome: {
      approvedWorking: "Promoting api@2026.11.20-2 to 100%",
      approvedReply:
        "Promoting now. I'll watch error rates for 30 minutes and report back to Handoff.",
      deniedReply:
        "Holding at 10%. The canary keeps running; tell me when you want to promote or roll back.",
    },
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Critical CVE on a direct dependency that sits in the auth path. Rule r7 sends it to Security. Shipping it is Release's job, not Fixer's.",
    },
    {
      type: "message",
      id: "o2",
      authorId: LEAD_ID,
      text: "Handed the audit to @security, then the patch release to @release.",
    },
  ],
  security: [
    {
      type: "message",
      id: "sc1",
      authorId: LEAD_ID,
      text: "Check whether we're exploitable on jsonwebtoken 9.0.2 and whether 9.0.3 is safe to ship. Scope: CVEs, auth. Cap $3.",
    },
    {
      type: "thought",
      id: "sc2",
      text: "One worker is enough: exposure check plus a sandbox test of the patch. Also check the logs for signs it was already used.",
    },
    {
      type: "message",
      id: "sc3",
      authorId: "security",
      text: "Delegated to @vuln-scanner with a $2 cap. Will report to Handoff.",
    },
  ],
  "vuln-scanner": [
    {
      type: "message",
      id: "vs1",
      authorId: "security",
      text: "Check whether our jwt.verify() calls are exploitable on 9.0.2, then test 9.0.3 in your sandbox against the auth suite and a forged token.",
    },
    {
      type: "tool-call",
      id: "vs2",
      tool: "Grep",
      command: "jwt\\.verify\\( src/",
    },
    {
      type: "tool-result",
      id: "vs3",
      output:
        "src/auth/session.ts:31:  const claims = jwt.verify(token, publicKey);\nsrc/webhooks/partner-auth.ts:18:  return jwt.verify(sig, partner.publicKey);",
    },
    {
      type: "thought",
      id: "vs4",
      text: "Neither call passes `algorithms`. Try a token signed with HS256 using the public key as the HMAC secret.",
    },
    {
      type: "tool-call",
      id: "vs5",
      tool: "Bash",
      command:
        "bun run scripts/forge-hs256.ts --key keys/public.pem | bun run scripts/verify.ts",
    },
    {
      type: "tool-result",
      id: "vs6",
      exitCode: 0,
      output: "jsonwebtoken@9.0.2\n✗ forged token ACCEPTED (sub=usr_admin)",
    },
    {
      type: "tool-call",
      id: "vs7",
      tool: "Bash",
      command:
        "bun add jsonwebtoken@9.0.3 && bun run scripts/forge-hs256.ts --key keys/public.pem | bun run scripts/verify.ts && bun test src/auth",
    },
    {
      type: "tool-result",
      id: "vs8",
      exitCode: 0,
      output:
        "jsonwebtoken@9.0.3\n✓ forged token rejected (JsonWebTokenError: invalid algorithm)\n✓ 86 pass · 0 fail (4.2s)",
    },
    {
      type: "message",
      id: "vs9",
      authorId: "vuln-scanner",
      text: "Exploitable on 9.0.2, fixed on 9.0.3. Recommend pinning `algorithms: ['RS256']` in both calls too. Patch tested in the sandbox only; nothing pushed.",
    },
  ],
  release: [
    {
      type: "message",
      id: "rl1",
      authorId: LEAD_ID,
      text: "Ship the jsonwebtoken patch: open the PR, cut api@2026.11.20-2 and canary it. Cap $4.",
    },
    {
      type: "thought",
      id: "rl2",
      text: "Auth change on every request: canary at 10% for 30 minutes, then a human decides on 100%.",
    },
    {
      type: "message",
      id: "rl3",
      authorId: "release",
      text: "Canary is at baseline. Escalated the promotion to @omar, who is on call.",
    },
  ],
  "release-captain": [
    {
      type: "message",
      id: "rc1",
      authorId: "release",
      text: "Open a PR with jsonwebtoken 9.0.3 and pinned RS256. Once merged, cut api@2026.11.20-2 and run a 10% canary for 30 minutes.",
    },
    {
      type: "tool-call",
      id: "rc2",
      tool: "Bash",
      command:
        'gh pr create --title "fix(auth): bump jsonwebtoken to 9.0.3 and pin RS256" --label security',
    },
    {
      type: "tool-result",
      id: "rc3",
      exitCode: 0,
      output: "https://github.com/acme/api/pull/322",
    },
    {
      type: "tool-call",
      id: "rc4",
      tool: "Bash",
      command:
        "gh release create api@2026.11.20-2 --notes 'fix(auth): bump jsonwebtoken to 9.0.3 and pin RS256 (#322)' && deployctl canary api --release api@2026.11.20-2 --weight 10",
    },
    {
      type: "tool-result",
      id: "rc5",
      exitCode: 0,
      output:
        "✓ release api@2026.11.20-2 created\n→ canary: 3/24 pods on api@2026.11.20-2 (10% weight)\n✓ canary healthy",
    },
    {
      type: "tool-call",
      id: "rc6",
      tool: "Bash",
      command: "deployctl canary-report api --window 30m",
    },
    {
      type: "tool-result",
      id: "rc7",
      exitCode: 0,
      output:
        "metric        canary   baseline\n5xx           0.03%    0.04%\n401           1.2%     1.2%\nauth p95      4.1ms    4.0ms\nverdict       PASS",
    },
    {
      type: "message",
      id: "rc8",
      authorId: "release-captain",
      text: "Canary passed after 30 minutes. Sleeping until someone approves the promotion.",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "Security cleared the patch and the canary is healthy. The only open step is promoting api@2026.11.20-2 to 100%.",
  security:
    "Nothing else in acme/api uses jsonwebtoken. No key rotation needed: there's no sign the hole was used.",
  "vuln-scanner":
    "Re-ran the forged token against the canary: rejected with 'invalid algorithm'.",
  release:
    "The canary is still at baseline. Once someone approves, I'll promote and watch for 30 minutes.",
  "release-captain":
    "Canary metrics are unchanged since the last check. Promotion takes about 5 minutes.",
};

export const hnd92: ThreadFixture = {
  detail: {
    id: "hnd-92",
    key: "HND-92",
    title: "Patch critical jsonwebtoken advisory",
    status: "progress",
    opened: "Today, 09:02",
    repo: "acme/api",
    source: { icon: "github", label: "Dependabot", issueKey: "GHSA-8cf7-32gw" },
    budget: { used: sumAgentCost(agents), limit: 8 },
    participants: [OMAR, VIEWER, ...agents],
  },
  list: {
    status: "needs-you",
    source: "github",
    sourceRef: "GHSA-8cf7-32gw",
    lastUpdate: {
      authorId: "release",
      text: "Promote api@2026.11.20-2 to 100%?",
    },
    updatedMinutesAgo: 6,
    unread: true,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-vuln-scanner-92": {
      sandbox: {
        vm: "vm-1d6f",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "ran 27m",
      },
    },
    "ses-release-captain-92": {
      state: "sleeping",
      sandbox: {
        vm: "vm-9a44",
        region: "us-east-1",
        size: "2 vCPU · 4 GB",
        uptime: "1h 39m",
      },
      lastActivity: "Sleeping until the promotion to 100% is approved",
    },
  },
};
