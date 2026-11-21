// MOCK: HND-85. The nightly events backfill fails on the 2026-10 partition
// because some events have a null session_id. Analyst finds the cause and
// tries a rerun, the sandbox runs out of memory twice, and the lead stops at
// its "Repeated failures" escalation trigger and posts a plan for Omar.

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
    status: "error",
    activity: "Stopped after two failed attempts; plan posted for @omar",
    lastActive: "1h ago",
    cost: 0.26,
  }),
  worker("analyst", LEAD_ID, {
    role: "Find the null session ids and rerun the partition",
    sandbox: "vm-d915 · eu-west-1",
    sessionId: "ses-analyst-85",
    status: "error",
    activity: "Out of memory on partition 2026-10 (attempt 2 of 2)",
    lastActive: "1h ago",
    cost: 2.36,
  }),
];

const links: ThreadLink[] = [
  {
    id: "link-linear",
    kind: "ticket",
    provider: "linear",
    ref: "DATA-77",
    title: "Backfill events_v2 for October",
    url: "https://linear.app/acme/issue/DATA-77/backfill-events-v2-for-october",
    state: "Blocked",
    linkedById: "omar",
    how: "linked manually",
    at: "09:03",
  },
  {
    id: "link-issue",
    kind: "issue",
    provider: "github",
    ref: "acme/data-pipeline#64",
    title: "posthog-node 4.2 stopped sending $session_id on server events",
    url: "https://github.com/acme/data-pipeline/issues/64",
    state: "Open",
    linkedById: LEAD_ID,
    how: "opened the issue",
    at: "10:06",
  },
];

const activities: Activity[] = [
  {
    type: "signal",
    id: "a1",
    at: "08:55",
    source: "clickhouse",
    label: "ClickHouse job failure",
    issueKey: "job/events_backfill",
    title: "events_backfill failed on partition 2026-10",
    context: "Job events_backfill · table events_v2 · Code: 349",
    environment: "production",
    stats: [
      { label: "Failed runs", value: "3" },
      { label: "Partition", value: "2026-10", mono: true },
      { label: "Column", value: "session_id", mono: true },
      { label: "First failed", value: "03:10 today" },
    ],
  },
  {
    type: "message",
    id: "a2",
    at: "08:55",
    authorId: LEAD_ID,
    body: "Triage: the nightly `events_backfill` job failed at 03:10 on partition 2026-10 with `Code: 349. Cannot convert NULL value to non-Nullable type` on session_id. The 2026-09 partition went through fine. Plan: @analyst finds which events have a null session_id and why, then reruns the partition with nulls mapped to a synthetic session. Keeping this in-house: a pipeline job, no deploy or security surface. Budget cap is $5.",
  },
  {
    type: "delegation",
    id: "a3",
    at: "08:56",
    fromId: LEAD_ID,
    toId: "analyst",
    task: "Find how many events in the 2026-10 partition have a null session_id and where they come from. Propose a mapping, then rerun the backfill for 2026-10 only.",
  },
  {
    type: "event",
    id: "a4",
    at: "09:02",
    actorId: "omar",
    kind: "joined",
    text: "joined the thread",
  },
  {
    type: "event",
    id: "a5",
    at: "09:03",
    actorId: "omar",
    kind: "linked",
    text: "linked Linear ticket `DATA-77`",
  },
  {
    type: "update",
    id: "a6",
    at: "09:24",
    authorId: "analyst",
    summary:
      "Found the nulls: 3.1M events in 2026-10 have no session_id, all sent by the server-side SDK after the Oct 14 upgrade to posthog-node 4.2.0, which stopped forwarding session ids. `events_v2.session_id` is not Nullable, so the INSERT fails.",
    facts: [
      { label: "Rows", value: "3,148,207 of 412M in 2026-10" },
      { label: "Source", value: "posthog-node 4.2.0 (since Oct 14)" },
      { label: "Column", value: "events_v2.session_id String", mono: true },
      {
        label: "Mapping",
        value: "'srv-' || distinct_id || '-' || toDate(timestamp)",
        mono: true,
      },
    ],
  },
  {
    type: "message",
    id: "a7",
    at: "09:30",
    authorId: "omar",
    body: "Makes sense. Go ahead with the synthetic id, but don't touch the 2026-11 partition: the live job owns it.",
  },
  {
    type: "event",
    id: "a8",
    at: "09:31",
    actorId: "analyst",
    kind: "status",
    text: "started the rerun on partition 2026-10",
  },
  {
    type: "event",
    id: "a9",
    at: "09:48",
    actorId: "analyst",
    kind: "status",
    text: "failed attempt 1: the sandbox ran out of memory (8 GiB)",
  },
  {
    type: "message",
    id: "a10",
    at: "09:50",
    authorId: "analyst",
    body: "Attempt 1 ran out of memory in the GROUP BY on distinct_id. Retrying with `max_bytes_before_external_group_by = 4G` so the aggregation spills to disk.",
  },
  {
    type: "event",
    id: "a11",
    at: "10:04",
    actorId: "analyst",
    kind: "status",
    text: "failed attempt 2: the sandbox ran out of memory again",
  },
  {
    type: "event",
    id: "a12",
    at: "10:05",
    actorId: LEAD_ID,
    kind: "escalated",
    text: "stopped the thread: two attempts failed in a row (Repeated failures)",
  },
  {
    type: "message",
    id: "a13",
    at: "10:06",
    authorId: LEAD_ID,
    body: "Stopped after two failed attempts, at $2.62 of $5. The rerun needs more than the sandbox's 8 GiB because the synthetic id groups all 412M rows at once. Options: 1) Backfill one day at a time (31 INSERTs of about 13M rows); the 2026-09 run peaked at 2.1 GiB per day. 2) Run it on the cluster as one INSERT ... SELECT with `max_memory_usage = 20G`, which needs production write access. 3) Either way, pin posthog-node to 4.1.x until upstream fixes session ids; I opened acme/data-pipeline#64. @omar which do you want? I'll restart with option 1 if you say so.",
  },
];

