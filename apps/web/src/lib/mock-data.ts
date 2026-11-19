// Mock data for the app shell (DESIGN.md 8.x). Everything the sidebar, top bar,
// menus and dashboard render today comes from here until the backend exists.

export type ThreadStatus =
  | "backlog"
  | "todo"
  | "progress"
  | "review"
  | "done"
  | "failed"
  | "cancelled";

export type HarnessName =
  | "Claude Code"
  | "Codex"
  | "Cursor"
  | "Devin"
  | "Gemini CLI"
  | "Custom";

/** Harness hues from DESIGN.md 2.3 (semantic tokens, assigned once). */
export const harnessHue: Record<HarnessName, string> = {
  "Claude Code": "var(--orange)",
  Codex: "var(--teal)",
  Cursor: "var(--blue)",
  Devin: "var(--violet)",
  "Gemini CLI": "var(--rose)",
  Custom: "var(--gray)",
};

/** Entity colours (projects, teams, workspaces, people) from DESIGN.md 2.3. */
export const entityColor = {
  indigo: "#5A67D8",
  blue: "#3B82C4",
  violet: "#8662C9",
  teal: "#23918A",
  rose: "#C54B78",
  amber: "#C48A1E",
  green: "#3D8E5F",
  slate: "#6B7280",
  orange: "#C0612B",
} as const;

export type EntityColor = keyof typeof entityColor;

export interface Workspace {
  color: EntityColor;
  id: string;
  name: string;
  plan: "Pro" | "Free" | "Team";
  unread: boolean;
}

export const workspaces: Workspace[] = [
  {
    id: "acme",
    name: "Acme Robotics",
    plan: "Pro",
    color: "indigo",
    unread: false,
  },
  {
    id: "side",
    name: "Side project",
    plan: "Free",
    color: "teal",
    unread: true,
  },
  {
    id: "labs",
    name: "Handoff Labs",
    plan: "Team",
    color: "rose",
    unread: false,
  },
];

export const currentWorkspace = workspaces[0] as Workspace;

export interface Counts {
  activeRuns: number;
  harnessDisconnected: boolean;
  inbox: number;
  members: number;
  myThreads: number;
  needsReview: number;
  onlineAgents: number;
}

export const counts: Counts = {
  inbox: 4,
  myThreads: 12,
  needsReview: 3,
  activeRuns: 5,
  onlineAgents: 8,
  members: 12,
  harnessDisconnected: true,
};

export interface MockThread {
  agent?: string;
  cost?: string;
  harness?: HarnessName;
  key: string;
  project?: string;
  status: ThreadStatus;
  time: string;
  title: string;
}

export interface MockAgent {
  harness: HarnessName;
  id: string;
  liveRuns?: number;
  name: string;
  status: "running" | "idle" | "error" | "offline";
  threads: MockThread[];
  totalThreads: number;
  unread?: number;
}

export const agents: MockAgent[] = [
  {
    id: "web-builder",
    name: "web-builder",
    harness: "Claude Code",
    status: "running",
    liveRuns: 2,
    totalThreads: 14,
    threads: [
      {
        key: "HND-42",
        title: "Fix OAuth refresh loop",
        status: "progress",
        time: "now",
      },
      {
        key: "HND-57",
        title: "Add workspace switcher",
        status: "progress",
        time: "4m",
      },
    ],
  },
  {
    id: "api-worker",
    name: "api-worker",
    harness: "Codex",
    status: "idle",
    unread: 1,
    totalThreads: 9,
    threads: [
      {
        key: "HND-39",
        title: "Rate-limit the webhook endpoint",
        status: "review",
        time: "2h",
      },
    ],
  },
  {
    id: "ui-polish",
    name: "ui-polish",
    harness: "Cursor",
    status: "idle",
    totalThreads: 6,
    threads: [
      {
        key: "HND-31",
        title: "Dense table density pass",
        status: "done",
        time: "1d",
      },
    ],
  },
  {
    id: "migrations",
    name: "migrations",
    harness: "Devin",
    status: "error",
    totalThreads: 3,
    threads: [
      {
        key: "HND-28",
        title: "Backfill thread owners",
        status: "failed",
        time: "3h",
      },
    ],
  },
];

export interface MockTeam {
  color: EntityColor;
  defaultOpen: boolean;
  id: string;
  name: string;
  triage: number;
}

export const teams: MockTeam[] = [
  {
    id: "platform",
    name: "Platform",
    color: "indigo",
    triage: 2,
    defaultOpen: true,
  },
  {
    id: "growth",
    name: "Growth",
    color: "rose",
    triage: 0,
    defaultOpen: false,
  },
  { id: "infra", name: "Infra", color: "teal", triage: 1, defaultOpen: false },
];

export type Favorite =
  | {
      kind: "thread";
      id: string;
      key: string;
      title: string;
      status: ThreadStatus;
    }
  | { kind: "project"; id: string; title: string; color: EntityColor }
  | { kind: "view"; id: string; title: string }
  | { kind: "folder"; id: string; title: string; count: number };

