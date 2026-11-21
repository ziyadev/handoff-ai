// MOCK: HND-80. Renovate bumps dev dependencies and CI breaks on vitest 4.
// The lead notes it is dev-only (no runtime surface, so no Security
// hand-off), Fixer moves the workspace config to `test.projects`, CI goes
// green and the viewer merges. Done yesterday.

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
    status: "done",
    activity: "Closed the thread after #470 was merged",
    lastActive: "Yesterday",
    cost: 0.14,
  }),
  worker("fixer", LEAD_ID, {
    role: "Make CI pass on the Renovate PR",
    sandbox: "vm-6c20 · us-east-1",
    sessionId: "ses-fixer-80",
    status: "done",
    activity: "Pushed the vitest 4 config fix to #470",
    lastActive: "Yesterday",
    cost: 0.58,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-pr",
    kind: "pull-request",
    provider: "github",
    ref: "#470",
    title: "chore(deps): update dev dependencies",
    url: "https://github.com/acme/storefront/pull/470",
    state: "Merged",
    how: "opened this thread from the Renovate PR",
    at: "07:20",
    source: true,
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "07:20",
    source: "github",
    label: "Renovate PR",
    issueKey: "Renovate #470",
    title: "chore(deps): update dev dependencies",
    context: "acme/storefront · renovate/dev-dependencies · test job failing",
    environment: "ci failing",
    stats: [
      { label: "Packages", value: "8" },
      { label: "vitest", value: "3.2 → 4.0", mono: true },
      { label: "eslint", value: "9.31 → 9.39", mono: true },
      { label: "Scope", value: "devDependencies", mono: true },
    ],
  },
  {
    type: "message",
    id: "a2",
    at: "07:21",
    authorId: LEAD_ID,
    body: "Renovate #470 bumps vitest 3.2 → 4.0, eslint 9.31 → 9.39 and six @types/* packages. All are devDependencies, so nothing here ships to production: no runtime surface and no Security hand-off. CI fails because the `test` job finds no test files on vitest 4. Sending @fixer to make it pass on the Renovate branch. Budget cap is $3.",
  },
  {
    type: "delegation",
    id: "a3",
    at: "07:21",
    fromId: LEAD_ID,
    toId: "fixer",
    task: "Make CI pass on Renovate #470. Push to the Renovate branch and keep the diff to config; don't change any test or app code unless vitest 4 requires it.",
  },
  {
    type: "update",
    id: "a4",
    at: "07:46",
    authorId: "fixer",
    summary:
      "vitest 4 no longer reads `vitest.workspace.ts`, so no project ran and the job failed with 'No test files found'. Moved the two projects (unit, dom) into `test.projects` in vitest.config.ts and dropped `coverage.all`, which was also removed. No test or app code changed.",
    facts: [
      {
        label: "Files",
        value: "vitest.config.ts, vitest.workspace.ts",
        mono: true,
        paths: true,
      },
      { label: "Tests", value: "412 pass · 0 fail" },
      { label: "Runtime dependencies changed", value: "None" },
      { label: "Lint", value: "eslint 9.39: 0 new warnings" },
    ],
  },
  {
    type: "event",
    id: "a5",
    at: "07:47",
    actorId: "fixer",
    kind: "status",
    text: "pushed 1 commit to Renovate `#470`",
  },
  {
    type: "message",
    id: "a6",
    at: "07:58",
    authorId: LEAD_ID,
    body: "CI is green on #470 (11/11). Dev-only change with a config fix, so it's ready to merge. @you",
  },
  {
    type: "message",
    id: "a7",
    at: "08:18",
    authorId: YOU_ID,
    body: "Merged #470, thanks.",
  },
  {
    type: "event",
    id: "a8",
    at: "08:18",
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
      text: "Dependency bump. Check whether anything reaches the production bundle: every package in #470 is under devDependencies. No runtime surface, so Security's dependency rule doesn't apply.",
    },
    {
      type: "message",
      id: "o2",
      authorId: LEAD_ID,
      text: "Sent @fixer to fix CI on the Renovate branch.",
    },
  ],
  fixer: [
    {
      type: "message",
      id: "f1",
      authorId: LEAD_ID,
      text: "Make CI pass on Renovate #470. Push to the Renovate branch and keep the diff to config.",
    },
    {
      type: "tool-call",
      id: "f2",
      tool: "Bash",
      command: "gh pr checkout 470 && bun install && bun run test",
    },
    {
      type: "tool-result",
      id: "f3",
      exitCode: 1,
      output:
        "vitest v4.0.2\nNo test files found, exiting with code 1\n\nfilter:  (none)\ninclude: **/*.{test,spec}.?(c|m)[jt]s?(x)",
    },
    {
      type: "thought",
      id: "f4",
      text: "The include globs are the root defaults, so the workspace file is ignored. vitest 4 replaced `vitest.workspace.ts` with `test.projects`.",
    },
    {
      type: "tool-call",
      id: "f5",
      tool: "Edit",
      command: "vitest.config.ts",
    },
    {
      type: "tool-result",
      id: "f6",
      output:
        '+    projects: [\n+      { extends: true, test: { name: "unit", environment: "node" } },\n+      { extends: true, test: { name: "dom", environment: "happy-dom" } },\n+    ],\n-    coverage: { all: true, provider: "v8" },\n+    coverage: { provider: "v8" },',
    },
    {
      type: "tool-call",
      id: "f7",
      tool: "Bash",
      command: "git rm vitest.workspace.ts && bun run test && bun run lint",
    },
    {
      type: "tool-result",
      id: "f8",
      exitCode: 0,
      output:
        " ✓ unit (318 tests)\n ✓ dom (94 tests)\n Test Files  61 passed (61)\n      Tests  412 passed (412)\n\neslint: 0 problems",
    },
    {
      type: "tool-call",
      id: "f9",
      tool: "Bash",
      command:
        'git commit -am "chore: move vitest workspace to test.projects" && git push',
    },
    {
      type: "tool-result",
      id: "f10",
      exitCode: 0,
      output:
        "To github.com:acme/storefront.git\n   9b1e4d2..e07a3c5  renovate/dev-deps -> renovate/dev-deps",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "This one is closed. #470 shipped in yesterday's build with no runtime changes.",
  fixer: "Only vitest.config.ts changed, plus deleting the old workspace file.",
};

export const hnd80: ThreadFixture = {
  detail: {
    id: "hnd-80",
    key: "HND-80",
    title: "Bump vitest, eslint and @types/* (Renovate #470)",
    status: "done",
    opened: "Yesterday, 07:20",
    repo: "acme/storefront",
    source: { icon: "github", label: "GitHub", issueKey: "Renovate #470" },
    budget: { used: sumAgentCost(agents), limit: 3 },
    participants: [VIEWER, ...agents],
  },
  list: {
    status: "done",
    source: "github",
    sourceRef: "Renovate #470",
    lastUpdate: { authorId: YOU_ID, text: "Merged #470, thanks." },
    updatedMinutesAgo: 1620,
    unread: false,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-fixer-80": {
      sandbox: {
        vm: "vm-6c20",
        region: "us-east-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 27m",
      },
    },
  },
};
