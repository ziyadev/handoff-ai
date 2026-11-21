// MOCK: HND-83. A flaky e2e test on main. Flaky tests are QA's charter, so the
// lead hands it over; QA's Smoke tester reruns it 50 times and finds a race
// with the badge animation, and its Test writer swaps fixed waits for
// `expect.poll`. QA hasn't reported back yet, so the lead can still recall it.

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
  MAYA,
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
    status: "paused",
    activity: "Waiting on QA's report",
    lastActive: "2h ago",
    cost: 0.09,
  }),
  specialist("qa", {
    role: "Finds and fixes flaky tests",
    status: "working",
    activity: "Waiting on Test writer's 200 repeats",
    lastActive: "9m ago",
    cost: 0.11,
  }),
  worker("smoke-tester", "qa", {
    role: "Rerun the flaky test with tracing",
    sandbox: "vm-2f87 · us-east-1",
    sessionId: "ses-smoke-tester-83",
    status: "done",
    activity: "3 of 50 runs failed at cart.spec.ts:42",
    lastActive: "1h ago",
    cost: 0.64,
  }),
  worker("test-writer", "qa", {
    role: "Replace fixed waits with web-first assertions",
    sandbox: "vm-7a51 · us-east-1",
    sessionId: "ses-test-writer-83",
    status: "working",
    activity: "Running playwright --repeat-each 200 (142/200)",
    activityElapsed: 312,
    lastActive: "now",
    cost: 0.29,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-ci",
    kind: "signal",
    provider: "github",
    ref: "ci.yml #8812",
    title: "CI failing on main: e2e/cart.spec.ts › badge count",
    url: "https://github.com/acme/storefront/actions/runs/8812",
    detail: "9 failures today, all passed on retry",
    how: "opened this thread from the failing check",
    at: "08:40",
    source: true,
  },
  {
    id: "link-issue",
    kind: "issue",
    provider: "github",
    ref: "acme/storefront#475",
    title: "Flaky: cart badge count in e2e",
    url: "https://github.com/acme/storefront/issues/475",
    state: "Open",
    linkedById: "maya",
    how: "linked manually",
    at: "08:56",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "08:40",
    source: "github",
    label: "CI failure",
    issueKey: "ci.yml #8812",
    title: "CI failing on main: e2e/cart.spec.ts › badge count",
    context: "acme/storefront · workflow ci.yml · e2e (chromium)",
    environment: "ci",
    stats: [
      { label: "Failures today", value: "9" },
      { label: "Retry result", value: "Passed 9 of 9" },
      { label: "First seen", value: "08:15 today" },
      { label: "Branch", value: "main", mono: true },
    ],
  },
  {
    type: "message",
    id: "a2",
    at: "08:41",
    authorId: LEAD_ID,
    body: "`e2e/cart.spec.ts › badge count` has failed 9 times on main since 08:15 and passed on retry every time. That's a flaky test, which is QA's charter, so I'm handing it to QA rather than sending Fixer.",
  },
  {
    type: "handoff",
    id: "a3",
    at: "08:41",
    fromId: LEAD_ID,
    toId: "qa",
    task: "Find why `cart.spec.ts › badge count` flakes on main and make it deterministic. Test code only.",
    reason:
      "Matched QA's charter: a test fails then passes on retry, 3+ times this week",
    scope: ["Flaky tests", "End-to-end"],
    budget: 2,
  },
  {
    type: "event",
    id: "a4",
    at: "08:41",
    actorId: "qa",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "delegation",
    id: "a5",
    at: "08:43",
    fromId: "qa",
    toId: "smoke-tester",
    task: "Rerun `cart.spec.ts › badge count` 50 times against main with tracing on, and tell me exactly where and why it fails.",
  },
  {
    type: "event",
    id: "a6",
    at: "08:55",
    actorId: "maya",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "event",
    id: "a7",
    at: "08:56",
    actorId: "maya",
    kind: "linked",
    text: "linked GitHub issue `acme/storefront#475`",
  },
  {
    type: "update",
    id: "a8",
    at: "09:31",
    authorId: "smoke-tester",
    summary:
      "3 of 50 runs failed, all at the same assertion. The traces show the test reading the badge while its 300ms bump animation still renders the old count: `toHaveText('2')` runs after a fixed `waitForTimeout(250)`, so it only passes when the animation finishes early.",
    facts: [
      { label: "Runs", value: "50 · 3 failed (6%)" },
      { label: "Failing line", value: "e2e/cart.spec.ts:42", mono: true },
      {
        label: "Cause",
        value: "waitForTimeout(250) races the 300ms badge animation",
      },
      {
        label: "Traces",
        value: "trace-17.zip, trace-31.zip, trace-44.zip",
        mono: true,
      },
    ],
  },
  {
    type: "delegation",
    id: "a9",
    at: "09:34",
    fromId: "qa",
    toId: "test-writer",
    task: "Replace the fixed waits in cart.spec.ts with web-first assertions (`expect.poll` on the badge count) and prove it with 200 repeats. Don't touch app code.",
  },
  {
    type: "message",
    id: "a10",
    at: "09:50",
    authorId: "maya",
    body: "@qa wishlist.spec.ts has the same `waitForTimeout` pattern on its badge. Can you check it too?",
  },
  {
    type: "message",
    id: "a11",
    at: "09:51",
    authorId: "qa",
    body: "Yes. It has two fixed waits on the same animation. Added wishlist.spec.ts to @test-writer's task.",
  },
  {
    type: "message",
    id: "a12",
    at: "11:09",
    authorId: "test-writer",
    body: "Replaced both `waitForTimeout` calls in cart.spec.ts with `expect.poll(() => badge.textContent())`. 142 of 200 repeats done, all green. wishlist.spec.ts is next.",
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Same test, 9 failures, every retry passes. Not a product bug. QA owns flaky tests and never touches app code, which is what we want here.",
    },
    {
      type: "message",
      id: "o2",
      authorId: LEAD_ID,
      text: "Handed the flake to @qa with a $2 cap.",
    },
  ],
  qa: [
    {
      type: "message",
      id: "q1",
      authorId: LEAD_ID,
      text: "Find why `cart.spec.ts › badge count` flakes on main and make it deterministic. Test code only. Cap $2.",
    },
    {
      type: "thought",
      id: "q2",
      text: "First reproduce it with traces so the fix targets the real race, then rewrite the waits.",
    },
    {
      type: "message",
      id: "q3",
      authorId: "qa",
      text: "Sent @smoke-tester to rerun it 50 times, then @test-writer to fix the waits. I'll report to Handoff once 200 repeats pass.",
    },
  ],
  "smoke-tester": [
    {
      type: "message",
      id: "st1",
      authorId: "qa",
      text: "Rerun `cart.spec.ts › badge count` 50 times against main with tracing on.",
    },
    {
      type: "tool-call",
      id: "st2",
      tool: "Bash",
      command:
        "bunx playwright test e2e/cart.spec.ts -g 'badge count' --repeat-each 50 --trace retain-on-failure",
    },
    {
      type: "tool-result",
      id: "st3",
      exitCode: 1,
      output:
        "  3 failed\n    [chromium] › cart.spec.ts:42 › badge count (run 17)\n    [chromium] › cart.spec.ts:42 › badge count (run 31)\n    [chromium] › cart.spec.ts:42 › badge count (run 44)\n  47 passed (2.6m)",
    },
    {
      type: "tool-call",
      id: "st4",
      tool: "Read",
      command: "e2e/cart.spec.ts:38-43",
    },
    {
      type: "tool-result",
      id: "st5",
      output:
        "await page.getByRole('button', { name: 'Add to cart' }).click();\nawait page.waitForTimeout(250);\nawait expect(badge).toHaveText('2', { timeout: 0 });",
    },
    {
      type: "thought",
      id: "st6",
      text: "In the failing traces the badge still shows 1 at 250ms; the bump animation (300ms) swaps the number at the end. timeout: 0 means no retry.",
    },
    {
      type: "message",
      id: "st7",
      authorId: "smoke-tester",
      text: "3/50 failures, all at line 42: a fixed 250ms wait racing a 300ms animation. Traces attached.",
    },
  ],
  "test-writer": [
    {
      type: "message",
      id: "tw1",
      authorId: "qa",
      text: "Replace the fixed waits in cart.spec.ts with `expect.poll` on the badge count and prove it with 200 repeats. Also check wishlist.spec.ts.",
    },
    {
      type: "tool-call",
      id: "tw2",
      tool: "Edit",
      command: "e2e/cart.spec.ts",
    },
    {
      type: "tool-result",
      id: "tw3",
      output:
        "-await page.waitForTimeout(250);\n-await expect(badge).toHaveText('2', { timeout: 0 });\n+await expect.poll(() => badge.textContent()).toBe('2');",
    },
    {
      type: "tool-call",
      id: "tw4",
      tool: "Bash",
      command:
        "bunx playwright test e2e/cart.spec.ts -g 'badge count' --repeat-each 200",
    },
    {
      type: "tool-result",
      id: "tw5",
      output: "Running 200 tests using 4 workers\n  142 passed (4.9m)",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "QA has it. I'll review its report when it comes in, then merge the test change.",
  qa: "The cart fix looks solid so far. I'll report once 200 repeats pass on both specs.",
  "smoke-tester":
    "All 3 failures were the same race. No other test in cart.spec.ts failed in 50 runs.",
  "test-writer":
    "Still running: 142 of 200 green. wishlist.spec.ts gets the same change next.",
};

export const hnd83: ThreadFixture = {
  detail: {
    id: "hnd-83",
    key: "HND-83",
    title: "Flaky e2e: cart badge count",
    status: "progress",
    opened: "Today, 08:40",
    repo: "acme/storefront",
    source: { icon: "github", label: "GitHub", issueKey: "ci.yml · main" },
    budget: { used: sumAgentCost(agents), limit: 6 },
    participants: [MAYA, ...agents],
  },
  list: {
    status: "running",
    source: "github",
    sourceRef: "ci.yml · main",
    lastUpdate: {
      authorId: "test-writer",
      text: "142 of 200 repeats green with expect.poll. wishlist.spec.ts is next.",
    },
    updatedMinutesAgo: 9,
    unread: false,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-smoke-tester-83": {
      sandbox: {
        vm: "vm-2f87",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 48m",
      },
    },
    "ses-test-writer-83": {
      sandbox: {
        vm: "vm-7a51",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "1h 44m",
      },
      lastActivity: "142 of 200 repeats green; wishlist.spec.ts next",
    },
  },
};