export const favorites: Favorite[] = [
  {
    kind: "thread",
    id: "f1",
    key: "HND-42",
    title: "Fix OAuth refresh loop",
    status: "progress",
  },
  { kind: "project", id: "f2", title: "Web app", color: "blue" },
  { kind: "view", id: "f3", title: "My open PRs" },
  { kind: "folder", id: "f4", title: "Launch week", count: 2 },
];

export const usage = {
  minutesUsed: 1240,
  minutesTotal: 2000,
  plan: "Pro trial",
  daysLeft: 9,
  tokens: "18.4M",
  cost: "$212.40",
} as const;

export interface MockNotification {
  body: string;
  color: EntityColor;
  id: string;
  initials: string;
  time: string;
  title: string;
  unread: boolean;
}

export const notifications: MockNotification[] = [
  {
    id: "n1",
    title: "web-builder needs review",
    body: "HND-42 Fix OAuth refresh loop finished with 3 file changes.",
    time: "2m",
    unread: true,
    initials: "WB",
    color: "orange",
  },
  {
    id: "n2",
    title: "Run failed · migrations",
    body: "HND-28 Backfill thread owners exited with code 1.",
    time: "3h",
    unread: true,
    initials: "MG",
    color: "violet",
  },
  {
    id: "n3",
    title: "Priya mentioned you",
    body: "“@yuzu can you confirm the rate limit for HND-39?”",
    time: "5h",
    unread: true,
    initials: "PS",
    color: "rose",
  },
  {
    id: "n4",
    title: "api-worker asked a question",
    body: "Should the webhook retry use exponential backoff?",
    time: "1d",
    unread: false,
    initials: "AW",
    color: "teal",
  },
];

export interface LiveRun {
  agent: string;
  cost: string;
  elapsed: string;
  harness: HarnessName;
  id: string;
  key: string;
  state: "running" | "queued" | "failed";
  title: string;
}

export const liveRuns: LiveRun[] = [
  {
    id: "r1",
    key: "HND-42",
    title: "Fix OAuth refresh loop",
    agent: "web-builder",
    harness: "Claude Code",
    elapsed: "00:04:12",
    cost: "$0.41",
    state: "running",
  },
  {
    id: "r2",
    key: "HND-57",
    title: "Add workspace switcher",
    agent: "web-builder",
    harness: "Claude Code",
    elapsed: "00:01:03",
    cost: "$0.08",
    state: "running",
  },
  {
    id: "r3",
    key: "HND-39",
    title: "Rate-limit the webhook endpoint",
    agent: "api-worker",
    harness: "Codex",
    elapsed: "00:12:48",
    cost: "$1.12",
    state: "running",
  },
  {
    id: "r4",
    key: "HND-60",
    title: "Write release notes",
    agent: "ui-polish",
    harness: "Cursor",
    elapsed: "—",
    cost: "$0.00",
    state: "queued",
  },
  {
    id: "r5",
    key: "HND-28",
    title: "Backfill thread owners",
    agent: "migrations",
    harness: "Devin",
    elapsed: "00:00:31",
    cost: "$0.03",
    state: "failed",
  },
];

export const recentThreads: MockThread[] = [
  {
    key: "HND-42",
    title: "Fix OAuth refresh loop",
    status: "progress",
    time: "now",
    agent: "web-builder",
    harness: "Claude Code",
    project: "Web app",
    cost: "$0.41",
  },
  {
    key: "HND-39",
    title: "Rate-limit the webhook endpoint",
    status: "review",
    time: "2h",
    agent: "api-worker",
    harness: "Codex",
    project: "API",
    cost: "$1.12",
  },
  {
    key: "HND-57",
    title: "Add workspace switcher",
    status: "progress",
    time: "4m",
    agent: "web-builder",
    harness: "Claude Code",
    project: "Web app",
    cost: "$0.08",
  },
  {
    key: "HND-31",
    title: "Dense table density pass",
    status: "done",
    time: "1d",
    agent: "ui-polish",
    harness: "Cursor",
    project: "Web app",
    cost: "$0.66",
  },
  {
    key: "HND-28",
    title: "Backfill thread owners",
    status: "failed",
    time: "3h",
    agent: "migrations",
    harness: "Devin",
    project: "Data",
    cost: "$0.03",
  },
];

export interface DashboardStat {
  delta: string;
  label: string;
  tone: "good" | "bad" | "neutral";
  value: string;
}

export const dashboardStats: DashboardStat[] = [
  { label: "Active runs", value: "5", delta: "2 queued", tone: "neutral" },
  { label: "Needs review", value: "3", delta: "oldest 2h", tone: "neutral" },
  {
    label: "Merged this week",
    value: "11",
    delta: "+4 vs last week",
    tone: "good",
  },
  { label: "Failed runs", value: "1", delta: "needs attention", tone: "bad" },
];

export const changelogTeaser = "Codex and Cursor harnesses, plus a usage meter";

const WHITESPACE = /\s+/u;

export const initialsOf = (name: string) =>
  name
    .split(WHITESPACE)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
