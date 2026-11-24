import type {
  Id,
  TableNames,
} from "@handoff/backend/convex/_generated/dataModel";
import type { BoardCard } from "#/components/threads/board/board-model.ts";
import type { RoleColor, RoleIcon } from "#/lib/role-look.ts";

// One fictional workspace for every landing mock: Acme, repos acme/web and
// acme/api, the lead orchestrator Handoff, a Platform specialist and four
// agent roles. Board cards are typed `BoardCard` so the real ThreadCardBody
// renders them and the compiler catches schema drift. Timestamps are fixed
// (never Date.now()) so the server and client render the same markup.

/** Fixture ids for static marketing data; never sent to Convex. */
const mockId = <T extends TableNames>(value: string) => value as Id<T>;

/** 2026-11-02 09:00 UTC; only relative strings are ever shown. */
const FIXED_AT = 1_793_610_000_000;

export interface MockRole {
  color: RoleColor;
  harnessId: string;
  icon: RoleIcon;
  name: string;
  slug: string;
}

export const ROLES = {
  fixer: {
    name: "Fixer",
    slug: "fixer",
    icon: "wrench",
    color: "amber",
    harnessId: "claude-code",
  },
  tester: {
    name: "Tester",
    slug: "tester",
    icon: "flask",
    color: "teal",
    harnessId: "cursor",
  },
  reviewer: {
    name: "Reviewer",
    slug: "reviewer",
    icon: "eye",
    color: "violet",
    harnessId: "claude-code",
  },
  researcher: {
    name: "Researcher",
    slug: "researcher",
    icon: "search",
    color: "blue",
    harnessId: "github-copilot",
  },
} as const satisfies Record<string, MockRole>;

type RoleKey = keyof typeof ROLES;

const LEADS = {
  handoff: {
    orchestratorId: mockId<"orchestrators">("orch-handoff"),
    name: "Handoff",
    slug: "handoff",
    icon: "logo",
  },
  platform: {
    orchestratorId: mockId<"orchestrators">("orch-platform"),
    name: "Platform",
    slug: "platform",
    icon: "database",
  },
} as const satisfies Record<string, NonNullable<BoardCard["lead"]>>;

type LeadKey = keyof typeof LEADS;

const worker = (
  role: RoleKey,
  lead: LeadKey,
  working: boolean
): BoardCard["agents"][number] => {
  const look = ROLES[role];
  return {
    key: `${look.slug}-1`,
    name: look.name,
    kind: "worker",
    status: working ? "working" : "done",
    activity: undefined,
    harnessId: look.harnessId,
    orchestratorId: LEADS[lead].orchestratorId,
    roleId: mockId<"agentRoles">(`role-${look.slug}`),
    roleSlug: look.slug,
    roleIcon: look.icon,
    roleColor: look.color,
  };
};

interface CardInput {
  budget?: number;
  cost: number;
  key: string;
  lead?: LeadKey;
  live?: boolean;
  plan?: [done: number, total: number];
  priority: BoardCard["priority"];
  repo?: "acme/web" | "acme/api";
  source?: BoardCard["source"];
  status: BoardCard["status"];
  title: string;
  /** Workers on the thread; working while the card is live. */
  workers?: RoleKey[];
}

const MANUAL: BoardCard["source"] = { kind: "manual", label: "Manual" };

const card = (input: CardInput): BoardCard => {
  const number = Number(input.key.split("-")[1]);
  const lead = input.lead ?? "handoff";
  const [planDone, planTotal] = input.plan ?? [0, 0];
  const hasLead = input.lead !== undefined || input.workers !== undefined;
  return {
    _id: mockId<"threads">(`thread-${input.key}`),
    key: input.key,
    number,
    title: input.title,
    status: input.status,
    priority: input.priority,
    attention: "none",
    scheduledStartAt: undefined,
    source: input.source ?? MANUAL,
    repositoryId: input.repo
      ? mockId<"repositories">(`repo-${input.repo}`)
      : undefined,
    repoFullName: input.repo,
    lead: hasLead ? LEADS[lead] : null,
    agents: (input.workers ?? []).map((role) =>
      worker(role, lead, input.live === true)
    ),
    planDone,
    planTotal,
    costUsd: input.cost,
    budgetLimitUsd: input.budget ?? 0,
    createdAt: FIXED_AT - number * 3_600_000,
    updatedAt: FIXED_AT,
    live: input.live === true,
    involvesViewer: false,
    assigneeUserId: undefined,
  };
};