const transcripts: Record<string, SessionItem[]> = {
  orchestrator: [
    {
      type: "thought",
      id: "o1",
      text: "Job failure on one partition, previous one fine. Data problem, not code: Analyst first.",
    },
    {
      type: "thought",
      id: "o2",
      text: "Second out-of-memory in a row. That's my Repeated failures trigger. Stop instead of retrying a third time and write up the options.",
    },
    {
      type: "message",
      id: "o3",
      authorId: LEAD_ID,
      text: "Stopped the thread and asked @omar to pick a plan.",
    },
  ],
  analyst: [
    {
      type: "message",
      id: "an1",
      authorId: LEAD_ID,
      text: "Find how many events in 2026-10 have a null session_id and where they come from. Propose a mapping, then rerun the backfill for 2026-10 only.",
    },
    {
      type: "tool-call",
      id: "an2",
      tool: "Bash",
      command:
        "clickhouse-client -q \"SELECT properties['$lib'] lib, properties['$lib_version'] v, count() FROM events_raw WHERE toYYYYMM(timestamp) = 202610 AND session_id IS NULL GROUP BY lib, v ORDER BY 3 DESC\"",
    },
    {
      type: "tool-result",
      id: "an3",
      exitCode: 0,
      output:
        "posthog-node\t4.2.0\t3148207\n\n1 row in set. Elapsed: 6.204 sec. Processed 412.06 million rows.",
    },
    {
      type: "thought",
      id: "an4",
      text: "All from one SDK version. Map them to a per-user, per-day synthetic session so session metrics stay roughly right.",
    },
    {
      type: "message",
      id: "an5",
      authorId: "omar",
      text: "Go ahead, but leave 2026-11 alone.",
    },
    {
      type: "tool-call",
      id: "an6",
      tool: "Bash",
      command:
        "clickhouse-client --max_memory_usage=8G -q \"INSERT INTO events_v2 SELECT ..., coalesce(session_id, concat('srv-', distinct_id, '-', toString(toDate(timestamp)))) FROM events_raw WHERE toYYYYMM(timestamp) = 202610\"",
    },
    {
      type: "tool-result",
      id: "an7",
      exitCode: 241,
      output:
        "Code: 241. DB::Exception: Memory limit (for query) exceeded: would use 8.02 GiB (attempt to allocate chunk of 134217728 bytes), maximum: 8.00 GiB. (MEMORY_LIMIT_EXCEEDED)\n✗ attempt 1/2 failed",
    },
    {
      type: "thought",
      id: "an8",
      text: "The aggregation state for distinct_id doesn't fit. Let it spill to disk and try once more.",
    },
    {
      type: "tool-call",
      id: "an9",
      tool: "Bash",
      command:
        'clickhouse-client --max_memory_usage=8G --max_bytes_before_external_group_by=4G -q "INSERT INTO events_v2 SELECT ... WHERE toYYYYMM(timestamp) = 202610"',
    },
    {
      type: "tool-result",
      id: "an10",
      exitCode: 241,
      output:
        "Code: 241. DB::Exception: Memory limit (total) exceeded: would use 8.00 GiB, current RSS 7.94 GiB. (MEMORY_LIMIT_EXCEEDED)\n✗ attempt 2/2 failed, stopping",
    },
    {
      type: "message",
      id: "an11",
      authorId: "analyst",
      text: "Failed twice on memory. Day-by-day batches should fit: 2026-09 peaked at 2.1 GiB per day.",
    },
  ],
};

const replies: Record<string, string> = {
  orchestrator:
    "I'm stopped until someone picks a plan. Option 1 (day by day) is the safest and fits the sandbox.",
  analyst:
    "Day-by-day batches would take about 40 minutes in total. None of the 2026-11 data is touched either way.",
};

export const hnd85: ThreadFixture = {
  detail: {
    id: "hnd-85",
    key: "HND-85",
    title: "Backfill fails on events with null session_id",
    status: "failed",
    opened: "Today, 08:55",
    repo: "acme/data-pipeline",
    source: {
      icon: "clickhouse",
      label: "ClickHouse",
      issueKey: "events_backfill",
    },
    budget: { used: sumAgentCost(agents), limit: 5 },
    participants: [OMAR, ...agents],
  },
  list: {
    status: "failed",
    source: "clickhouse",
    sourceRef: "events_backfill",
    lastUpdate: {
      authorId: LEAD_ID,
      text: "Stopped after two out-of-memory failures on 2026-10. Plan posted for @omar.",
    },
    updatedMinutesAgo: 72,
    unread: true,
  },
  links,
  activities,
  transcripts,
  replies,
  sessionOverrides: {
    "ses-analyst-85": {
      sandbox: {
        vm: "vm-d915",
        region: "eu-west-1",
        size: "4 vCPU · 8 GB",
        uptime: "ran 1h 08m",
      },
      lastActivity: "Stopped: out of memory twice on partition 2026-10",
    },
  },
};
