// MOCK: HND-91. A PostHog funnel alert: signup conversion fell on mobile
// Safari after a storefront release. The lead keeps it in-house (analytics
// plus a front-end bug, no specialist charter applies): Analyst confirms and
// isolates the drop, Investigator finds the focus bug. Still running.

import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import {
  lead,
  MAYA,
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
    status: "working",
    activity: "Waiting on Investigator's fix for the focus loop",
    lastActive: "4m ago",
    cost: 0.24,
  }),
  worker("analyst", LEAD_ID, {
    role: "Confirm and isolate the funnel drop",
    sandbox: "vm-81d0 · eu-west-1",
    sessionId: "ses-analyst-91",
    status: "done",
    activity: "Isolated the drop to iOS 18 Mobile Safari, step 2",
    lastActive: "1h ago",
    cost: 0.92,
  }),
  worker("investigator", LEAD_ID, {
    role: "Find why the email field loses focus",
    sandbox: "vm-a43c · eu-west-1",
    sessionId: "ses-investigator-91",
    status: "working",
    activity: "Testing a resize guard in useAutofocus on iOS 17 and 18",
    activityElapsed: 186,
    lastActive: "now",
    cost: 0.71,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-release",
    kind: "release",
    provider: "vercel",
    ref: "dpl_3Hn7cW",
    title: "storefront@2026.11.19-2",
    url: "https://vercel.com/acme/storefront/deployments",
    detail: "Production · deployed yesterday 16:40",
    how: "from the PostHog release annotation",
    at: "09:13",
  },
  {
    id: "link-linear",
    kind: "ticket",
    provider: "linear",
    ref: "GROW-141",
    title: "Mobile signup drop after Nov 19 release",
    url: "https://linear.app/acme/issue/GROW-141/mobile-signup-drop-after-nov-19-release",
    state: "In progress",
    linkedById: "maya",
    how: "linked manually",
    at: "09:22",
  },
  {
    id: "link-pr-458",
    kind: "pull-request",
    provider: "github",
    ref: "#458",
    title: "feat(signup): autofocus the email field on step 2",
    url: "https://github.com/acme/storefront/pull/458",
    state: "Merged",
    linkedById: "investigator",
    how: "linked it as the suspect change",
    at: "11:14",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "09:12",
    source: "posthog",
    label: "PostHog alert",
    issueKey: "alert/mobile-signup",
    title: "Mobile signup funnel: step 2 conversion down 18 points",
    context: "Insight · Signup funnel (Mobile Safari)",
    environment: "production",
    stats: [
      { label: "Conversion", value: "61.4% → 43.2%" },
      { label: "Segment", value: "Mobile Safari" },
      { label: "Started", value: "Nov 19, 16:52" },
      { label: "Release", value: "storefront@2026.11.19-2", mono: true },
    ],
  },
  {
    type: "message",
    id: "a2",
    at: "09:13",
    authorId: LEAD_ID,
    body: "Triage: signup step 2 (email) conversion on Mobile Safari fell from 61% to 43% since storefront@2026.11.19-2 went out yesterday at 16:40. Desktop and Android are flat. Plan: 1) confirm the drop is real and isolate it, 2) find the front-end cause. Keeping this in-house: it's funnel analysis and a UI bug, with no auth, payments, deploy or test-suite work, so no specialist charter applies. Budget cap is $8.",
  },
  {
    type: "delegation",
    id: "a3",
    at: "09:13",
    fromId: LEAD_ID,
    toId: "analyst",
    task: "Confirm the Mobile Safari signup drop is real (not tracking loss), then segment it by OS version, step and release. Pull a sample of session replays from users who abandoned step 2.",
  },
  {
    type: "event",
    id: "a4",
    at: "09:20",
    actorId: "maya",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "event",
    id: "a5",
    at: "09:22",
    actorId: "maya",
    kind: "linked",
    text: "linked Linear ticket `GROW-141`",
  },
  {
    type: "event",
    id: "a6",
    at: "09:28",
    actorId: "maya",
    kind: "takeover",
    text: "took over @analyst's session to watch replays",
  },
  {
    type: "event",
    id: "a7",
    at: "09:36",
    actorId: "maya",
    kind: "handback",
    text: "handed the session back to @analyst",
  },
  {
    type: "update",
    id: "a8",
    at: "09:41",
    authorId: "analyst",
    summary:
      "The drop is real and narrow: iOS 18 Mobile Safari only, step 2 (email), starting 12 minutes after release 2026.11.19-2. Page views on /signup/verify are steady, so it isn't tracking loss. In replays the email field blurs as the keyboard opens; users tap it 3 to 6 times, then leave.",
    facts: [
      { label: "Segment", value: "iOS 18.0–18.1 · Mobile Safari" },
      { label: "Step 2 conversion", value: "61.4% → 43.2%" },
      { label: "Started", value: "Nov 19, 16:52 (12 min after deploy)" },
      { label: "Evidence", value: "31 of 38 replays show a refocus loop" },
      {
        label: "Query",
        value: "insight/signup-funnel?breakdown=$os_version",
        mono: true,
      },
    ],
  },
  {
    type: "event",
    id: "a9",
    at: "09:41",
    actorId: "analyst",
    kind: "status",
    text: "finished its task",
  },
  {
    type: "delegation",
    id: "a10",
    at: "09:44",
    fromId: LEAD_ID,
    toId: "investigator",
    task: "Find what in storefront@2026.11.19-2 makes the email field lose focus on iOS Safari when the keyboard opens. Start from Analyst's replays (rec_9f2a, rec_9f31) and the release diff under src/app/signup/.",
  },
  {
    type: "message",
    id: "a11",
    at: "10:02",
    authorId: "maya",
    body: "@orchestrator if it's the autofocus change from #458, can we just turn it off for iOS while the fix ships?",
  },
  {
    type: "message",
    id: "a12",
    at: "10:03",
    authorId: LEAD_ID,
    body: "Possibly. `signup_autofocus` is a client flag, so turning it off needs no deploy. I'll wait for @investigator to confirm it's the cause before suggesting it.",
  },
  {
    type: "update",
    id: "a13",
    at: "11:14",
    authorId: "investigator",
    summary:
      "Reproduced in the iOS 18.1 simulator. The new `useAutofocus` hook calls `focus()` on every `visualViewport` resize. When the keyboard opens the viewport shrinks, the hook refocuses, Safari closes and reopens the keyboard, and the field ends up blurred.",
    facts: [
      { label: "Cause", value: "focus() on every visualViewport resize" },
      {
        label: "Files",
        value: "src/app/signup/use-autofocus.ts, src/app/signup/email-step.tsx",
        mono: true,
        paths: true,
      },
      { label: "Introduced in", value: "#458 · 7d21f0c", mono: true },
      {
        label: "Confidence",
        value: "High in the simulator (6/6); not yet checked on a device",
      },
    ],
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Funnel drop, one browser, right after a storefront release. No errors in Sentry, so start with analysis, not a stack trace.",
    },
    {
      type: "thought",
      id: "o2",
      text: "Checked specialists: Security (no auth or secrets), Release (its funnel rule only notifies, and a rollback is overkill for one browser), QA (not a test failure). Keeping it.",
    },
    {
      type: "message",
      id: "o3",
      authorId: LEAD_ID,
      text: "Delegated the segmentation to @analyst, then the root cause to @investigator.",
    },
  ],
  analyst: [
    {
      type: "message",
      id: "an1",
      authorId: LEAD_ID,
      text: "Confirm the Mobile Safari signup drop is real, then segment it by OS version, step and release. Pull session replays from users who abandoned step 2.",
    },
    {
      type: "tool-call",
      id: "an2",
      tool: "Bash",
      command:
        "posthog query funnel signup --breakdown '$os_version' --filter 'browser=Mobile Safari' --since -48h",
    },
    {
      type: "tool-result",
      id: "an3",
      exitCode: 0,
      output:
        "os_version  step1   step2   conv\n18.1        11,904  5,138   43.2%\n18.0         3,212  1,402   43.6%\n17.6         3,124  1,921   61.5%",
    },
    {
      type: "thought",
      id: "an4",
      text: "Only iOS 18 regressed; 17.6 converts like before. Check page views on step 2 to rule out lost events.",
    },
    {
      type: "tool-call",
      id: "an5",
      tool: "Bash",
      command:
        "clickhouse-client -q \"SELECT toStartOfHour(timestamp) h, count() FROM events WHERE event = '$pageview' AND path = '/signup/verify' AND day >= today() - 2 GROUP BY h ORDER BY h\"",
    },
    {
      type: "tool-result",
      id: "an6",
      exitCode: 0,
      output: "48 rows in set. Elapsed: 0.388 sec.\n(no gap after 16:40)",
    },
    {
      type: "message",
      id: "an7",
      authorId: "maya",
      text: "Taking over for a bit, I want to watch a few replays myself.",
    },
    {
      type: "tool-call",
      id: "an8",
      tool: "Bash",
      command:
        "posthog replays list --filter 'browser=Mobile Safari,os_version>=18' --path /signup/verify --limit 5",
    },
    {
      type: "tool-result",
      id: "an9",
      exitCode: 0,
      output:
        "rec_9f2a  42s  rage_clicks=6  /signup/verify\nrec_9f31  38s  rage_clicks=4  /signup/verify\nrec_9f44  51s  rage_clicks=9  /signup/verify",
    },
    {
      type: "message",
      id: "an10",
      authorId: "maya",
      text: "Yep, the field keeps losing focus when the keyboard comes up. Handing back.",
    },
    {
      type: "message",
      id: "an11",
      authorId: "analyst",
      text: "31 of 38 replays show the same refocus loop. Posting the segmentation to the thread.",
    },
  ],
  investigator: [
    {
      type: "message",
      id: "iv1",
      authorId: LEAD_ID,
      text: "Find what in storefront@2026.11.19-2 makes the email field lose focus on iOS Safari when the keyboard opens.",
    },
    {
      type: "tool-call",
      id: "iv2",
      tool: "Bash",
      command:
        "git log --oneline v2026.11.19-1..v2026.11.19-2 -- src/app/signup",
    },
    {
      type: "tool-result",
      id: "iv3",
      exitCode: 0,
      output:
        "7d21f0c feat(signup): autofocus the email field on step 2 (#458)",
    },
    {
      type: "tool-call",
      id: "iv4",
      tool: "Read",
      command: "src/app/signup/use-autofocus.ts:8-19",
    },
    {
      type: "tool-result",
      id: "iv5",
      output:
        'useEffect(() => {\n  const refocus = () => ref.current?.focus();\n  refocus();\n  window.visualViewport?.addEventListener("resize", refocus);\n  return () =>\n    window.visualViewport?.removeEventListener("resize", refocus);\n}, [ref]);',
    },
    {
      type: "thought",
      id: "iv6",
      text: "Opening the keyboard resizes the visual viewport, which calls focus() again while Safari is mid-transition. That would explain the blur loop.",
    },
    {
      type: "tool-call",
      id: "iv7",
      tool: "Bash",
      command:
        "bunx playwright test e2e/signup.spec.ts --project 'Mobile Safari (iOS 18.1)' --repeat-each 6",
    },
    {
      type: "tool-result",
      id: "iv8",
      exitCode: 1,
      output:
        "✗ keeps focus on the email field after the keyboard opens (6/6 failed)\n  Expected: focused\n  Received: blurred after 2 focus events",
    },
    {
      type: "message",
      id: "iv9",
      authorId: "investigator",
      text: "Reproduced 6/6. The resize listener is the cause. Trying a guard that only focuses on mount.",
    },
    {
      type: "tool-call",
      id: "iv10",
      tool: "Edit",
      command: "src/app/signup/use-autofocus.ts",
    },
    {
      type: "tool-result",
      id: "iv11",
      output:
        '-  window.visualViewport?.addEventListener("resize", refocus);\n+  // Focus once on mount; refocusing on resize fights the iOS keyboard.',
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "Investigator has the cause. Once the guard passes on iOS 17 and 18, I'll send it to Fixer as a PR and suggest turning off `signup_autofocus` for iOS until it ships.",
  analyst:
    "Android Chrome and desktop Safari convert the same as last week, so this is iOS 18 only.",
  investigator:
    "The guard keeps focus in 6/6 simulator runs so far. I still need a real device to be sure.",
};

export const hnd91: ThreadFixture = {
  detail: {
    id: "hnd-91",
    key: "HND-91",
    title: "Signup conversion dropped 18% on mobile Safari",
    status: "progress",
    opened: "Today, 09:12",
    repo: "acme/storefront",
    source: { icon: "posthog", label: "PostHog", issueKey: "Signup funnel" },
    budget: { used: sumAgentCost(agents), limit: 8 },
    participants: [MAYA, ...agents],
  },
  list: {
    status: "running",
    source: "posthog",
    sourceRef: "Signup funnel",
    lastUpdate: {
      authorId: "investigator",
      text: "Reproduced: the email field loses focus when the keyboard opens on iOS 18.",
    },
    updatedMinutesAgo: 4,
    unread: true,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-analyst-91": {
      sandbox: {
        vm: "vm-81d0",
        region: "eu-west-1",
        size: "8 vCPU · 16 GB",
        uptime: "ran 28m",
      },
      lastActivity:
        "Posted the segmentation after Maya handed the session back",
    },
    "ses-investigator-91": {
      sandbox: {
        vm: "vm-a43c",
        region: "eu-west-1",
        size: "4 vCPU · 8 GB",
        uptime: "1h 34m",
      },
    },
  },
};