export interface MockColumn {
  cards: BoardCard[];
  label: string;
  status: BoardCard["status"];
}

/** The hero board (spec §2.10 table), already sorted by priority. */
export const BOARD_COLUMNS: MockColumn[] = [
  {
    status: "backlog",
    label: "Backlog",
    cards: [
      card({
        key: "HND-251",
        title: "Add SAML sign-in for enterprise workspaces",
        status: "backlog",
        priority: "medium",
        repo: "acme/web",
        cost: 0,
      }),
      card({
        key: "HND-247",
        title: "Move session logs to cold storage after 30 days",
        status: "backlog",
        priority: "low",
        repo: "acme/api",
        cost: 0,
      }),
      card({
        key: "HND-239",
        title: "Spike: stream build logs over SSE",
        status: "backlog",
        priority: "none",
        cost: 0,
      }),
    ],
  },
  {
    status: "todo",
    label: "Todo",
    cards: [
      card({
        key: "HND-252",
        title: "Rate-limit the public webhook endpoint",
        status: "todo",
        priority: "high",
        repo: "acme/api",
        lead: "handoff",
        cost: 0,
      }),
      card({
        key: "HND-249",
        title: "Dark mode for billing emails",
        status: "todo",
        priority: "low",
        repo: "acme/web",
        lead: "handoff",
        cost: 0,
      }),
    ],
  },
  {
    status: "progress",
    label: "In progress",
    cards: [
      card({
        key: "HND-244",
        title: "Fix OAuth refresh loop on Safari",
        status: "progress",
        priority: "urgent",
        repo: "acme/web",
        live: true,
        plan: [3, 5],
        cost: 1.84,
        budget: 5,
        workers: ["fixer", "tester"],
      }),
      card({
        key: "HND-241",
        title: "Paginate the audit log API",
        status: "progress",
        priority: "medium",
        repo: "acme/api",
        live: true,
        plan: [2, 4],
        cost: 0.96,
        workers: ["researcher"],
      }),
      card({
        key: "HND-238",
        title: "Migrate avatars to tinted tiles",
        status: "progress",
        priority: "low",
        repo: "acme/web",
        live: true,
        plan: [4, 6],
        cost: 2.1,
        workers: ["fixer"],
      }),
    ],
  },
  {
    status: "review",
    label: "In review",
    cards: [
      card({
        key: "HND-236",
        title: "Show live cost in the thread header",
        status: "review",
        priority: "high",
        repo: "acme/web",
        plan: [5, 5],
        cost: 3.42,
        workers: ["fixer", "reviewer"],
      }),
      card({
        key: "HND-233",
        title: "Retry the flaky Playwright login test",
        status: "review",
        priority: "medium",
        repo: "acme/web",
        plan: [2, 2],
        cost: 0.58,
        workers: ["tester"],
      }),
    ],
  },
  {
    status: "done",
    label: "Done",
    cards: [
      card({
        key: "HND-229",
        title: "Dense table density pass",
        status: "done",
        priority: "low",
        repo: "acme/web",
        plan: [3, 3],
        cost: 1.12,
        workers: ["fixer"],
      }),
    ],
  },
];

/** The thread a Sentry signal opened (signals mock). */
export const SIGNAL_CARD: BoardCard = card({
  key: "HND-253",
  title: "Fix TypeError in checkout total",
  status: "progress",
  priority: "urgent",
  repo: "acme/web",
  lead: "platform",
  live: true,
  plan: [1, 4],
  cost: 0.22,
  workers: ["fixer"],
  source: { kind: "sentry", label: "Sentry" },
});

/** Fixer's 7-day stats (teammate mock). */
export const FIXER_STATS = {
  runs: 38,
  failed: 3,
  stopped: 2,
  succeeded: 33,
  successRate: "92%",
  avgDuration: "11m",
  costUsd: 41.2,
} as const;

/** Runs per day over the last 30 days, oldest first. */
export const FIXER_DAILY_RUNS = [
  2, 4, 3, 0, 1, 5, 6, 4, 3, 0, 0, 5, 7, 6, 4, 5, 1, 0, 6, 8, 5, 7, 4, 0, 2, 6,
  9, 7, 5, 6,
] as const;
